# Usage guide

A longer walkthrough than the README, with worked examples and strategy for large channels.

- [Before you start](#before-you-start)
- [The readiness banner](#the-readiness-banner)
- [Choosing a date range](#choosing-a-date-range)
- [Filtering by tags and phrases](#filtering-by-tags-and-phrases)
- [Choosing where files are saved](#choosing-where-files-are-saved)
- [Running a batch](#running-a-batch)
- [Reading the status panel](#reading-the-status-panel)
- [Cancelling](#cancelling)
- [Strategy for large channels](#strategy-for-large-channels)
- [Worked examples](#worked-examples)

---

## Before you start

1. Use **Telegram Web K** — <https://web.telegram.org/k/>. The `/a/` and `/z/` clients are different applications and the script does not load on them.
2. Make sure only one copy of the script is enabled in your userscript manager.
3. Open the chat you want to download from. The script reads the *currently open* chat and nothing else.
4. Plan to leave the tab open and focused for the duration. Background tabs get throttled by the browser, and closing the tab aborts every transfer in progress.

---

## The readiness banner

The panel checks Telegram's internals every two seconds and reports one of two states.

**Green — ready**

> Ready · current chat detected · native video search and downloader available

Everything the script needs is present: `appImManager`, `appMessagesManager.getHistory`, `appDownloadManager.downloadToDisc`, and an open chat.

**Red — not ready**

The banner lists exactly what is missing:

| Message | Meaning |
|---|---|
| `open a Telegram channel/chat first` | No chat is active. Click into one. |
| `appImManager missing` | Telegram Web K has not finished booting, or its internals changed. |
| `appMessagesManager.getHistory missing` | The search entry point is unavailable. |
| `appDownloadManager.downloadToDisc missing` | The download entry point is unavailable. |

The first is normal and fixes itself when you open a chat. The rest usually mean the page is still loading — wait a few seconds, then hard-refresh. If they persist across refreshes, Telegram Web K has changed; please file an issue with your diagnostics.

---

## Choosing a date range

Both fields are **inclusive** and interpreted in **your local time zone**:

- **From** starts at `00:00:00.000` on that date.
- **To** ends at `23:59:59.999` on that date.

Put the same date in both fields to download a single day.

Internally the script queries Telegram with a two-second margin on each side and then applies the exact boundaries itself, so a message posted at 23:59:59 on your **To** date is included and one posted at 00:00:00 the next day is not.

The **From** date must be earlier than or equal to **To**; the script refuses the run otherwise.

---

## Filtering by tags and phrases

The tags box filters on the **message's text or caption**. It never looks at filenames, transcripts, comments, or replies.

**Syntax**

- Separate entries with commas, semicolons, or new lines — mix them freely.
- Whitespace around each entry is trimmed; empty entries are ignored.
- Matching is **case-insensitive substring** matching. `report` matches `Weekly Report`, `REPORTING`, and `#reports`.
- The `#` is not special. `#report` matches only text that literally contains `#report`.

**Leaving the box empty takes every video in the date range.** That is the intended way to do a full archive of a period.

**Matching modes**

| Mode | Keeps a video when… |
|---|---|
| **Match ANY** | the caption contains at least one of your entries |
| **Match ALL** | the caption contains every one of your entries |

Videos posted with no caption at all never match a non-empty tag list — there is no text to search. If you want those, run with an empty tag box.

---

## Choosing where files are saved

**Choose folder** (Chrome, Edge, Opera)

Opens your browser's directory picker. Grant read/write access once and every matching video up to 1.5 GiB is written straight into that directory. The picker remembers your last choice within the browser, so re-picking is usually two clicks.

The selection is **not persisted across page reloads** — after a refresh, pick the folder again.

**Use browser Downloads**

Switches back to Telegram's normal download flow. Files land wherever your browser puts downloads, subject to your browser's "ask where to save each file" setting.

**Firefox and Safari** have no File System Access API, so the **Choose folder** button is disabled and everything goes to Downloads. This is a browser limitation, not a script one.

**Automatic fallbacks to Downloads**, even with a folder selected:

- Any video larger than **1.5 GiB**. Folder mode buffers one entire file in tab memory; the ceiling keeps a multi-gigabyte file from crashing the Telegram tab.
- A Telegram Web K build that does not expose its blob downloader (`downloadMedia` / `download`).

Both cases are announced in the status panel and counted as `browserFallbacks` in diagnostics.

---

## Running a batch

Click **Start download**. The script:

1. Waits for Telegram's engine (up to 10 seconds), then logs the chat's `peerId`.
2. Checks whether the chat is marked as protected content. If it is, the run stops here and nothing is downloaded.
2. Pages through Telegram's native video search until the range is exhausted.
3. Reports how many exact videos it validated and starts downloading them one at a time, with a short pause between files.
4. Keeps going if an individual file fails — the failure is logged and counted, and the queue moves on.
5. Finishes with `Finished: N/M downloaded.`

Nothing is written to disk during the search phase. If the search finds nothing, you get an explanation rather than an empty run.

---

## Reading the status panel

The panel in the bottom-right shows the current file and percentage, plus a summary that updates as the run progresses:

```
Version: 0.8.0 · native engine
Search pages: 3 · Telegram count: 217
Native messages: 217 · in range: 48
Validated VIDEO documents: 44 · rejected non-video: 4
Tag matched: 12 · downloaded: 12 · errors: 0
Saved to chosen folder: 11 · browser fallback: 1
```

| Line | Meaning |
|---|---|
| `Search pages` | How many 100-message pages were requested |
| `Telegram count` | Total videos Telegram reports for this chat's video filter |
| `Native messages` | Unique messages returned by the search |
| `in range` | How many fell inside your exact date boundaries |
| `Validated VIDEO documents` | How many were confirmed real videos |
| `rejected non-video` | GIFs, round messages, audio, and lookalikes that were dropped |
| `Skipped protected messages` | Shown only when non-zero: messages Telegram marks as unsaveable |
| `Tag matched` | How many survived your tag filter (equals `Validated` when the box is empty) |
| `downloaded` / `errors` | Completed files and failures |
| `Saved to chosen folder` / `browser fallback` | The split between the two download paths |

Buttons: **Copy diagnostics** puts a full report on your clipboard, **Cancel run** stops the batch, **Hide** dismisses the panel without affecting the run.

---

## Cancelling

**Cancel run** requests cancellation. The script asks Telegram to cancel the transfer in flight and stops before the next file. Files already saved stay where they are. A partially transferred file is never written — in folder mode the write happens only after the whole blob arrives and passes its size check.

Cancelling during the search phase stops immediately and downloads nothing.

---

## Strategy for large channels

For channels with hundreds of videos or many gigabytes of content:

- **Split by month.** Several one-month runs are more resilient than one year-long run, and a failure costs you less.
- **Watch the fallback counter.** A high `browserFallbacks` number means most of your files are large; consider running with **Use browser Downloads** from the start so everything ends up in one place.
- **Keep the tab focused.** Browsers throttle timers and network activity in background tabs.
- **Expect throttling.** Telegram rate limits sustained downloading. If transfers slow to a crawl, pause and continue later — a smaller range usually gets through cleanly.
- **Re-run the same range safely.** Duplicate protection means a repeat run creates `clip (1).mp4` rather than overwriting `clip.mp4`. Nothing is lost, but you will end up with copies — move finished files out of the folder before re-running if you want a clean result.

---

## Worked examples

**Everything from one day**

```
From: 2026-03-14      To: 2026-03-14      Tags: (empty)
```

**A whole quarter, into a folder**

```
From: 2026-01-01      To: 2026-03-31      Tags: (empty)
Destination: Choose folder → Q1-archive
```

**Only briefings or recaps from March**

```
From: 2026-03-01      To: 2026-03-31
Tags: #briefing, #recap
Matching: Match ANY tag / phrase
```

**Only March videos tagged both `#final` and `#approved`**

```
From: 2026-03-01      To: 2026-03-31
Tags: #final
      #approved
Matching: Match ALL tags / phrases
```

**A phrase rather than a tag**

```
Tags: quarterly results
```

Matches any caption containing that phrase, in any capitalisation.
