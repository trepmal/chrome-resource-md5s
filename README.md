# Resource MD5 Hashes

> [!NOTE]
> Created with the aid of AI tooling.

A Manifest V3 Chrome extension that lists the **MD5 hash of every asset** loaded by
the current tab — JavaScript, CSS, images, fonts, media, and the document itself —
including cross-origin/CDN resources.

<img width="668" height="544" alt="screenshot" src="https://github.com/user-attachments/assets/da814ec8-a720-4569-b49c-09cb6dafbeab" />

## Install (unpacked)

1. Open `chrome://extensions`.
2. Toggle **Developer mode** on (top right).
3. Click **Load unpacked** and select this folder.
4. Pin the extension, open any `http(s)` page, and click the toolbar icon.

## Usage

- The popup scans the active tab and streams in one row per asset: **Type · URL · MD5**.
- **JavaScript only** checkbox and the **URL filter** box narrow the list.
- Click any MD5 cell to copy that hash. **Copy all as JSON** exports everything.
- **Rescan** re-runs against the current tab.

## How it works

- Resource URLs are collected in the page via `performance.getEntriesByType("resource")`
  plus a DOM sweep (`<script src>`, stylesheet/preload `<link>`, `<img>`, `<source>`).
- The popup then fetches each URL and hashes the bytes. Because extension pages hold
  `host_permissions: <all_urls>`, cross-origin assets can be fetched (bypassing CORS),
  which a content script could not do.
- `crypto.subtle` deliberately omits MD5, so `md5.js` is a dependency-free RFC 1321
  implementation. It is verified against the RFC test vectors and Node's `crypto`.

## Limitations

- Fetches use `cache: "force-cache"` to reuse the bytes the browser already has, but a
  resource that is dynamically generated per-request (or served with different content)
  may hash differently than the copy the page executed.
- Only `http(s)` resources are hashed; `data:`, `blob:`, and inline scripts are skipped.
- `chrome://`, extension, and Web Store pages cannot be scanned (Chrome blocks injection).
- The `performance` resource buffer caps at ~250 entries. Assets beyond that cap
  are only picked up if they are DOM-declared (`<script src>`, stylesheet/preload
  `<link>`, `<img>`, `<source>`); other buffered-out fetches (e.g. `fetch`/XHR,
  `<link rel="modulepreload">`) may be missed.

## Privacy

Assets are fetched with `credentials: "include"` so that authenticated resources
hash identically to the copy the page loaded. Combined with the `<all_urls>` host
permission, this means the popup sends your cookies to **every** asset URL the page
referenced — including third-party CDNs and any other origin the page happened to
link. Scans run only on the active tab and only when you open the popup, but be
aware that hashing a page will make credentialed requests to those origins.
