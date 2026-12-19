import type { Address, Email, Header } from 'postal-mime';
import { h, copyButton } from './dom';

export function formatAddress(a?: Address | Address[]): string {
  if (!a) return '';
  const list = Array.isArray(a) ? a : [a];
  return list
    .map((x) => {
      if (x.group) return `${x.name}: ${x.group.map((m) => formatAddress(m)).join(', ')};`;
      return x.name ? `${x.name} <${x.address}>` : x.address ?? '';
    })
    .join(', ');
}

/** Just the email addresses, comma-separated (no display names, no <>). */
export function addressesOnly(a?: Address | Address[]): string {
  if (!a) return '';
  const list = Array.isArray(a) ? a : [a];
  return list.flatMap((x) => (x.group ? x.group.map((m) => m.address) : [x.address ?? '']))
    .filter(Boolean).join(', ');
}

/** Value for copying: strips the <> around a single address or ID, e.g. Return-Path. */
export function copyValue(v: string): string {
  const t = v.trim();
  const m = t.match(/^<([^<>]*)>$/);
  return m ? m[1] : t;
}

function domainOf(addr?: string): string | null {
  if (!addr) return null;
  const m = addr.replace(/[<>]/g, '').trim().match(/@([^@\s]+)$/);
  return m ? m[1].toLowerCase() : null;
}

/** Strip subdomains roughly (a.b.example.com → example.com). Good enough for a hint. */
function baseDomain(d: string | null): string | null {
  if (!d) return null;
  const parts = d.split('.');
  return parts.slice(-2).join('.');
}

function firstMailbox(a?: Address | Address[]) {
  const list = a ? (Array.isArray(a) ? a : [a]) : [];
  for (const x of list) {
    if (x.address) return x;
    if (x.group?.length) return x.group[0];
  }
  return undefined;
}

export interface Warning {
  level: 'warn' | 'info';
  text: string;
}

