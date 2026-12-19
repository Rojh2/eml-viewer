# How EML Viewer works, and how it keeps you safe

EML Viewer opens `.eml` email files, including suspicious ones such as reported phishing
emails, without letting anything in them run on your computer or reach the internet.
This page explains how, in plain language first and then in technical detail.

**Contents**

- [The short version](#the-short-version)
- [Where your file goes (nowhere)](#where-your-file-goes-nowhere)
- [What happens when you open a file](#what-happens-when-you-open-a-file)
- [How each type of content is made safe](#how-each-type-of-content-is-made-safe)
  - [The email body (HTML)](#the-email-body-html)
  - [PDF files](#pdf-files)
  - [Word documents (.docx)](#word-documents-docx)
  - [Images](#images)
  - [Attached emails](#attached-emails)
  - [Everything else](#everything-else)
- [The safety layers](#the-safety-layers)
- [Privacy: tracking pixels and remote content](#privacy-tracking-pixels-and-remote-content)
- [How deletion works](#how-deletion-works)
- [What EML Viewer does not protect against](#what-eml-viewer-does-not-protect-against)
- [How to check these claims yourself](#how-to-check-these-claims-yourself)

---

## The short version

- **Your file never leaves your device.** There is no server. The website is a set of
  static files, and everything happens inside your own browser tab.
- **Nothing in the email can run.** Scripts, macros and PDF JavaScript are never run.
  Email content is shown inside a sealed-off frame that the browser itself prevents from
  running code, opening pages or reaching the rest of the app.
- **Files are looked at, not opened.** PDFs are drawn as pictures. Word documents are
  converted to plain formatted text. Nothing is handed to Adobe Reader, Microsoft Word or
  any other program on your computer, which is where most document malware does its damage.
- **Nothing is fetched from the internet** unless you ask for it, so the sender can't
  see that you opened the email.
- **Closing the tab or pressing "Clear & delete" removes everything.** Nothing was ever
  saved to disk by the app.

---

## Where your file goes (nowhere)

```mermaid
flowchart LR
    A["Your .eml file<br/>(on your computer)"] -->|"read by the browser<br/>(File API)"| B["Browser tab memory"]
    B --> C["Parse & sanitise<br/>(JavaScript in the tab)"]
    C --> D["Sandboxed previews<br/>on your screen"]
    S[("GitHub Pages<br/>static files only")] -.->|"sends the app's code once<br/>(HTML, JS, CSS)"| B
    B -.-x|"never sent back"| S
```

When you visit the site, GitHub Pages sends your browser the app's code: some HTML,
JavaScript and CSS. That's all the server ever does. It has no upload endpoint, no
database and no code that runs on the server.

When you pick a file, the browser reads it into the tab's memory with the standard
[File API](https://developer.mozilla.org/en-US/docs/Web/API/File_API). From then on, all
the work happens in JavaScript inside that tab.

This isn't only a promise, because the browser enforces it: the page's
[Content Security Policy](#layer-5-content-security-policy-csp) contains
`connect-src 'self'`, which forbids the app from sending data to any other server. The app
also contains no analytics, no trackers and no third-party scripts. Every library is
bundled into the site at build time.

---

## What happens when you open a file

```mermaid
flowchart TD
    F["Choose or drop a .eml file"] --> P["postal-mime parses the email<br/>(pure JavaScript, in memory)"]
    P --> H["Headers<br/>shown as plain text"]
    P --> R["Raw source<br/>shown as plain text"]
    P --> B["HTML body"]
    P --> AT["Attachments"]
    B --> SAN["Sanitiser: inert parse,<br/>remove scripts, handlers, refresh,<br/>disable links"]
    SAN --> IF["Sandboxed iframe<br/>no scripts · no same-origin · no navigation<br/>+ its own CSP"]
    AT --> PDF["PDF → pdf.js<br/>drawn to canvas (pictures)"]
    AT --> DOCX["DOCX → docx-preview<br/>→ sanitiser → sandboxed iframe"]
    AT --> IMG["Image → shown as a picture<br/>(no scripts possible)"]
    AT --> EML["Attached email →<br/>opened in this same viewer"]
    AT --> OTHER["Anything else →<br/>never opened, only saved on request"]
```

1. **Parsing.** [postal-mime](https://github.com/postalsys/postal-mime) splits the
   email into headers, text, HTML and attachments, and decodes base64 and
   quoted-printable. It is plain JavaScript: no plug-ins and no native code. It also has
   limits on nesting depth, number of parts and header size, so a deliberately malformed
   email can't make it run forever.
2. **Headers, raw source, links.** These are shown as **text only**, inserted with
   `textContent`, never as HTML. Text can't run. Anything in a header that looks like
   code is just displayed as characters.
3. **Content that would normally be "rendered"** (the HTML body, PDFs, Word files,
   images) goes through the protections described below.

---

## How each type of content is made safe

### The email body (HTML)

HTML emails are the most common way to attack someone who opens an email. They can
include scripts, invisible tracking images, forms that steal passwords, and links that
show one address but go to another. EML Viewer handles them in three steps.

**Step 1: an inert copy.** The HTML is loaded with the browser's
[`DOMParser`](https://developer.mozilla.org/en-US/docs/Web/API/DOMParser). It builds a
document that is never displayed: nothing in it runs and nothing is downloaded while it
is being examined.

**Step 2: clean it** (`prepareHtml()` in [`src/sandbox.ts`](../src/sandbox.ts)):

| Removed or disabled | Why |
|---|---|
| `<script>`, `<noscript>`, `<iframe>`, `<frame>`, `<object>`, `<embed>`, `<applet>`, `<base>`, `<portal>`, `<template>` | Elements that can run code, load other pages or change where links go |
| Every `on…` attribute (`onclick`, `onerror`, `onload`, …) | Event handlers are a common way to slip in code |
| `javascript:`, `vbscript:` and `data:text/html` URLs | Ways to run code from a link or attribute |
| `<meta http-equiv>`, including "refresh" | Could send the frame to a malicious page automatically |
| `<link>` tags other than stylesheets | Prefetching and preconnecting would contact the sender's servers |
| Link destinations (`href`) | **Links can't be clicked.** The real destination is shown on hover and listed in the Links tab, with a warning when the visible text says one address and the link goes to another |
| Form `action` and `formaction` | Forms can't send anything anywhere |

Images embedded in the email itself (`cid:` images) are converted to `data:` URLs, so they
show without contacting the internet.

**Step 3: show it in a sealed frame** (`sandboxFrame()` and `buildSrcdoc()`). The cleaned
HTML is shown in an `<iframe sandbox="">`. The empty `sandbox` attribute switches on
**every** restriction the browser offers:

| Sandbox restriction | Effect |
|---|---|
| no `allow-scripts` | No JavaScript runs, even if something slipped past the cleaner |
| no `allow-same-origin` | The frame is treated as a stranger: it can't read the app, its memory or any other data |
| no `allow-forms` | Forms can't be submitted |
| no `allow-popups` | It can't open new windows or tabs |
| no `allow-top-navigation` | It can't redirect the app to another page |
| no `allow-downloads` | It can't start a download |

On top of that, the frame gets **its own Content Security Policy** as the very first thing
in its document:

```
default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:;
media-src data:; form-action 'none'
```

So it can load nothing from the internet and has no permission to run scripts at all.

> The cleaner is useful, but it isn't what keeps you safe on its own. Even if an attacker
> found a trick it missed, the sandbox and the CSP still stop it from running. Each
> layer is designed to hold even if another one fails.

### PDF files

Malicious PDFs usually attack the **PDF reader program**: embedded JavaScript, launch
actions, bugs in Adobe Reader's font or image code, or links to phishing sites. EML
Viewer never hands the PDF to a reader program.

- PDFs are processed by [pdf.js](https://mozilla.github.io/pdf.js/), Mozilla's PDF engine
  (the one built into Firefox), written in JavaScript and running inside the browser's
  own security sandbox.
- The heavy work (parsing the file) happens in a separate
  [Web Worker](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API) thread.
- Each page is **drawn as a picture onto a `<canvas>`**. The app doesn't add pdf.js's
  annotation layer, so **links, buttons and form fields in the PDF are not clickable**.
  They are only pixels.
- **PDF JavaScript never runs.** The app uses only pdf.js's drawing API, not its viewer,
  so the part of pdf.js that could run scripts inside PDFs is never loaded.
- **XFA forms are turned off** (`enableXfa: false`).
- **Launch actions and embedded files are ignored.** A PDF can't start a program or drop
  a file through the viewer.
- As an extra safety net, the page's CSP doesn't allow `eval()` or `new Function()`.
  These were the route used by the most serious pdf.js vulnerability to date
  (CVE-2024-4367, fixed in pdf.js 4.2.67; this app uses a much newer version).

### Word documents (.docx)

Word documents usually attack you through **macros** (VBA code), external templates,
embedded objects (OLE) and links.

- A `.docx` file is a ZIP archive of XML files. [docx-preview](https://github.com/VolodymyrBaydalka/docxjs)
  reads that XML in JavaScript and turns it into ordinary HTML for display.
- **Macros can't run.** Browsers have no way to run VBA, and the converter only reads
  text, formatting, tables and images.
- **External templates, linked images and OLE objects are not fetched or opened.**
- "altChunks" (raw HTML or other documents embedded inside a Word file) are **turned
  off**. Comments aren't rendered.
- Images inside the document are converted to `data:` URLs.
- The resulting HTML then goes through **the same cleaner, sandboxed frame and CSP as an
  email body**. Links are disabled.

Older `.doc` files and other Office formats are not previewed at all.

### Images

- Shown with a plain `<img>` tag, from a temporary `blob:` URL that exists only in your
  browser's memory.
- When a browser shows an image through `<img>`, it never runs scripts, **even inside
  SVG files** (which can contain JavaScript when opened directly). SVG files are only ever
  shown this way.

### Attached emails

Reported phishing emails often arrive as an `.eml` file attached to another email. When you
click **Open attached email**, the inner email goes through **exactly the same steps** as
the outer one: same parser, same cleaner, same sandbox. The breadcrumb at the top takes
you back. Both are cleared together when you press **Clear & delete**.

### Everything else

Executables, scripts, archives (`.zip`), Office macro files, `.html` downloads you haven't
previewed, and any unknown format are **never opened or run**. The app only shows their
name, type and size, and lets you:

- **Copy base64**: copies text to your clipboard (useful for submitting a sample to a
  malware scanner). Copying text can't run anything.
- **Save…**: writes the file to your computer, **after a warning**. This is the only way
  a file from the email leaves the browser, and only when you choose it.

> Once you save a file, the browser's protection ends. Opening a saved attachment
> with another program is exactly as risky as opening it from your mail client.

---

## The safety layers

No single protection is perfect, so EML Viewer stacks several independent ones. An
attack would have to get through **all** of them.

```mermaid
flowchart TB
    subgraph L5["Layer 5 · Page Content Security Policy"]
      subgraph L4["Layer 4 · Frame's own Content Security Policy"]
        subgraph L3["Layer 3 · iframe sandbox (no scripts, no origin)"]
          subgraph L2["Layer 2 · Sanitiser (scripts, handlers, links removed)"]
            subgraph L1["Layer 1 · Inert parsing (nothing runs while examining)"]
              X["Untrusted email content"]
            end
          end
        end
      end
    end
```

#### Layer 1: inert parsing
Content is examined in documents that never run or load anything.

#### Layer 2: sanitiser
Code-running elements and attributes are removed and links are disarmed.

#### Layer 3: browser sandbox
`<iframe sandbox="">` with no permissions, and a unique opaque origin, so it can't touch
the app.

#### Layer 4: frame CSP
A strict policy inside each preview frame: no scripts and no network (remote images only
after you opt in).

#### Layer 5: Content Security Policy (CSP)
The whole app runs under this policy (set in [`vite.config.ts`](../vite.config.ts) and
added to the built page):

| Directive | Meaning |
|---|---|
| `default-src 'none'` | Start by allowing nothing |
| `script-src 'self' 'wasm-unsafe-eval'` | Only the app's own script files can run. No inline scripts, no `eval()`, no scripts from other sites. (`wasm-unsafe-eval` lets pdf.js use WebAssembly decoders for some image formats. It doesn't allow JavaScript `eval`.) |
| `connect-src 'self'` | The app can't send data to any other server |
| `frame-src 'none'` / `child-src 'none'` | Preview frames can't navigate to any website |
| `object-src 'none'` | No plug-ins (Flash, Java, …) |
| `form-action 'none'` | No form can submit anywhere |
| `base-uri 'none'` | A `<base>` tag can't redirect relative links |
| `img-src`, `style-src`, `font-src` include `https:` | Only so the optional **Load remote content** switch can work inside preview frames. The frames' own stricter policy still blocks remote content by default |

The page also sets `<meta name="referrer" content="no-referrer">`, so no other site is
ever told where a request came from.

#### Plus: the browser itself
Modern browsers run every tab in an isolated, low-privilege process. Even a page that
misbehaves is contained by the browser's own sandbox, which is separate from your files
and other programs.

---

## Privacy: tracking pixels and remote content

Many emails contain tiny invisible images hosted on the sender's server ("tracking pixels").
Loading one tells the sender **that you opened the email, when, and your IP address**.
For a phishing email, that confirms your address is live.

- By default, **all remote content is blocked**: images, stylesheets, fonts and
  `@import`. The Message tab shows how many items were blocked.
- **Load remote content** is available for one message at a time, after a confirmation.
  Even then, only images, styles and fonts load. Scripts still can't run, and links still
  can't be clicked.

---

## How deletion works

"Uploaded" files are never uploaded, so there is nothing on any server to delete. On your
device:

- The file is held only in the tab's memory: JavaScript variables and temporary `blob:`
  URLs.
- The app **never** writes email data to `localStorage`, `sessionStorage`, IndexedDB,
  cookies, the Cache API or a service worker.
- **Clear & delete**, choosing another file, or closing/leaving the tab:
  - revokes every temporary `blob:` URL,
  - shuts down pdf.js documents and their worker,
  - empties and removes every preview frame,
  - drops all references to the email, so the browser frees the memory.

**To be accurate:** the app can't control what your operating system or browser does
underneath. For example, the OS may move memory to a swap file, or the browser may keep
data in a crash report. The app itself never saves a copy anywhere. Files you choose to
**Save…** are written to your Downloads folder like any download, and stay there until
you delete them.

---

## What EML Viewer does not protect against

Being clear about the limits is part of being secure.

- **It is not an antivirus.** It doesn't scan files or tell you whether an attachment is
  malicious. It only lets you look at them safely. To check a file, use a malware scanner
  (the **Copy base64** button helps you submit samples).
- **Saved attachments are not protected.** Once a file is on your disk and you open it in
  another program, the protections above no longer apply.
- **Browser and library bugs.** The protections rely on your browser and on pdf.js,
  docx-preview and postal-mime being correct. Serious browser bugs ("zero-days") are rare,
  but they exist. **Keep your browser up to date**, and ideally analyse truly dangerous
  samples in a separate virtual machine.
- **Your own clicks.** Links in previews are disabled, but if you copy a link from the
  Links tab and open it yourself, you visit that site.
- **Load remote content** tells the sender's server your IP address and that the email
  was opened. Leave it off for suspicious emails.
- **Authentication results (SPF/DKIM/DMARC)** are shown as the receiving mail server
  reported them in the `Authentication-Results` header. EML Viewer doesn't re-check
  signatures (that would need DNS lookups). A forged email could include a fake header,
  so look at which server added it.
- **Phishing warnings are hints**, not verdicts. No warning doesn't mean an email is safe.
- **Development mode** (`npm run dev`) doesn't apply the page CSP, because the dev server
  needs inline scripts. Use the built version (`npm run build`, then `npx vite preview`) or
  the published site for real emails.

---

## How to check these claims yourself

You don't have to take this page's word for it:

1. **Watch the network.** Open your browser's developer tools (F12) → **Network** tab, then
   open an email. You will see the app's own files load, and nothing else: no uploads and
   no requests to other sites (unless you press **Load remote content**).
2. **Look at the sandbox.** In developer tools → **Elements**, find the preview `<iframe>`.
   It has `sandbox=""` and a `srcdoc` that starts with the Content-Security-Policy `<meta>`
   tag.
3. **Check the policy.** View the page source: the first `<meta>` tag in `<head>` is the
   page's Content-Security-Policy.
4. **Try the hostile sample.** [`samples/sample.eml`](../samples/sample.eml) contains a
   `<script>`, an `onerror` handler, a meta refresh to another site, a tracking pixel and a
   deceptive link. Open it: no alert appears, nothing redirects, the pixel is reported as
   blocked, and the link is flagged.
5. **Read the code.** The security-relevant parts are short:
   [`src/sandbox.ts`](../src/sandbox.ts) (cleaner and frames),
   [`src/attachments.ts`](../src/attachments.ts) (PDF, DOCX, image handling),
   [`src/session.ts`](../src/session.ts) (memory and clearing) and
   [`vite.config.ts`](../vite.config.ts) (page CSP).

Found a problem? See [SECURITY.md](../SECURITY.md).
