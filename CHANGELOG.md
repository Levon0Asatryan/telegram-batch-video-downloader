# Changelog

All notable changes to this project are documented here. Versions follow the `@version` field in the userscript metadata block, and the format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) loosely.

## [0.8.0] — 2026-08-27

First public release. Everything before this version was developed and used locally.

### Changed

- **Renamed the project to Telegram Batch Video Downloader.** "Batch" describes what it actually does — walk a date range and download the matching videos as one batch. The script file is now `telegram-batch-video-downloader.user.js`, the UI reads **⬇ Batch videos**, the console prefix is `[TG Batch …]`, and the shadow host id is `tg-batch-video-downloader`.
- The console API moved from `window.TelegramBulkVideoDownloader` to **`window.TelegramBatchVideoDownloader`**. Same shape — `version`, `engine`, `readiness`, `diagnostics`, `cancel`, `chooseFolder`, `clearFolder`, `state`.
- Rewrote the userscript metadata block for distribution: real `@namespace`, `@author`, `@license`, `@homepageURL`, `@supportURL`, `@icon`, and `@downloadURL` / `@updateURL` so userscript managers can auto-update. Added `@run-at document-idle`.

### Fixed

- `safeName` now preserves the file extension when it truncates a name at 220 characters. Previously a very long Telegram filename could lose its `.mp4` and arrive as an extensionless file.

### Added

- **Protected-content guard.** Telegram marks chats and messages whose content may not be saved with `noforwards`. The script now honours that flag rather than working around it: a protected chat stops the run before anything is downloaded, and an individual protected message is skipped and counted as `skippedProtected`. Where the flag cannot be read at all, the per-message check still applies. This project does not implement, and will not accept, restriction bypasses.
- Full documentation set: [README](README.md), [usage guide](docs/USAGE.md), [architecture notes](docs/ARCHITECTURE.md), [troubleshooting guide](docs/TROUBLESHOOTING.md), [FAQ](docs/FAQ.md), [contributing guide](CONTRIBUTING.md), MIT [licence](LICENSE), issue and pull-request templates, and a CI check that lints the script and validates its metadata block.

### Removed

- The old plain-text readme, replaced by the documentation set above.
- Committed JetBrains IDE settings (`.idea/`), now ignored.

---

## [0.7.0] — local

### Added

- **Choose folder.** On Chromium browsers the script asks for a destination directory once through the File System Access API and writes matching videos straight into it.
- **No-overwrite naming.** An existing `video.mp4` becomes `video (1).mp4`, then `video (2).mp4`.
- **Blob size verification.** The downloaded blob is compared against the size Telegram advertised for the document; a mismatch aborts that file instead of writing it.
- **Use browser Downloads** toggle to return to the previous behaviour.
- The selected destination is shown in the panel and included in diagnostics, alongside new `folderDownloads` and `browserFallbacks` counters.
- **Memory guard.** Folder mode buffers one whole file, so videos above 1.5 GiB fall back to Telegram's streaming download path rather than risking the tab.
- Automatic fallback to the streaming path on Telegram builds that do not expose `downloadMedia` / `download`, rather than writing a bad file.

---

## [0.6.0] — local

### Added

- The native engine the project still runs on: Telegram's own `appMessagesManager.getHistory` with the server-side `inputMessagesFilterVideo` filter, paged 100 messages at a time with de-duplication and several independent loop-termination conditions.
- Strict local validation of every search result — a real `messageMediaDocument` → `document` with a derived `type` of `video`, with a MIME-only fallback used solely when no derived type exists. GIFs, round video messages, and audio are rejected and logged.
- Inclusive local-time date range, queried with a two-second server margin and then filtered exactly.
- Tag and phrase filtering with ANY / ALL modes; an empty list means every video in the range.
- Downloads through Telegram's own `appDownloadManager.downloadToDisc`.
- Shadow-DOM UI isolated with `all: initial`, live progress, per-run statistics, mid-run cancellation, and a one-click diagnostics report.
