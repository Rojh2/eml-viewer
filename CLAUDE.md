# EML Viewer — rules for every change

A static, browser-only viewer for `.eml` files, hosted on GitHub Pages.
These rules are the point of the project. Every change must keep all of them true.

## 1. No backend, nothing leaves the device
- The email file is read with the File API and parsed in the browser. Never upload,
  send, or `fetch` it (or any part of it) anywhere. No analytics, no third-party
  scripts, no CDN: every dependency is bundled from npm at build time.
- The production CSP in `vite.config.ts` keeps `connect-src 'self'`. Don't loosen it.

## 2. Treat every email as hostile
- Untrusted HTML (email bodies, HTML attachments, converted DOCX) goes through
  `prepareHtml()` and is shown only with `sandboxFrame()` and `buildSrcdoc()` in `src/sandbox.ts`.
- The iframe sandbox stays empty: **never** add `allow-scripts`, `allow-same-origin`,
  `allow-popups`, `allow-forms` or `allow-top-navigation`.
- Never put untrusted strings into `innerHTML` in the main page. Use `h()` and
  `textContent` (`src/dom.ts`).
- Links in emails are disabled (href removed). Show the destination; never navigate.
- pdf.js renders to canvas only: no annotation/link layer, XFA off, no scripting.
- Don't preview formats in the main page that could run code. Unknown types are
  "download only", with a warning first.

## 3. Privacy: remote content is blocked by default
- Remote images, stylesheets and fonts (tracking pixels) are blocked by the iframe's CSP
  until the user clicks "Load remote content" and confirms. Keep it opt-in, per message.
- `<meta name="referrer" content="no-referrer">` on the page and in every frame.

## 4. Memory only — "deleted after the session"
- Never use localStorage, sessionStorage, IndexedDB, cookies, the Cache API or a
  service worker for anything that contains email data.
- Every `URL.createObjectURL` goes into `session.objectUrls`; every other resource that
  needs teardown goes into `session.cleanups`. "Clear & delete" and `pagehide` call
  `clearAll()`, which revokes and removes everything.
- Be honest in the UI and docs: the app keeps no copies, but it can't control OS swap,
  crash dumps or browser internals.

## 5. Honest analysis
- Authentication results (SPF/DKIM/DMARC) are *as reported by the receiving server* in
  `Authentication-Results`. We don't verify signatures (that needs DNS). Say so.
- Heuristics (Reply-To mismatch, deceptive links, display-name spoofing) are hints,
  not verdicts.

## Development
- `npm run dev` for local work. `npm run build` type-checks and builds to `dist/`.
- Test with `samples/sample.eml` (regenerate with `python3 samples/make_sample.py samples/sample.eml`).
  It contains a script, an `onerror` handler, a meta refresh, a tracking pixel, a
  deceptive link, a cid image, and PDF/DOCX/PNG attachments. After a change, check
  with `npm run build && npx vite preview` (the CSP is only added in the build) that none of the
  hostile parts work and that no request leaves localhost.
