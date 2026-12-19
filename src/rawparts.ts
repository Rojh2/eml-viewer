// Splits the raw message source into its headers and MIME parts, keeping every body
// exactly as it appears in the file (e.g. still base64-encoded), so it can be copied.
// postal-mime gives decoded content; this module gives the original text.

export interface RawHeader {
  key: string;
  /** Value with folded lines joined. */
  value: string;
  /** The header exactly as in the file, folding included. */
  line: string;
}

export interface RawPart {
  /** Part number, e.g. "1", "1.2". The top-level message is "". */
  path: string;
  headerText: string;
  headers: RawHeader[];
  body: string;
  /** The whole part: headers + blank line + body. */
  source: string;
  contentType: string;
  charset: string;
  encoding: string;
  filename: string;
  children: RawPart[];
}

const MAX_DEPTH = 30;
const MAX_PARTS = 2000;

export function parseRawHeaders(text: string): RawHeader[] {
  const out: RawHeader[] = [];
  for (const line of text.split(/\r?\n(?![ \t])/)) {
    if (!line.trim()) continue;
    const i = line.indexOf(':');
    if (i <= 0) continue;
    out.push({
      key: line.slice(0, i).trim(),
      value: line.slice(i + 1).replace(/\r?\n[ \t]+/g, ' ').trim(),
      line,
    });
  }
  return out;
}

function header(headers: RawHeader[], name: string): string {
  return headers.find((x) => x.key.toLowerCase() === name)?.value ?? '';
}

export function headerParam(value: string, name: string): string {
  const re = new RegExp(`;\\s*${name}(\\*)?\\s*=\\s*("([^"]*)"|[^;\\s]+)`, 'i');
  const m = value.match(re);
  if (!m) return '';
  let v = m[3] ?? m[2];
  if (m[1]) {
    // RFC 2231: charset'lang'percent-encoded
    const q = v.match(/^[^']*'[^']*'(.*)$/);
    if (q) {
      try { v = decodeURIComponent(q[1]); } catch { v = q[1]; }
    }
  }
  return v;
}

function splitHeadersBody(s: string): [string, string] {
  if (/^\r?\n/.test(s)) return ['', s.replace(/^\r?\n/, '')];
  const m = s.match(/\r?\n\r?\n/);
  if (!m || m.index === undefined) return [s, ''];
  return [s.slice(0, m.index), s.slice(m.index + m[0].length)];
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function splitMultipart(body: string, boundary: string): string[] {
  const re = new RegExp(`(^|\\r?\\n)--${escapeRe(boundary)}(--)?[ \\t]*(?=\\r?\\n|$)`, 'g');
  const marks: { start: number; end: number; close: boolean }[] = [];
  for (const m of body.matchAll(re)) {
    marks.push({ start: m.index!, end: m.index! + m[0].length, close: !!m[2] });
  }
  const parts: string[] = [];
  for (let i = 0; i < marks.length; i++) {
    if (marks[i].close) break;
    const end = i + 1 < marks.length ? marks[i + 1].start : body.length;
    parts.push(body.slice(marks[i].end, end).replace(/^\r?\n/, ''));
  }
  return parts;
}

export function parseRawMessage(source: string): RawPart {
  let count = 0;

  const parse = (src: string, path: string, depth: number): RawPart => {
    count++;
    const [headerText, body] = splitHeadersBody(src);
    const headers = parseRawHeaders(headerText);
    const ctRaw = header(headers, 'content-type') || 'text/plain';
    const contentType = ctRaw.split(';')[0].trim().toLowerCase();
    const disp = header(headers, 'content-disposition');
    const part: RawPart = {
      path,
      headerText,
      headers,
      body,
      source: src,
      contentType,
      charset: headerParam(ctRaw, 'charset').toLowerCase(),
      encoding: (header(headers, 'content-transfer-encoding') || '7bit').toLowerCase(),
      filename: headerParam(disp, 'filename') || headerParam(ctRaw, 'name'),
      children: [],
    };
    if (depth >= MAX_DEPTH || count >= MAX_PARTS) return part;

    const boundary = headerParam(ctRaw, 'boundary');
    if (contentType.startsWith('multipart/') && boundary) {
      splitMultipart(body, boundary).forEach((s, i) => {
        if (count < MAX_PARTS) {
          part.children.push(parse(s, path ? `${path}.${i + 1}` : String(i + 1), depth + 1));
        }
      });
    } else if (contentType === 'message/rfc822' || /\.eml$/i.test(part.filename)) {
      // An attached email: decode it (often base64) and show its parts too.
      let inner: string | null = body;
      try {
        if (part.encoding === 'base64') inner = new TextDecoder('utf-8').decode(decodeB64(body));
        else if (part.encoding === 'quoted-printable') inner = new TextDecoder('utf-8').decode(decodeQP(body));
      } catch {
        inner = null;
      }
      if (inner && /^[\x21-\x39\x3b-\x7e]+:/m.test(inner.slice(0, 2000))) {
        part.children.push(parse(inner, path ? `${path}.1` : '1', depth + 1));
      }
    }
    return part;
  };

  return parse(source, '', 0);
}

function decodeQP(s: string): Uint8Array {
  const clean = s.replace(/=\r?\n/g, '');
  const out: number[] = [];
  const enc = new TextEncoder();
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    if (c === '=' && /^[0-9A-Fa-f]{2}$/.test(clean.slice(i + 1, i + 3))) {
      out.push(parseInt(clean.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      out.push(...enc.encode(c));
    }
  }
  return new Uint8Array(out);
}

function decodeB64(s: string): Uint8Array {
  const bin = atob(s.replace(/[^A-Za-z0-9+/=]/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** True when the part's body can be shown as readable text after decoding. */
export function isTextual(p: RawPart): boolean {
  return p.contentType.startsWith('text/') || p.contentType === 'message/rfc822' ||
    p.contentType === 'application/json' || p.contentType === 'application/xml';
}

/** Decode the transfer encoding and charset. Returns null if it can't be decoded. */
export function decodedText(p: RawPart): string | null {
  try {
    let bytes: Uint8Array;
    if (p.encoding === 'base64') bytes = decodeB64(p.body);
    else if (p.encoding === 'quoted-printable') bytes = decodeQP(p.body);
    else return p.body;
    let dec: TextDecoder;
    try { dec = new TextDecoder(p.charset || 'utf-8'); } catch { dec = new TextDecoder('utf-8'); }
    return dec.decode(bytes);
  } catch {
    return null;
  }
}
