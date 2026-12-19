# Security

EML Viewer is built to open untrusted and malicious emails safely. Everything runs in
your browser and nothing is uploaded. Email content is shown in sandboxed frames where
scripts can't run, PDFs are drawn as images, and remote content is blocked by default.

**→ Full explanation: [How EML Viewer works, and how it keeps you safe](docs/how-it-works.md)**

## Summary of protections

| Threat | Protection |
|---|---|
| Your email being uploaded or leaked | No server; all processing in the browser; CSP `connect-src 'self'` blocks sending data elsewhere; no analytics or third-party scripts |
| Scripts in HTML emails | Inert parsing + sanitiser + `<iframe sandbox="">` (no scripts, opaque origin) + per-frame CSP + page CSP |
| Malicious PDFs | Rendered to canvas by pdf.js; no PDF JavaScript, no XFA, no clickable links/actions; no `eval` allowed by CSP |
| Malicious Word documents | Converted to HTML by docx-preview (macros can't run in a browser); altChunks off; then sanitised and sandboxed like an email |
| SVG / image tricks | Shown only through `<img>`, where scripts never run |
| Phishing links | Links disabled in previews; real destinations listed; mismatches flagged |
| Tracking pixels | Remote images, fonts and styles blocked until you opt in per message |
| Executables and other files | Never opened; only saved after a warning |
| Data left behind | Memory only; nothing in storage, cookies or caches; **Clear & delete** revokes and removes everything |

## Limits

EML Viewer isn't an antivirus, and it doesn't protect files after you save them to
disk. It relies on your browser and on its libraries (pdf.js, docx-preview, postal-mime)
being correct, so keep your browser up to date. See
[What EML Viewer does not protect against](docs/how-it-works.md#what-eml-viewer-does-not-protect-against).

## Reporting a vulnerability

If you find a way for email content to run code, reach the network, escape the sandbox or
leave data behind, please report it **privately**: open the repository's **Security** tab
→ **Report a vulnerability**. Please don't open a public issue for security problems.

Include, if you can, a minimal `.eml` that shows the problem (with any real personal data
removed), the browser and version, and what you expected versus what happened.
