# Troubleshooting

Every failure mode the script can report, what causes it, and what to do about it.

- [First things to check](#first-things-to-check)
- [The script doesn't appear](#the-script-doesnt-appear)
- [Readiness problems](#readiness-problems)
- [Search finds nothing or too little](#search-finds-nothing-or-too-little)
- [Folder mode problems](#folder-mode-problems)
- [Download problems](#download-problems)
- [Performance and throttling](#performance-and-throttling)
- [Diagnostics reference](#diagnostics-reference)
- [Reporting a bug](#reporting-a-bug)

---

## First things to check

Four fixes resolve most reports:

1. **Are you on `https://web.telegram.org/k/`?** Not `/a/`, not `/z/`, not the desktop app. The script targets Web K only.
2. **Did you hard-refresh after installing?** `Ctrl` + `Shift` + `R`, or `Cmd` + `Shift` + `R` on macOS.
3. **Is exactly one copy installed?** Delete or disable older versions in your userscript manager.
4. **Is a chat open?** The script scans the active chat and needs one selected.

---

## The script doesn't appear

**No button at the top right.**

| Check | How |
|---|---|
| Userscript manager enabled | Its toolbar icon should not be greyed out |
| Script enabled | Manager dashboard → the script's toggle is on |
| URL matches | The address bar must show `web.telegram.org/k/` |
| No script error | DevTools → Console, look for `[TG Batch v0.8.0] Loaded` |

If the console shows the `Loaded` line but no button is visible, something is drawing over it. The host element sits at `z-index: 2147483647`; another extension using the same value can win on document order. Disable other Telegram-related extensions to confirm.

**The button appears twice.** Two copies of the script are active. Remove one.

---

## Readiness problems

The banner in the panel reports what the engine check found.

**`open a Telegram channel/chat first`**

Normal. Click into any chat and the banner turns green within two seconds.

**`appImManager missing`**

Telegram Web K has not finished booting, or it stopped exposing `appImManager` on `window`.

- Wait five seconds and reopen the panel.
- Hard-refresh.
- If it persists across refreshes on a current browser, Telegram changed its internals — please file an issue.

**`appMessagesManager.getHistory missing`**

The bridge found the app but not the search entry point. Same remedies. This is the most likely single point of breakage after a Telegram Web update, because the script reaches it through `appImManager.managers` or `rootScope.managers`.

**`appDownloadManager.downloadToDisc missing`**

The streaming download path is unavailable. The script refuses to start rather than run with no reliable fallback.

**`Native Telegram engine unavailable: …`**

Thrown when readiness never passed within 10 seconds of clicking **Start download**. The message lists the same problems as the banner.

---

## Search finds nothing or too little

**`Telegram's native VIDEO search returned no validated videos in this date range.`**

The search ran cleanly and found nothing that qualified. In order of likelihood:

1. **The range is wrong.** Boundaries are local-time and inclusive. Widen the range to confirm the chat has videos at all.
2. **They aren't videos by Telegram's definition.** Open diagnostics and read `rejectedNonVideos`. A non-zero count means candidates were found and deliberately dropped — GIFs (`type: "gif"`), round video messages (`type: "round"`), or audio. This is intended behaviour.
3. **Wrong chat or wrong topic.** In a forum, the script searches the open topic only.
4. **The messages are video *documents* with an explicit non-video type.** Rejected on purpose; the log lines name the offending message ids.

**`This chat is marked by Telegram as protected content (saving disabled). This script does not bypass that restriction, so nothing was downloaded.`**

The channel or group has content protection enabled. Telegram flags it as `noforwards`, and the script stops before fetching anything. This is intended behaviour, not a defect — the project does not implement restriction bypasses. Nothing will make this run proceed.

**Some videos were skipped as protected.**

The summary shows `Skipped protected messages: N`. Individual messages can carry `noforwards` even in a chat that is otherwise open. Those are skipped for the same reason.

**`No validated videos matched: <your tags>`**

The videos exist; the captions did not match.

- Matching is substring-based and case-insensitive, but literal — `#report` will not match a caption that says only `report`.
- **Match ALL** requires every entry in the same caption. Try **Match ANY**.
- Videos with no caption never match a non-empty tag list. Empty the box to include them.

**Fewer results than Telegram's own count.** Expected. `Telegram count` in the summary is every video in the entire chat, not your date range. Compare `inDateRange` and `validatedVideos` instead.

---

## Folder mode problems

**Choose folder is greyed out.**

Your browser has no File System Access API. Confirm via diagnostics: `folder picker supported: false`. Chrome, Edge, and Opera support it; Firefox and Safari do not. Downloads still work — they go to your browser's download directory.

**`Folder selection requires a browser with File System Access API support…`**

Same cause, thrown from the console API rather than the button.

**The picker opens and closes with nothing selected.** You cancelled it (`AbortError`), which the script ignores silently. Nothing is broken.

**The folder is forgotten after a refresh.** Expected — the directory handle is not persisted. Pick it again.

**Everything went to Downloads even though a folder was selected.** Check diagnostics:

| Diagnostic | Meaning |
|---|---|
| `browserFallbacks` > 0 with large files | Videos exceeded the 1.5 GiB ceiling |
| `downloadMedia available: false` and `download fallback available: false` | This Telegram build hides its blob downloader |
| `selected folder: (browser Downloads)` | No folder was actually selected when the run started |

The first two are automatic, announced in the status panel, and safe.

**`No destination folder selected.`** Folder mode was entered without a handle. Re-pick the folder and start again.

---

## Download problems

**`Telegram returned 41.2 MB, expected 58.7 MB. File was not saved.`**

The blob Telegram handed back did not match the size it advertised for the document — a truncated or interrupted transfer. **This is the guard working:** a partial file is refused rather than written. Retry that range; if one specific video fails repeatedly, note its message id from the log and report it.

**`Telegram returned an empty/non-Blob download.`** / **`Telegram native folder-mode download did not return a Blob.`**

The blob downloader returned something unusable. The script accepts a `Blob`, an object with a `.blob`, or a URL it can fetch. Anything else means Web K's return shape changed — please file an issue with diagnostics.

**`This Telegram Web K build does not expose downloadMedia/download for folder mode.`**

Raised only if the build changes between the capability check and the call. Switch to **Use browser Downloads**.

**`Could not read Telegram download result: HTTP <status>`**

Telegram returned a URL that then failed to fetch, usually an expired service-worker URL. Retry.

**Some files downloaded, others didn't.** By design: a failure is logged, counted in `errors`, and the queue continues. Compare `downloadsStarted` with `downloaded`, then read the log lines in diagnostics for the specific reasons.

**A file arrived with a strange name.** Videos without a Telegram filename get `<date>_telegram_<message-id>.<ext>`. Illegal characters become `_`, and names over 220 characters are truncated with the extension kept.

**Duplicates with ` (1)` suffixes.** Nothing is ever overwritten. Re-running the same range creates copies. Move finished files out of the folder first if you want a clean run.

---

## Performance and throttling

**Downloads slow to a crawl.** Telegram rate limits sustained downloading per account. Nothing in the script can bypass that. Split the work into smaller date ranges and space the runs out.

**The tab becomes unresponsive.** Folder mode buffers one whole file in memory; several hundred megabytes is normal and visible in the task manager. If it is severe, use **Use browser Downloads**, which streams instead.

**Progress stops updating but the run continues.** The progress listener is optional — if `addNotifyListener` is unavailable the script logs that and downloads without per-file percentages. Watch the `downloaded` counter instead.

**Everything stalls when the tab is in the background.** Browsers throttle background tabs. Keep the tab focused.

**The tab crashed mid-run.** Files already written are intact. Restart, re-pick the folder, and re-run the remaining range.

---

## Diagnostics reference

Click **Copy diagnostics** in the status panel, or call `TelegramBatchVideoDownloader.diagnostics()` in the console.

| Field | Read it as |
|---|---|
| `Version` / `Engine` | Confirms which build is running |
| `Native ready` / `Problems` | The readiness verdict |
| `appImManager` / `rootScope` / `appDownloadManager` | Whether Telegram's globals were found |
| `getHistory` / `downloadToDisc` | Whether the two required methods exist |
| `peerId` / `threadId` | Which chat and topic were scanned |
| `range` / `tags` / `match mode` | The configuration of the last run |
| `honours protected content` | Always `yes` — confirms `noforwards` is not bypassed |
| `folder picker supported` | Browser API availability |
| `selected folder` | Destination, or `(browser Downloads)` |
| `folder memory limit` | The fallback ceiling, currently 1.5 GiB |
| `downloadMedia available` / `download fallback available` | Whether folder mode is possible at all |
| `stats` | The full counter object |
| `last result count` | Videos queued by the last search |
| `logs:` | Up to the last 70 timestamped lines |

**Privacy.** Diagnostics contain no message text, no captions, no filenames from your chats, and no session data. They record whether Telegram's internals exist, the numeric chat id, your date range, how many tags you entered, and the counters. Safe to paste into a public issue.

---

## Reporting a bug

Open an issue with:

1. **What you did** — chat type (channel, group, forum topic), date range, tags, matching mode, destination.
2. **What you expected** and **what happened**.
3. **Diagnostics output** — the whole clipboard paste.
4. **Browser and version**, and your userscript manager and version.
5. **Console errors**, if any, from DevTools.

If it concerns a specific video, include the message id from the log lines — never the video itself.
