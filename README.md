# EML Viewer

Open and inspect `.eml` email files **entirely in your browser**. No server, no upload, no tracking.

**Features**

- **Message:** a summary (Subject, From, Reply-To, Return-Path, To, Date, Message-ID) with a Copy button on each that copies just the value, e.g. the bare address. Below it, the rendered email (HTML or plain text) in a locked-down sandbox, with inline (`cid:`) images.
- **Headers:** SPF / DKIM / DMARC results, the delivery path (`Received` hops with delays), and a searchable list of every header, each with a copy button.
- **Raw:** the full source, or a *Headers & parts* view that splits it into headers and MIME parts. Copy buttons on every header (value or full line). Each part has a one-click **Copy base64** (attachments, images) or **Copy content** (text), plus copies of its headers or the whole part.
- **Attachments:** preview PDFs, Word (`.docx`) documents, images, text and HTML files. Anything can also be saved, or copied as base64.
- **Attached emails** (e.g. a reported phishing email sent as an `.eml` attachment): open them in the full viewer with **Open as email**, and go back with the breadcrumb. The Raw view also lists their parts, so you can copy the base64 of files inside them.
- **Links:** every link in the email, with a warning when the text shows one address but the link goes to another.
- **Warnings** for common phishing signs: a Reply-To on another domain, a sender name that holds a different email address, and failed authentication.

## Privacy and deletion

- The file is read with the browser's File API and parsed in JavaScript. **It is never uploaded**. The site is only static files on GitHub Pages.
- Nothing is written to local storage, IndexedDB, cookies or caches. The email exists only in the tab's memory.
- **Clear & delete** (or closing the tab) throws away the parsed data, revokes every temporary `blob:` URL and removes all previews.
- Remote images, fonts and stylesheets are **blocked by default**, so opening an email in the viewer doesn't alert the sender through tracking pixels. You can load them for one message after a confirmation.

What the app can't control: your operating system may write memory to a swap file, and your browser has internal behaviour of its own. The app itself makes no copies.

## How it works and how it keeps you safe

Emails can be hostile, so nothing in them is allowed to run:

1. **No server.** Your file is read and processed only inside your browser tab, and the page's Content Security Policy blocks sending data anywhere else.
2. **HTML is cleaned and sealed off.** Scripts, event handlers, redirects and frames are removed in an inert copy. The result is shown in an `<iframe sandbox>` with **no** permissions (no scripts, no same-origin access, no popups, no forms, no navigation), plus its own strict CSP.
3. **Links are disabled.** Hover to see where they point, or use the Links tab, which flags deceptive links.
4. **PDFs are drawn as pictures** with [pdf.js](https://mozilla.github.io/pdf.js/). PDF JavaScript, forms, links and launch actions never run.
5. **Word files can't run macros.** They are converted to plain HTML, then cleaned and sandboxed like an email.
6. **Other files are never opened.** They can only be saved (after a warning) or copied as base64.
7. **Remote content is blocked** by default, so tracking pixels can't tell the sender you opened the email.

📖 **Full explanation, with diagrams and limits: [docs/how-it-works.md](docs/how-it-works.md)** · Reporting a problem: [SECURITY.md](SECURITY.md)

SPF/DKIM/DMARC are shown as reported by the receiving mail server. This app doesn't re-verify signatures, because that would need DNS lookups.

## Development

```bash
npm install
```

```bash
npm run dev
```

```bash
npm run build && npx vite preview
```

A test email with hostile content and sample attachments is in `samples/sample.eml`.

## Deploying

Pushing to `main` runs `.github/workflows/deploy.yml`, which builds the site and publishes it to GitHub Pages.
Enable it once under **Settings → Pages → Build and deployment → Source: GitHub Actions**.

## Built with

[postal-mime](https://github.com/postalsys/postal-mime) · [pdf.js](https://github.com/mozilla/pdf.js) · [docx-preview](https://github.com/VolodymyrBaydalka/docxjs) · [Vite](https://vite.dev)

## License

MIT