export function analyse(email: Email): Warning[] {
  const out: Warning[] = [];
  const from = firstMailbox(email.from);
  const fromDomain = domainOf(from?.address);

  const replyTo = firstMailbox(email.replyTo);
  const rtDomain = domainOf(replyTo?.address);
  if (fromDomain && rtDomain && baseDomain(fromDomain) !== baseDomain(rtDomain)) {
    out.push({ level: 'warn', text: `Reply-To domain (${rtDomain}) differs from From domain (${fromDomain}). Replies go somewhere else.` });
  }

  const rpDomain = domainOf(email.returnPath);
  if (fromDomain && rpDomain && baseDomain(fromDomain) !== baseDomain(rpDomain)) {
    out.push({ level: 'info', text: `Return-Path domain (${rpDomain}) differs from From domain (${fromDomain}). Common for mailing services, but worth a look.` });
  }

  if (from?.name) {
    const inName = from.name.match(/[^\s<>"']+@[^\s<>"']+/);
    if (inName && inName[0].toLowerCase() !== from.address.toLowerCase()) {
      out.push({ level: 'warn', text: `Display name contains a different address (“${inName[0]}”) than the real sender (${from.address}).` });
    }
  }

  const auth = authResults(email.headers);
  for (const r of auth) {
    if (['fail', 'softfail', 'permerror'].includes(r.result)) {
      out.push({ level: 'warn', text: `${r.method.toUpperCase()} result is “${r.result}” according to the receiving server.` });
    }
  }
  return out;
}

export interface AuthResult {
  method: string;
  result: string;
  detail: string;
}

export function authResults(headers: Header[]): AuthResult[] {
  const out: AuthResult[] = [];
  for (const hd of headers) {
    if (hd.key !== 'authentication-results' && hd.key !== 'arc-authentication-results') continue;
    if (hd.key === 'arc-authentication-results' && out.length) continue;
    for (const part of hd.value.split(';').slice(1)) {
      const m = part.trim().match(/^(spf|dkim|dmarc|arc|bimi|compauth)\s*=\s*([a-z]+)\b(.*)$/is);
      if (m) out.push({ method: m[1].toLowerCase(), result: m[2].toLowerCase(), detail: m[3].trim() });
    }
    if (out.length) break; // topmost header = the most recent receiving server
  }
  return out;
}

export interface Hop {
  from: string;
  by: string;
  with: string;
  date: Date | null;
  raw: string;
}

export function receivedHops(headers: Header[]): Hop[] {
  return headers
    .filter((x) => x.key === 'received')
    .reverse() // oldest first
    .map((x) => {
      const v = x.value.replace(/\s+/g, ' ');
      const semi = v.lastIndexOf(';');
      const body = semi >= 0 ? v.slice(0, semi) : v;
      const date = semi >= 0 ? new Date(v.slice(semi + 1).trim()) : null;
      const grab = (k: string) => body.match(new RegExp(`\\b${k}\\s+(.+?)(?=\\s+(from|by|with|id|for|via)\\s|$)`, 'i'))?.[1] ?? '';
      return {
        from: grab('from'),
        by: grab('by'),
        with: grab('with'),
        date: date && !isNaN(date.getTime()) ? date : null,
        raw: x.value,
      };
    });
}

function fmtDelay(ms: number): string {
  const s = Math.round(ms / 1000);
  if (Math.abs(s) < 60) return `${s}s`;
  if (Math.abs(s) < 3600) return `${Math.round(s / 60)}m`;
  return `${(s / 3600).toFixed(1)}h`;
}

const BADGE: Record<string, string> = {
  pass: 'ok', fail: 'bad', softfail: 'bad', permerror: 'bad', temperror: 'mid',
  neutral: 'mid', none: 'mid', policy: 'mid',
};

export function renderHeaders(email: Email): HTMLElement {
  const root = h('div', { class: 'headers' });

  const auth = authResults(email.headers);
  root.append(
    h('h3', {}, 'Authentication'),
    auth.length
      ? h('div', { class: 'badges' }, auth.map((r) =>
          h('span', { class: `badge ${BADGE[r.result] ?? 'mid'}`, title: r.detail }, `${r.method.toUpperCase()}: ${r.result}`)))
      : h('p', { class: 'muted' }, 'No Authentication-Results header.'),
    h('p', { class: 'muted small' },
      'Results as reported by the receiving mail server in the Authentication-Results header. ' +
      'This app does not re-verify signatures (that would need DNS lookups).'),
  );

  const hops = receivedHops(email.headers);
  root.append(h('h3', {}, `Delivery path (${hops.length} hop${hops.length === 1 ? '' : 's'})`));
  if (hops.length) {
    const tbody = h('tbody');
    hops.forEach((hop, i) => {
      const prev = i > 0 ? hops[i - 1].date : null;
      const delay = hop.date && prev ? fmtDelay(hop.date.getTime() - prev.getTime()) : '';
      tbody.append(h('tr', { title: hop.raw },
        h('td', {}, String(i + 1)),
        h('td', { class: 'mono' }, hop.from || '—'),
        h('td', { class: 'mono' }, hop.by || '—'),
        h('td', {}, hop.with || ''),
        h('td', {}, hop.date ? hop.date.toISOString().replace('T', ' ').replace(/\.\d+Z$/, 'Z') : '—'),
        h('td', {}, delay),
      ));
    });
    root.append(h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, ['#', 'From', 'By', 'With', 'Time (UTC)', 'Delay'].map((t) => h('th', {}, t)))),
      tbody)));
  } else {
    root.append(h('p', { class: 'muted' }, 'No Received headers.'));
  }

  const filter = h('input', { type: 'search', placeholder: 'Filter headers…', class: 'filter', 'aria-label': 'Filter headers' });
  const tbody = h('tbody');
  const rows = email.headers.map((hd, i) => {
    const line = email.headerLines[i]?.line ?? `${hd.originalKey}: ${hd.value}`;
    const tr = h('tr', {},
      h('td', { class: 'mono key' }, hd.originalKey),
      h('td', { class: 'mono val' }, hd.value),
      h('td', { class: 'copy-cell' },
        copyButton(() => copyValue(hd.value), 'Copy value', `Copy the value of ${hd.originalKey}`),
        copyButton(() => line, 'Line', `Copy the full ${hd.originalKey} header as it appears in the file`)));
    tbody.append(tr);
    return { tr, text: `${hd.key}: ${hd.value}`.toLowerCase() };
  });
  filter.addEventListener('input', () => {
    const q = filter.value.toLowerCase();
    rows.forEach((r) => (r.tr.hidden = !!q && !r.text.includes(q)));
  });
  root.append(
    h('h3', {}, `All headers (${email.headers.length})`),
    filter,
    h('div', { class: 'table-wrap' }, h('table', { class: 'all-headers' }, tbody)),
  );
  return root;
}
