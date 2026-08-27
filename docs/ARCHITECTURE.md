# Architecture

How the script is built and why. Written against **v0.8.0** of `telegram-batch-video-downloader.user.js`.

- [Design goals](#design-goals)
- [File layout](#file-layout)
- [Bootstrapping and readiness](#bootstrapping-and-readiness)
- [Stage 1 — native video search](#stage-1--native-video-search)
- [Stage 2 — validation](#stage-2--validation)
- [Stage 3 — download](#stage-3--download)
- [Filename resolution](#filename-resolution)
- [State, stats, and logging](#state-stats-and-logging)
- [UI isolation](#ui-isolation)
- [Public surface](#public-surface)
- [Extension points](#extension-points)

---

## Design goals

The script follows four rules, in priority order.

1. **Never write a wrong file.** Every byte that lands on disk comes from Telegram's own download manager and is size-checked against the `Document` Telegram advertised. A mismatch aborts that file rather than saving it.
2. **Never guess what a video is.** Instead of pattern-matching filenames or sniffing thumbnails, the script uses Telegram's server-side video filter and then re-checks the hydrated `Document` locally. Anything ambiguous is dropped and logged.
3. **Degrade instead of failing.** Missing File System Access API, missing blob downloader, oversized file — each has a defined fallback that still produces a correct download.
4. **Never circumvent a restriction.** Telegram's `noforwards` flag is honoured, not routed around. A protected chat aborts the run before a single byte is fetched; a protected message is skipped and counted.
5. **Stay debuggable.** Every rejection, page, fallback, and error is logged and counted, and the whole picture is one clipboard copy away.

---

## File layout

One self-contained IIFE, no dependencies, no build step. In source order:

| Region | Contents |
|---|---|
| Metadata block | `==UserScript==` header: name, version, `@match`, `@grant none` |
| Constants and state | `VERSION`, `ENGINE`, `PAGE_SIZE`, `MEM_LIMIT`, the `state` object |
| Native bridge | `getNative`, `readiness`, `waitForNative` |
| Pure helpers | date parsing/formatting, tag parsing/matching, `safeName`, `formatBytes`, `extensionForMime` |
| Search | `materializeMessages`, `enumerateVideos` |
| Folder plumbing | `folderPickerSupported`, `chooseFolder`, `clearFolder`, `freeFileName`, `writeBlobToFolder` |
| Download | `startNativeBlobDownload`, `nativeResultToBlob`, `attachNativeProgress`, `downloadEntry` |
| Orchestration | `run`, `cancelRun`, `summary`, `diagnostics`, `copyDiagnostics` |
| UI | Shadow-root markup, styles, `refreshReady`, `setStatus`, `refreshFolderUi`, event wiring |
| Export | `window.TelegramBatchVideoDownloader` |

Key constants:

```js
const PAGE_SIZE  = 100;                    // messages per search request
const MEM_LIMIT  = 1536 * 1024 * 1024;     // 1.5 GiB folder-mode ceiling
```

---

## Bootstrapping and readiness

`getNative()` reads Telegram Web K's globals off `window` and returns a normalised bundle:

| Field | Source |
|---|---|
| `appImManager` | `window.appImManager` |
| `managers` | `appImManager.managers` or `rootScope.managers` |
| `messagesManager` | `managers.appMessagesManager` |
| `downloadManager` | `window.appDownloadManager` |
| `peerId`, `threadId`, `monoforumThreadId` | `appImManager.chat` |

`readiness()` turns missing pieces into a list of human-readable problems and an `ok` flag. The UI re-runs it every two seconds so the banner tracks page state — for instance it flips to green the moment you open a chat.

`waitForNative(timeout = 10000)` polls `readiness()` every 100 ms and throws with the accumulated problem list if the engine never becomes ready. Both the search and each individual download call it, so a mid-run navigation cannot leave the script holding a stale manager.

Nothing here is a public Telegram API. Web K's internals can change at any time; the readiness check exists so that a change surfaces as a clear message instead of a stack trace.

---

## Stage 1 — native video search

`enumerateVideos(config)` pages through Telegram's own search:

```js
managers.appMessagesManager.getHistory({
  peerId,
  query: "",
  inputFilter: { _: "inputMessagesFilterVideo" },
  offsetId,
  offsetPeerId,
  limit: 100,
  minDate,          // config.from - 2000 ms
  maxDate,          // config.to   + 2000 ms
  searchType: "uncached",
})
```

Notes on each choice:

- **`inputMessagesFilterVideo`** makes the server do the first pass. The script never enumerates a whole chat's history.
- **`searchType: "uncached"`** avoids stale local caches.
- **The ±2 s margin** absorbs server/client rounding. Exact inclusive boundaries are enforced locally, so the margin cannot leak a message from outside your range.
- **`threadId` / `monoforumThreadId`** are forwarded when present, so forum topics search within the open topic.

`getHistory` may return either full message objects (`value.messages`) or a list of message ids (`value.history`). `materializeMessages` handles both, resolving ids through `getMessageByPeer` and silently skipping any that fail.

**Paging and termination.** Messages are de-duplicated with a `Set` keyed on `peerId:mid`. The loop advances `offsetId` to the last message's `mid` and stops on any of:

- an empty page,
- a page shorter than `PAGE_SIZE`,
- Telegram's own `isEnd.top` flag,
- zero new messages on the page (everything was a duplicate),
- a missing, unchanged, or oscillating next offset.

A hard cap of 10 000 pages and the cancellation flag bound the loop in every case. The redundancy is deliberate: several independent stop conditions mean one changed field in Web K's response cannot produce an infinite loop.

---

## Stage 2 — validation

Every search result passes four gates before it is queued, and the chat itself is checked once before the search even begins.

**Protected content.** `peerForbidsSaving(native)` resolves the open chat through `appPeersManager.getPeer` and falls back to `appChatsManager.getChat`, returning `true` (protected), `false` (not protected), or `null` when neither manager exposes the flag. `run` aborts on `true` before enumerating anything. Independently, `messageForbidsSaving(message)` checks `pFlags.noforwards` (and a legacy top-level `noforwards`) on every message, so a protected message inside an otherwise open chat is skipped and counted as `skippedProtected`. When the chat-level answer is `null` the per-message check still applies — the guard degrades to a narrower check, never to none.

**Date.** `messageDateMs` normalises Telegram's timestamp (seconds or milliseconds — values under `1e12` are treated as seconds and scaled) and the message is dropped unless it falls inside the exact inclusive range.

**Video identity.** `exactVideoDocument(message)` requires:

1. `message._ === "message"`,
2. `message.media._ === "messageMediaDocument"`,
3. `media.document._ === "document"`, and
4. `document.type === "video"` — the type Web K derives when it hydrates the document.

There is exactly one fallback: if `type` is `undefined`, `null`, or empty **and** the MIME type starts with `video/`, the document is accepted. An explicitly different `type` — `gif`, `round`, `audio`, `photo` — is always rejected, even with a video MIME type. That is what keeps GIFs and round video messages out of a video batch.

Rejections increment `rejectedNonVideos` and are logged with the message id, media type, document type, and MIME type, so a surprising count can be explained after the fact.

**Tags.** `matchesTags` lowercases the caption and each entry and applies `every` (ALL) or `some` (ANY). An empty tag list returns `true` unconditionally — "no filter" means "everything", never "nothing".

Survivors are collected as `{ message, document, dateMs }`.

---

## Stage 3 — download

`downloadEntry(entry, index, total, config)` picks a path:

```js
const wantsFolder     = !!config.folderHandle;
const hasBlobDownloader = typeof dm.downloadMedia === "function"
                       || typeof dm.download      === "function";
const canUseFolder    = wantsFolder && hasBlobDownloader && size <= MEM_LIMIT;
```

**Folder path** (`canUseFolder`)

1. `startNativeBlobDownload` calls `downloadMedia({ media })`, falling back to `download({ media })`, and throws if neither exists.
2. `attachNativeProgress` subscribes via `task.addNotifyListener` and converts `{ done, total }` into the progress bar. A listener that cannot be attached is logged and ignored — progress is cosmetic.
3. `nativeResultToBlob` accepts a `Blob`, an object with a `.blob`, or a URL string it fetches. Anything else throws.
4. The blob's `size` is compared with `document.size`. A mismatch throws with both sizes and **nothing is written**.
5. `writeBlobToFolder` resolves a free filename, creates the handle, and writes through a writable stream closed in a `finally` block.

**Streaming path** (everything else)

`appDownloadManager.downloadToDisc({ media, fileName })` — the same call Telegram makes when you save a single video. Used when you chose browser Downloads, and as the automatic fallback when the file exceeds `MEM_LIMIT` or the build hides its blob downloader. Both fallbacks announce themselves in the status panel, pause ~800 ms so the message is readable, and increment `browserFallbacks`.

**Why the ceiling exists.** Folder mode necessarily materialises one complete file in tab memory before writing it. At multiple gigabytes that risks taking the Telegram tab down mid-run. The streaming path has no such requirement, so large files use it.

**Error handling.** `run` awaits each `downloadEntry` inside a `try`/`catch`: a single failure increments `errors`, is logged, and the queue continues to the next video. Only cancellation breaks the loop. A 350 ms pause between files keeps the request rate civil. `state.currentDownload` is cleared in a `finally` so a cancel after completion cannot touch a dead task.

---

## Filename resolution

```
document.file_name present?
        │
        ├─ yes ─► safeName(file_name)
        │
        └─ no  ─► "<YYYY-MM-DD>_telegram_<mid>.<ext from MIME>"
```

`safeName` replaces `\ / : * ? " < > |` with `_`, collapses whitespace, trims, and caps the result at 220 characters — preserving the extension when it truncates, so a very long name still yields an openable file.

`extensionForMime` maps `video/webm` → `webm`, `video/quicktime` → `mov`, `video/x-matroska` → `mkv`, and everything else → `mp4`.

`freeFileName` probes `getFileHandle(candidate)` without `create`, treating a `NotFoundError` as "free". It tries the bare name, then ` (1)`, ` (2)`, … up to 500, then falls back to a timestamped name. Implementations that do not report `NotFoundError` consistently are handled by treating any other error as "free" as well — the subsequent `create` call is the real arbiter.

---

## State, stats, and logging

```js
state = {
  running, cancelRequested, currentDownload,
  lastConfig, lastResults, logs, stats, folderHandle,
}
```

`freshStats()` resets a flat counter object on every run:

| Counter | Incremented when |
|---|---|
| `pagesRequested` | A search page is requested |
| `serverReportedVideos` | Set once, from Telegram's `count` |
| `nativeMessagesReceived` | Per message returned |
| `uniqueMessages` | Per not-yet-seen message |
| `inDateRange` | Message passes the exact date filter |
| `validatedVideos` | `exactVideoDocument` returns a document |
| `rejectedNonVideos` | It returns `null` |
| `skippedProtected` | A message carries Telegram's `noforwards` flag |
| `tagMatched` | Caption passes the tag filter |
| `downloadsStarted` / `downloaded` / `errors` | Download lifecycle |
| `folderDownloads` / `browserFallbacks` | Which path handled the file |

`log()` stringifies arguments (`Error` → `Name: message`, objects → JSON where possible), timestamps each line, keeps a rolling 150-entry buffer, and mirrors everything to the console under `[TG Batch v0.8.0]`.

`diagnostics()` renders environment flags, the last config, all counters, and the most recent 70 log lines. It reports only *whether* Telegram's objects exist, the chat's `peerId`, your date range, and how many tags you entered — **no message text, no captions, no credentials** — so the output is safe to paste into an issue.

---

## UI isolation

The interface lives in a shadow root on a host element appended to `documentElement`:

```js
host.style.all = "initial";
host.style.position = "fixed";
host.style.inset = "0";
host.style.zIndex = "2147483647";
host.style.pointerEvents = "none";   // children opt back in
const shadow = host.attachShadow({ mode: "open" });
```

`all: initial` plus the shadow boundary means Telegram's stylesheet cannot restyle the panel and the panel's CSS cannot leak into Telegram. `pointerEvents: none` on the full-viewport host with `auto` on the actual widgets keeps Telegram clickable everywhere the script is not drawing. Inputs pin `color-scheme: light` and an explicit `-webkit-text-fill-color`, because Telegram's dark theme otherwise renders date pickers as dark-on-dark.

`mode: "open"` is intentional — it keeps the tree inspectable in DevTools.

---

## Public surface

```js
window.TelegramBatchVideoDownloader = {
  version, engine, readiness, diagnostics,
  cancel, chooseFolder, clearFolder, state,
};
```

Enough to script a run, inspect live counters, or grab a report from the console without touching the UI.

---

## Extension points

Common changes and where they go:

| Goal | Change |
|---|---|
| Different memory ceiling | `MEM_LIMIT` |
| Larger or smaller search pages | `PAGE_SIZE` (Telegram caps this in practice) |
| Faster or gentler pacing | The `sleep(350)` in `run`'s download loop |
| Include GIFs or round messages | Relax `exactVideoDocument` — and expect Telegram's GIF documents to behave differently |
| Bypass protected content | Not an extension point. `noforwards` is honoured on purpose; such changes are out of scope |
| Match on filename as well as caption | Extend `matchesTags` to also read `document.file_name` |
| Regex tags | Replace the `includes` calls in `matchesTags` |
| Different naming scheme | `outputName` and `extensionForMime` |
| Persist the folder across reloads | Store the handle in IndexedDB and re-verify permission on load |
| Other media types | `exactVideoDocument`, plus the extension map and the UI copy |

Keep the five design goals in mind: validate before downloading, verify before writing, never circumvent a restriction, always leave a working fallback, and count everything.
