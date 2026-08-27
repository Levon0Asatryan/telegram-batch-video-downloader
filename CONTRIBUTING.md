# Contributing

Thanks for looking. Issues and pull requests are both welcome.

## Reporting a bug

Please include:

1. **What you did** — chat type (channel, group, forum topic), date range, tags, matching mode, destination.
2. **What you expected** and **what actually happened**.
3. **Diagnostics.** Click **Copy diagnostics** in the status panel and paste the whole output. It contains no message text, captions, or credentials — see the [diagnostics reference](docs/TROUBLESHOOTING.md#diagnostics-reference).
4. **Browser** and version; **userscript manager** and version.
5. **Console errors** from DevTools, if any.

Check [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) first — most reports are a wrong client (`/a/` instead of `/k/`), a stale page needing a hard refresh, or intentionally rejected non-video media.

Never attach the video itself. If a specific message is involved, the message id from the log lines is enough.

## Requesting a feature

Describe the workflow you want, not just the control. "I archive one channel monthly and want to skip files I already have" tells us more than "add a checkbox".

Out of scope, deliberately:

- Bypassing Telegram restrictions or rate limits. The `noforwards` guard is deliberate; PRs removing it will be closed.
- Anything that sends data to a third-party service.
- Media types other than video — that is a different tool, or a well-argued PR.

## Development setup

There is no build step and no dependencies.

1. Clone the repository.
2. In your userscript manager, create a new script and paste in `telegram-batch-video-downloader.user.js` — or point the manager at your local file if it supports that.
3. Edit, save, then hard-refresh <https://web.telegram.org/k/>.

Before opening a PR, at minimum:

```bash
node --check telegram-batch-video-downloader.user.js
```

CI runs that same check plus metadata-block validation on every push and pull request.

## Guidelines

**Keep it one file with no dependencies.** The whole value of a userscript is that a user can read it before running it.

**Respect the five design rules** (expanded in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#design-goals)):

1. Never write a wrong file — verify size before writing.
2. Never guess what a video is — validate the document, do not sniff names.
3. Degrade instead of failing — every capability check needs a working fallback.
4. Never circumvent a restriction — `noforwards` is honoured, never bypassed.
5. Stay debuggable — log rejections and count outcomes.

**Style**, matching the existing code:

- Two-space indentation, semicolons, double-quoted strings, `const`/`let`.
- Small named functions; pure helpers stay pure.
- Comment *why*, not *what*, especially around Telegram's internals and the fallback paths.
- No new globals beyond the single `window.TelegramBatchVideoDownloader` export.
- Keep the UI inside the shadow root.

**When touching Telegram's internals**, guard every access. Web K is not a public API: check for the method, add a readiness problem or a fallback if it is missing, and never assume a return shape — see how `nativeResultToBlob` accepts a blob, a `.blob`, or a URL.

**Version bumps.** Update `@version` in the metadata block *and* the `VERSION` constant — they must match — and add a `CHANGELOG.md` entry. Behavioural changes bump the minor version; fixes bump the patch.

**Documentation.** If you change behaviour, update the affected docs in the same PR. New failure messages belong in `docs/TROUBLESHOOTING.md`.

## Testing a change

No automated browser suite exists, so please exercise the paths your change touches and say what you tested:

- A range with no videos, one video, and many videos.
- Empty tags, ANY mode, ALL mode, and a tag that matches nothing.
- Folder mode and browser-Downloads mode.
- A filename collision (download the same video twice).
- Cancellation during search and during a download.
- A non-Chromium browser, if your change goes near the folder code.
- A chat containing GIFs and round video messages — confirm they are still rejected.

## Submitting a pull request

- One logical change per PR.
- Explain the problem, not only the diff.
- Note anything you could not test.
- Do not bundle unrelated reformatting; it hides the real change.
