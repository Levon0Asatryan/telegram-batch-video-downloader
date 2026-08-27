# Telegram Batch Video Downloader

[![Version](https://img.shields.io/badge/version-0.8.0-2563eb)](CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-22c55e)](LICENSE)
[![Userscript](https://img.shields.io/badge/type-userscript-8b5cf6)](#2-install-the-script)
[![Telegram Web K](https://img.shields.io/badge/target-web.telegram.org%2Fk-0ea5e9)](https://web.telegram.org/k/)

A userscript that downloads **many Telegram videos at once** — in batches — from any channel, group, or chat you can already open in Telegram Web. Pick a date range, optionally filter by tags or text, choose a destination folder, and the script walks the whole range and saves every matching video.

It does not scrape thumbnails, does not re-record playback streams, and does not talk to any third-party server. It asks Telegram Web's own message manager for video messages and hands each one to Telegram's own download manager.

---

## Table of contents

- [Overview](#overview)
- [Installation](#installation)
- [How to use](#how-to-use)
- [Where your files go](#where-your-files-go)
- [Features](#features)
- [How it works](#how-it-works)
- [Compatibility](#compatibility)
- [Troubleshooting](#troubleshooting)
- [Console API](#console-api)
- [Limitations](#limitations)
- [Documentation](#documentation)
- [Contributing](#contributing)
- [Disclaimer](#disclaimer)
- [License](#license)

---

## Overview

Telegram Web lets you save one video at a time. If a channel has posted 300 clips over six months and you want the ones from March tagged `#report`, that is 300 manual checks and an unknown number of clicks.

This script adds a **Batch videos** button to Telegram Web K. Open a chat, set a date range, and it does the rest:

- Asks Telegram for every **video** message in that range, using Telegram's native `inputMessagesFilterVideo` search — so the list is what Telegram itself considers a video, not a guess based on file extensions.
- Re-validates each result locally before downloading, so GIFs, round video messages, audio, stickers, and documents that merely look video-ish are rejected.
- Optionally keeps only videos whose message text contains your tags or phrases (match **any** or **all**).
- Saves each file **directly into a folder you pick** (Chrome/Edge), or through the normal browser download flow.
- Never overwrites: an existing `clip.mp4` becomes `clip (1).mp4`, then `clip (2).mp4`.
- Verifies each downloaded blob against the size Telegram reported. A short or corrupt transfer is refused rather than written to disk.
- **Honours Telegram's protected-content flag.** Chats and messages marked `noforwards` are skipped, never bypassed.
- Shows live progress, supports mid-run cancellation, and can copy a full diagnostics report to your clipboard.

### What is a userscript?

A userscript is a small piece of JavaScript that a browser extension injects into a specific website to add features to it. It runs entirely in your browser, only on the page it declares (`https://web.telegram.org/k/*` here), and can be inspected, disabled, or removed at any time. Userscripts need a **userscript manager** extension to run — see below.

---

## Installation

### 1. Install a userscript manager

Install one of these extensions for your browser first:

| Browser | Supported userscript managers |
|---|---|
| **Chrome** | [Tampermonkey](https://www.tampermonkey.net/) or [Violentmonkey](https://violentmonkey.github.io/) |
| **Firefox** | [Greasemonkey](https://www.greasespot.net/), [Tampermonkey](https://www.tampermonkey.net/), or [Violentmonkey](https://violentmonkey.github.io/) |
| **Safari** | [Tampermonkey](https://www.tampermonkey.net/) or [Userscripts](https://github.com/quoid/userscripts) |
| **Microsoft Edge** | [Tampermonkey](https://www.tampermonkey.net/) or [Violentmonkey](https://violentmonkey.github.io/) |
| **Opera** | [Tampermonkey](https://www.tampermonkey.net/) or [Violentmonkey](https://violentmonkey.github.io/) |
| **Maxthon** | [Violentmonkey](https://violentmonkey.github.io/) |

> **Recommended:** Chrome or Edge with Tampermonkey. Direct-to-folder saving relies on the File System Access API, which only those Chromium browsers implement. Everything else still works elsewhere — files just land in your normal Downloads folder.

### 2. Install the script

**One-click install**

Open [`telegram-batch-video-downloader.user.js`](telegram-batch-video-downloader.user.js) in raw view and your userscript manager will offer to install it:

```
https://raw.githubusercontent.com/Levon0Asatryan/telegram-batch-video-downloader/main/telegram-batch-video-downloader.user.js
```

**Manual install**

1. Copy the contents of `telegram-batch-video-downloader.user.js`.
2. Open your userscript manager's dashboard → **Create a new script**.
3. Replace the template with the copied code and save (`Ctrl`/`Cmd` + `S`).

**If you used an older version of this script,** disable or delete it first. Two copies running at once will inject two buttons and fight over the same downloads.

### 3. Verify the install

1. Open <https://web.telegram.org/k/> — the **K** client specifically. The script does not run on `/a/` or `/z/`.
2. Hard-refresh the page: `Ctrl` + `Shift` + `R` (Windows/Linux) or `Cmd` + `Shift` + `R` (macOS).
3. Open any chat. A blue **⬇ Batch videos · v0.8.0** button appears at the top right.

---

## How to use

```
┌──────────────────────────────────────────────────┐
│  Batch Video Downloader              [ v0.8.0 ]  │
│  Telegram native video search + native           │
│  downloader + selectable folder                  │
│                                                  │
│  ✅ Ready · current chat detected                │
│                                                  │
│  From date        [ 2026-03-01 ]                 │
│  To date          [ 2026-03-31 ]                 │
│                                                  │
│  Tags / text phrases                             │
│  ┌────────────────────────────────────────────┐  │
│  │ #report, weekly recap                      │  │
│  └────────────────────────────────────────────┘  │
│  Comma, semicolon, or new line.                  │
│  Leave empty for ALL videos in the date range.   │
│                                                  │
│  Matching          [ Match ANY tag ▾ ]           │
│                                                  │
│  Download destination                            │
│  Selected: TelegramClips   [Choose folder]       │
│                            [Use browser Downloads]│
│                                                  │
│                     [ Cancel ]  [ Start download ]│
└──────────────────────────────────────────────────┘
```

1. **Open the chat** you want to download from. The script only ever looks at the currently open chat — it cannot reach across your whole account.
2. Click **⬇ Batch videos**.
3. Check the readiness banner. Green means Telegram's engine was found and a chat is open. Red tells you exactly what is missing.
4. Set **From date** and **To date**. Both ends are inclusive: `From` starts at 00:00:00.000 and `To` ends at 23:59:59.999 in your local time zone. Same date in both fields = that one day.
5. *(Optional)* Enter **tags or phrases**, separated by commas, semicolons, or new lines. Matching is case-insensitive substring matching against the message's text/caption. **Leave it empty to take every video in the range.**
6. Choose the **matching mode**:
   - **Match ANY** — keep the video if the caption contains at least one of your entries.
   - **Match ALL** — keep it only if the caption contains every entry.
7. Choose your **destination**:
   - **Choose folder** — pick a directory once; matching videos are written straight into it.
   - **Use browser Downloads** — hand every file to the normal browser download flow instead.
8. Click **Start download**.

A status panel appears in the bottom-right corner with the current file, percentage, running totals, and a **Cancel run** button. Cancelling stops after the file in flight and leaves already-saved files alone.

Keep the tab open and in the foreground while a batch runs. Telegram Web throttles background tabs, and closing the tab kills the transfers.

---

## Where your files go

| Situation | Destination | Notes |
|---|---|---|
| Folder selected, video ≤ 1.5 GiB | Your chosen folder | Downloaded as a blob via Telegram's media downloader, size-verified, then written to disk |
| Folder selected, video > 1.5 GiB | Browser Downloads | Folder mode buffers one whole file in tab memory, so very large files use the streaming path instead |
| Folder selected, but this Telegram build hides its blob downloader | Browser Downloads | Automatic fallback — better a correct file in Downloads than a broken one in your folder |
| **Use browser Downloads** chosen | Browser Downloads | Telegram's own `downloadToDisc` path, same as clicking save on a single video |
| Firefox / Safari | Browser Downloads | No File System Access API; the **Choose folder** button is disabled with an explanation |

**File naming**

- The video's original Telegram filename is used when the message has one, with `\ / : * ? " < > |` replaced by `_`.
- Otherwise the name is generated: `2026-03-14_telegram_18432.mp4` (date, `telegram`, message id, extension from the MIME type — `mp4`, `webm`, `mov`, or `mkv`).
- Names are capped at 220 characters with the extension preserved.
- Collisions never overwrite: `clip.mp4` → `clip (1).mp4` → `clip (2).mp4`, up to 500 attempts, then a timestamped name.

---

## Features

| Feature | Detail |
|---|---|
| Native video search | Uses Telegram's `inputMessagesFilterVideo` server-side filter, paged 100 messages at a time |
| Strict video validation | Requires a real `messageMediaDocument` → `document` with `type === "video"`; GIFs, round messages, and audio are rejected and logged |
| Inclusive date range | Local-time day boundaries, queried with a 2-second server-side margin and then filtered exactly |
| Tag / phrase filter | Case-insensitive substring match on captions, ANY or ALL mode, empty = everything |
| Direct-to-folder saving | File System Access API, one folder pick per session |
| Size verification | A blob whose byte count differs from the `Document` size is refused, not saved |
| Protected content honoured | A chat marked `noforwards` stops the run; individual protected messages are skipped and counted |
| No-overwrite naming | Automatic ` (n)` suffixes |
| Memory guard | Files above 1.5 GiB automatically use the streaming download path |
| Live progress | Per-file percentage plus a running tally of found, matched, saved, fell back, and failed |
| Cancellable | Cancels the in-flight transfer and stops the queue |
| Diagnostics export | One click copies environment, config, counters, and the last 70 log lines |
| Isolated UI | Rendered in a shadow root with `all: initial`, so Telegram's CSS and the script's CSS cannot affect each other |
| Zero network egress | No analytics, no remote config, no third-party requests — only Telegram's own API calls |

---

## How it works

```
Your date range + tags
        │
        ▼
appMessagesManager.getHistory({ inputFilter: inputMessagesFilterVideo, minDate, maxDate })
        │  paged 100 at a time, de-duplicated by peer:message id
        ▼
Exact local filtering  ──►  wrong date? drop
                       ──►  not a real video Document? drop + log
                       ──►  caption doesn't match tags? drop
        │
        ▼
For each surviving video
        │
        ├─ folder mode, ≤ 1.5 GiB ─► appDownloadManager.downloadMedia() ─► verify size ─► write into your folder
        │
        └─ otherwise ─────────────► appDownloadManager.downloadToDisc() ─► browser Downloads
```

Full detail — the search loop's termination conditions, the validation rules, the fallback matrix, and every diagnostics counter — is in **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.

---

## Compatibility

**Telegram client:** Telegram Web **K** only — <https://web.telegram.org/k/>. The script reads Web K's internal `appImManager` / `appMessagesManager` / `appDownloadManager` objects, which the `/a/` and `/z/` clients do not expose in the same shape.

**Browsers**

| Browser | Batch download | Direct-to-folder saving |
|---|---|---|
| Chrome (Chromium 86+) | ✅ | ✅ |
| Microsoft Edge (86+) | ✅ | ✅ |
| Opera (72+) | ✅ | ✅ |
| Firefox | ✅ | ❌ — falls back to Downloads |
| Safari | ✅ | ❌ — falls back to Downloads |

Telegram Web K is actively developed and its internals are not a public API. If an update renames or hides one of the objects above, the readiness banner will say so instead of failing silently. Please [open an issue](../../issues) with your diagnostics if that happens.

---

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| No button appears | Wrong client (must be `/k/`), userscript manager disabled, or the script wasn't reloaded. Hard-refresh the page. |
| "open a Telegram channel/chat first" | The readiness check needs an active chat. Click into one. |
| "appImManager missing" / "getHistory missing" | Telegram Web K changed or hasn't finished booting. Wait a few seconds, then hard-refresh. If it persists, Telegram's internals moved — please file an issue. |
| Found 0 videos in a range you know has some | The messages may be GIFs, round video messages, or video **documents** without a derived video type — all deliberately rejected. Open diagnostics and check `rejectedNonVideos`. |
| Everything lands in Downloads despite picking a folder | Files over 1.5 GiB, an unsupported browser, or a Telegram build without `downloadMedia`. Check `browserFallbacks` in diagnostics. |
| "Telegram returned X, expected Y. File was not saved." | Working as intended — a truncated transfer was refused. Retry that range. |
| "This chat is marked by Telegram as protected content" | The chat has saving disabled (`noforwards`). The script refuses to bypass it and downloads nothing. |
| **Choose folder** is greyed out | Your browser has no File System Access API. Use Chrome or Edge, or accept Downloads. |
| Folder forgotten after a refresh | Expected — the handle is not persisted. Pick the folder again. |
| Downloads stall | Telegram rate limits heavy sequential downloads. Keep the tab focused, or split the run into smaller date ranges. |

Longer explanations and the full diagnostics reference: **[docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md)**.

**Getting diagnostics:** click **Copy diagnostics** in the status panel and paste the result into your issue. It contains no message content and no credentials — environment flags, your date range, tag count, counters, and recent log lines only.

---

## Console API

The script exposes a small object on `window` for scripted use and debugging:

```js
TelegramBatchVideoDownloader.version        // "0.8.0"
TelegramBatchVideoDownloader.readiness()    // { ok, problems[], native }
TelegramBatchVideoDownloader.diagnostics()  // full report as a string
TelegramBatchVideoDownloader.chooseFolder() // opens the directory picker
TelegramBatchVideoDownloader.clearFolder()  // back to browser Downloads
TelegramBatchVideoDownloader.cancel()       // cancel the running batch
TelegramBatchVideoDownloader.state          // live state, stats, and logs
```

---

## Limitations

- **One chat per run.** Whatever is open is what gets scanned.
- **Videos only.** Photos, GIFs, round video messages, audio, and non-video documents are out of scope by design.
- **Captions only for tags.** Matching reads the message's own text, not filenames, transcripts, or comments.
- **Sequential downloads.** One file at a time, with a short pause between files, to stay within Telegram's tolerance.
- **1.5 GiB folder-mode ceiling.** Larger files still download, just to your Downloads folder.
- **Folder choice is per session.** Not persisted across reloads.
- **You need access.** The script uses your own logged-in session and can only reach what your account can already see.
- **Protected chats are refused, by design.** Where Telegram marks content as unsaveable, the script stops rather than circumventing the restriction. This is deliberate and not a bug to be fixed.

---

## Documentation

| Document | Contents |
|---|---|
| [docs/USAGE.md](docs/USAGE.md) | Detailed walkthrough, worked filtering examples, batching strategy for large channels |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Internals: search paging, validation rules, download paths, state and stats |
| [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) | Every error message, what it means, how to fix it, diagnostics reference |
| [docs/FAQ.md](docs/FAQ.md) | Short answers to common questions |
| [CHANGELOG.md](CHANGELOG.md) | Version history |
| [CONTRIBUTING.md](CONTRIBUTING.md) | How to report issues and submit changes |

---

## Contributing

Issues and pull requests are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) first — for bug reports, attach the diagnostics output, your browser and version, and the Telegram Web K build.

The whole project is one dependency-free userscript file. There is no build step: edit `telegram-batch-video-downloader.user.js`, save, and hard-refresh Telegram Web.

---

## Disclaimer

This script automates actions you can already perform by hand in Telegram Web, using your own logged-in session. It is intended for downloading content you have the right to keep — your own uploads, material you have permission to archive, or content whose licence allows it.

It does **not** circumvent Telegram's restrictions. Chats and messages that Telegram marks as protected content (`noforwards`) are skipped, not worked around, and pull requests adding such a bypass will not be accepted.

Respect copyright, channel rules, and Telegram's [Terms of Service](https://telegram.org/tos). You are responsible for what you download and what you do with it. Provided as-is, with no warranty.

---

## License

[MIT](LICENSE) © Levon Asatryan
