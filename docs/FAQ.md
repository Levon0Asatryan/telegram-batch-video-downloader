# FAQ

### Does this work with the Telegram desktop or mobile app?

No. It is a browser userscript for Telegram Web **K** at <https://web.telegram.org/k/>.

### Why only the `/k/` client?

The script calls Telegram Web K's own internal managers — `appImManager`, `appMessagesManager`, `appDownloadManager`. The `/a/` and `/z/` clients are separate applications that do not expose the same objects, so the same approach would need a separate implementation.

### Can it download from channels that block saving?

No, and that is deliberate. Telegram marks such chats and messages with `noforwards`. The script checks that flag: a protected chat stops the run before anything is fetched, and a protected message is skipped and counted. It automates what you can already do by hand — it does not add permissions you do not have, and it does not circumvent restrictions.

If you are looking for a tool that bypasses content protection, this is not it, and pull requests adding one will not be accepted.

### Does it download photos, GIFs, stickers, or audio?

No. Videos only, and deliberately strictly: GIFs, round video messages, audio, and non-video documents are rejected during validation. See [ARCHITECTURE.md](ARCHITECTURE.md#stage-2--validation).

### Why did it skip a video I can clearly see?

Most often because Telegram classifies it as something other than a video — a GIF (`type: "gif"`), a round video message (`type: "round"`), or a document with an explicitly different type. Check `rejectedNonVideos` in diagnostics; the log names the message ids.

### Can it scan more than one chat per run?

No. It reads the currently open chat only. Run it once per chat.

### Does it search the whole chat history?

No. It asks Telegram for videos within your date range using the server-side video filter, then pages through those results. It never enumerates a full history.

### Is my data sent anywhere?

No. There is no analytics, no remote configuration, no third-party request of any kind. Every network call is Telegram's own, made by Telegram's own code, in your own session. The metadata block declares `@grant none`, so the script has no elevated userscript privileges.

### Why is there a 1.5 GiB limit on folder mode?

Saving into a chosen folder requires holding the complete file in tab memory before writing it. Above roughly that size, doing so risks crashing the Telegram tab. Larger videos automatically use the streaming download path to your browser's Downloads folder instead, so they still download.

### Why can't Firefox or Safari save to a folder?

Neither implements the File System Access API. The button is disabled there and files go to Downloads.

### Why does it forget my folder after a refresh?

The directory handle is not persisted. Re-pick it after every reload. Persisting it would mean storing the handle in IndexedDB and re-checking permission on load — see the extension points in [ARCHITECTURE.md](ARCHITECTURE.md#extension-points).

### Can I download several videos at once instead of one at a time?

Not as shipped. Sequential downloading with a short pause between files keeps the run within Telegram's rate limits; parallel transfers get throttled or dropped and make failures harder to attribute.

### Will it overwrite files I already have?

Never. An existing `clip.mp4` becomes `clip (1).mp4`, then `clip (2).mp4`. Re-running a range produces copies rather than replacing anything.

### What happens if I cancel mid-run?

The in-flight transfer is cancelled and the queue stops. Files already saved stay. No partial file is ever written — in folder mode the write happens only after the whole blob has arrived and passed its size check.

### Are the date filters in my time zone?

Yes. **From** starts at 00:00:00 and **To** ends at 23:59:59 local time, both inclusive.

### Do tags match filenames?

No, captions only. Matching is case-insensitive substring matching on the message's text.

### Is `#` special in tags?

No. `#report` matches text containing literally `#report`; `report` matches both.

### Can I use regular expressions?

Not as shipped. `matchesTags` uses `includes`; swapping in a regex is a small change — see the extension points.

### Will it keep working after Telegram updates?

Maybe not. Web K's internals are not a public API. The script checks for what it needs on every run and reports a clear problem rather than failing silently. If a check starts failing, please open an issue with diagnostics.

### How do I update the script?

Tampermonkey and Violentmonkey check the `@updateURL` in the metadata block, so updates arrive automatically. To update by hand, reinstall from the raw file and hard-refresh Telegram Web.

### Is it safe to paste diagnostics into a public issue?

Yes. Diagnostics contain no message text, captions, filenames from your chats, or credentials — only capability flags, the numeric chat id, your date range, tag count, counters, and recent log lines.
