// Safe rendering of untrusted HTML (email bodies, HTML attachments, converted DOCX).
//
// Layers of defence:
//  1. The HTML is parsed with DOMParser, which creates an inert document: no scripts run
//     and nothing is fetched while we clean it.
//  2. Dangerous elements and attributes are removed, links are disarmed (no navigation).
//  3. The result is shown in an <iframe sandbox> WITHOUT allow-scripts and WITHOUT
//     allow-same-origin, so it cannot run code or touch this page.
//  4. A Content-Security-Policy <meta> is injected first in the iframe document. Remote
//     content (tracking pixels, web fonts, stylesheets) is blocked unless the user opts in.
//  5. In production the page's own CSP (vite.config.ts) is inherited by the iframe too.

export interface LinkInfo {
  text: string;
  href: string;
  /** The visible text looks like a URL/domain that differs from the real destination. */
  mismatch: boolean;
  source: 'html' | 'text';
}

export interface PreparedHtml {
  /** Sanitised HTML, without the CSP header (added by buildSrcdoc). */
  html: string;
  remoteCount: number;
  links: LinkInfo[];
}

const REMOVE_TAGS = [
  'script', 'noscript', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet',
  'base', 'portal', 'template',
];

const REMOTE_RE = /^\s*(https?:)?\/\//i;
const CSS_REMOTE_RE = /url\(\s*['"]?\s*(https?:)?\/\//gi;

function hostOf(s: string): string | null {
  try {
    const t = s.trim();
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `http://${t}`);
    return u.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

/** True when visible link text looks like a URL or domain name. */
function looksLikeUrl(text: string): boolean {
  const t = text.trim();
  if (!t || /\s/.test(t)) return false;
  return /^(https?:\/\/|www\.)/i.test(t) || /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(t);
}

export function linkMismatch(text: string, href: string): boolean {
  if (!looksLikeUrl(text) || !/^https?:/i.test(href.trim())) return false;
  const a = hostOf(text);
  const b = hostOf(href);
  return !!a && !!b && a !== b;
}

/**
 * Clean untrusted HTML.
 * @param cidMap Content-ID (without <>) → data: URL, for inline images.
 */
export function prepareHtml(raw: string, cidMap: Map<string, string> = new Map()): PreparedHtml {
  // Replace cid: references (in src, background, CSS url()) with data: URLs.
  const withCid = raw.replace(/cid:([^"'\s)>]+)/gi, (m, id: string) => {
    let key = id;
    try { key = decodeURIComponent(id); } catch { /* keep as is */ }
    return cidMap.get(key) ?? cidMap.get(key.toLowerCase()) ?? m;
  });

  // Note: Chrome logs a CSP "inline event handler" error here when the email has onclick=
  // etc. That is expected: the handler is blocked and then removed below, never run.
  const doc = new DOMParser().parseFromString(withCid, 'text/html');
  let remoteCount = 0;
  const links: LinkInfo[] = [];

  doc.querySelectorAll(REMOVE_TAGS.join(',')).forEach((el) => el.remove());
  // <meta http-equiv="refresh"> would navigate the frame; other meta tags (incl. a
  // CSP that the email itself carries) are dropped too.
  doc.querySelectorAll('meta').forEach((el) => {
    if (el.hasAttribute('http-equiv')) el.remove();
  });
  doc.querySelectorAll('link').forEach((el) => {
    const rel = (el.getAttribute('rel') || '').toLowerCase();
    const href = el.getAttribute('href') || '';
    if (rel.includes('stylesheet') && REMOTE_RE.test(href)) remoteCount++;
    else el.remove(); // prefetch, preconnect, icons, imports, ...
  });

  doc.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const value = attr.value;
      if (name.startsWith('on')) {
        el.removeAttribute(attr.name);
        continue;
      }
      if (/^\s*(javascript|vbscript|data:text\/html)/i.test(value) && name !== 'title' && name !== 'alt') {
        el.removeAttribute(attr.name);
        continue;
      }
      if (['src', 'background', 'poster', 'srcset', 'lowsrc', 'dynsrc'].includes(name) && REMOTE_RE.test(value)) {
        remoteCount++;
      }
      if (name === 'style') {
        const n = value.match(CSS_REMOTE_RE)?.length ?? 0;
        remoteCount += n;
      }
    }
  });

  doc.querySelectorAll('style').forEach((s) => {
    remoteCount += s.textContent?.match(CSS_REMOTE_RE)?.length ?? 0;
    remoteCount += s.textContent?.match(/@import/gi)?.length ?? 0;
  });

  // Disarm links: keep the destination visible on hover, but clicking does nothing.
  doc.querySelectorAll('a[href], area[href]').forEach((a) => {
    const href = a.getAttribute('href') || '';
    const text = (a.textContent || '').trim();
    if (!href.startsWith('#')) {
      links.push({ text, href, mismatch: linkMismatch(text, href), source: 'html' });
    }
    a.removeAttribute('href');
    a.removeAttribute('target');
    a.setAttribute('title', `Link (disabled): ${href}`);
    a.setAttribute('data-href', href);
  });

  // Forms can't submit (sandbox + form-action 'none'), but remove their targets anyway.
  doc.querySelectorAll('form').forEach((f) => {
    f.removeAttribute('action');
    f.removeAttribute('target');
  });
  doc.querySelectorAll('[formaction]').forEach((el) => el.removeAttribute('formaction'));

  return { html: doc.documentElement.outerHTML, remoteCount, links };
}

export function buildSrcdoc(cleanHtml: string, allowRemote: boolean): string {
  const remote = allowRemote ? ' https: http:' : '';
  const csp = [
    "default-src 'none'",
    `img-src data:${remote}`,
    `style-src 'unsafe-inline'${remote}`,
    `font-src data:${remote}`,
    'media-src data:',
    "form-action 'none'",
  ].join('; ');
  const head =
    `<meta http-equiv="Content-Security-Policy" content="${csp}">` +
    '<meta name="referrer" content="no-referrer">' +
    '<meta charset="utf-8">' +
    '<style>a[data-href]{text-decoration:underline;cursor:help}</style>';
  // Our CSP must come first, before any content of the email.
  return `<!DOCTYPE html><html><head>${head}</head><body>` +
    // Re-parse the cleaned document inside our wrapper: the parser merges the email's
    // own <html>/<head>/<body> into ours, so our meta tags stay first.
    cleanHtml.replace(/^<html[^>]*>/i, '').replace(/<\/html>\s*$/i, '') +
    '</body></html>';
}

/** Create a sandboxed iframe that auto-sizes to a reasonable height. */
export function sandboxFrame(srcdoc: string, title: string, height = '70vh'): HTMLIFrameElement {
  const f = document.createElement('iframe');
  // No allow-scripts, no allow-same-origin, no allow-popups, no allow-top-navigation.
  f.setAttribute('sandbox', '');
  f.setAttribute('referrerpolicy', 'no-referrer');
  f.setAttribute('title', title);
  f.className = 'sandbox';
  f.style.height = height;
  f.srcdoc = srcdoc;
  return f;
}

export function wrapPlainText(text: string): string {
  const esc = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<pre style="white-space:pre-wrap;word-break:break-word;font:14px/1.5 ui-monospace,monospace">${esc}</pre>`;
}

/** Find URLs in plain text. */
export function linksFromText(text: string): LinkInfo[] {
  const out: LinkInfo[] = [];
  const re = /\bhttps?:\/\/[^\s<>"')\]]+/gi;
  for (const m of text.matchAll(re)) {
    out.push({ text: '', href: m[0], mismatch: false, source: 'text' });
  }
  return out;
}
