## What this changes

<!-- The problem, then the change. -->

## Why

<!-- Why this approach over the alternatives. -->

## How it was tested

<!-- There is no automated browser suite, so please say what you actually exercised. -->

- [ ] `node --check telegram-batch-video-downloader.user.js` passes
- [ ] Range with no videos / one video / many videos
- [ ] Empty tags, Match ANY, Match ALL
- [ ] Folder mode
- [ ] Browser Downloads mode
- [ ] Filename collision (same video twice)
- [ ] Cancellation during search and during a download
- [ ] Non-Chromium browser (only if the folder code was touched)
- [ ] A chat with GIFs / round video messages — still rejected

Browser(s) tested:

## Checklist

- [ ] `@version` in the metadata block and the `VERSION` constant match
- [ ] `CHANGELOG.md` updated
- [ ] Docs updated if behaviour changed; new error messages added to `docs/TROUBLESHOOTING.md`
- [ ] Still one file, no dependencies, no new globals
- [ ] Every new access to Telegram internals is guarded with a fallback or a readiness problem
