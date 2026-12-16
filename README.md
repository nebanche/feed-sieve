# Feed Sieve

A standalone Chrome extension that screens posts on X Home before showing them. It starts with narrow offline rules. select Jev and add your TypeSafe API key.

## Install on Chrome

[Download the source ZIP](https://github.com/nebanche/feed-sieve/archive/refs/heads/main.zip) and extract it, or clone this repository.

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Choose **Load unpacked** and select the **extension** folder beside this file. Keep that folder in place. There is no build step or local server to run.
3. Reload any open X tabs and visit [Home](https://x.com/home). **For You** is filtered by default. Turn on **Include Following** in settings if you use that tab.
4. Open **Feed Sieve** from Chrome’s extensions menu. The switch pauses filtering immediately. **Settings** opens the controls, test form and archive.

To update after editing the source, reload Feed Sieve in Chrome’s extensions page and refresh X.

## Use Jev

- Select **Jev** in **Settings**, paste your [TypeSafe API key](https://docs.typesafe.ai/api/system-one), and review the judge question. A “yes” means hide. The default threshold of 80% is our choice. Raise it if too many posts disappear.
- Click **Save changes** and allow access to the provider host. Saving applies the settings to open X tabs, so switch off **Filter For You** first to try the provider without processing your feed.
- Use **Test a post** to check a sample. Tests use the saved settings even while paused, can incur provider charges, and never enter the archive. Try the sample video caption, then a description of a project you built.
- Optionally enable **Check for AI writing** with a separate [Pangram API key](https://docs.pangram.com/api-reference/ai-detection). This submits remaining posts of at least 50 words and hides those with at least 80% of the text classified as AI-generated. This score is a text fraction. Jev’s score is a probability. Both can misclassify posts. Pangram is a separate paid service and can cost substantially more than Jev.
- **Show once** reveals a collapsed post until X replaces that row or the filter refreshes. Open **Archive** and select **Hidden** to review false positives. Search by text or handle, open the original, remove a record, export the full archive as JSON, or clear all records.

Inspired by [Bouncer](https://github.com/imbue-ai/bouncer). It uses a Chrome service worker and calls the provider APIs directly. It does not bundle or inject another extension.

The fallback offline rules catch a few common English engagement prompts and short video teasers. They do not perform semantic classification. Jev uses the `jev-latest` model with one yes/no question. Neither mode analyzes image pixels, video frames, audio or the destination of a link. Captionless media without usable text passes through.

## Data and failure behavior

- The content script runs on `https://x.com` to support in-page navigation. It checks the first Home tab and optionally the second, using tab position. It ignores profile, post detail, search and message pages. Changes to X’s markup or tab order may affect coverage. Posts without a recognizable timestamp permalink, including many ads, pass through after a short wait.
- With both external services off there are no provider requests. Enabling Jev sends the configured question, extracted text and media type to TypeSafe. Enabling Pangram sends eligible text to Pangram. Text includes visible captions, quoted text, link cards and image descriptions up to 4,000 characters. This can include protected posts and mentions. Neither provider receives X cookies, separate author fields or post IDs. Requests can be billed even when canceled or timed out.
- Provider keys live in Chrome’s local extension storage, restricted to trusted extension contexts. They are not synced or separately encrypted. Saving with a provider disabled clears its key and releases its host permission. Pausing preserves keys.
- The archive is on by default. It stores one record per post ID, up to the most recent 5,000 distinct posts written, in this profile’s IndexedDB. It includes the handle, extracted text, media type, decision, score if available, provider and timestamp. Accounts in the same profile share the archive. Disabling archiving leaves prior records intact. Exported files contain post text. Incognito is disabled.
- The worker shares identical in-flight requests and remembers 512 successful decisions in memory until settings change or the worker stops. Scrolling back after a restart can incur another request. At most six checks run at a time and 48 wait. Jev alone has a three-second timeout. Combined checks get six seconds, with a nine-second budget including queue time. The timeline has an independent 12-second guard. Overload, invalid responses and timeouts leave posts visible. The popup shows the last provider issue during the worker session.

## Test and modify

Use Node 22 or newer. Only tests require npm dependencies.

```sh
npm ci
npm test
npm run demo
```

Visit [the sample timeline](http://127.0.0.1:4179/home) while the demo runs. It uses synthetic posts, the real content script, local judge and a separate browser archive. The demo has no access to X or external providers. Stop it with Ctrl+C.

| File under `extension/` | Responsibility |
| --- | --- |
| `config.js` | Default question, threshold and provider hosts |
| `content.js`, `content.css` | X selectors, pending mask, collapse and reveal |
| `judges.js` | Offline rules and provider requests |
| `engine.js`, `background.js` | Queue, cache, cancellation and extension messages |
| `archive.js` | IndexedDB transactions, retention and search |
| `options.*`, `popup.*`, `ui.*` | Controls and review UI |

Tests use jsdom, fake IndexedDB and mocked provider responses. They run without keys or network access. For a live check, start paused, run a test post with the configured provider, then enable the filter and compare the For You and Following tabs. Confirm that opening a post directly still shows its full text.

## License

Feed Sieve is available under the [MIT License](LICENSE).
