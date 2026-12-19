import { h, copyButton, formatBytes } from './dom';
import { decodedText, isTextual, parseRawMessage, type RawHeader, type RawPart } from './rawparts';

const PREVIEW_CHARS = 20_000; // shown on screen; copy always takes the full text

function preview(text: string): HTMLElement {
  const shown = text.length > PREVIEW_CHARS ? text.slice(0, PREVIEW_CHARS) : text;
  return h('div', {},
    h('pre', { class: 'raw part-body' }, shown || '(empty)'),
    text.length > PREVIEW_CHARS
      ? h('p', { class: 'muted small' }, `Showing the first ${PREVIEW_CHARS.toLocaleString()} of ${text.length.toLocaleString()} characters. Copy takes everything.`)
      : null,
  );
}

/** One table of headers, each with Copy (value) and Copy line (as in the file). */
export function headerTable(headers: RawHeader[]): HTMLElement {
  return h('div', { class: 'table-wrap' }, h('table', { class: 'all-headers' }, h('tbody', {},
    headers.map((hd) => h('tr', {},
      h('td', { class: 'mono key' }, hd.key),
      h('td', { class: 'mono val' }, hd.value),
      h('td', { class: 'copy-cell' },
        copyButton(() => hd.value, 'Copy', `Copy the value of ${hd.key}`),
        copyButton(() => hd.line, 'Line', `Copy the full ${hd.key} header as it appears in the file`)),
    )),
  )));
}

function partTitle(p: RawPart): string {
  const bits = [p.contentType];
  if (!p.children.length) bits.push(p.encoding);
  if (p.charset) bits.push(p.charset);
  return bits.join(' · ');
}

function renderPart(p: RawPart): HTMLElement {
  const isLeaf = !p.children.length;
  const actions = h('div', { class: 'part-actions' },
    copyButton(() => p.headerText, 'Copy headers'),
    isLeaf ? copyButton(() => p.body, `Copy body (${p.encoding})`, 'Copy the body exactly as encoded in the file') : null,
    isLeaf && isTextual(p) && ['base64', 'quoted-printable'].includes(p.encoding)
      ? copyButton(() => decodedText(p) ?? '', 'Copy decoded text')
      : null,
    copyButton(() => p.source, 'Copy whole part'),
  );

  const details = h('details', { class: 'part', open: isLeaf ? undefined : true },
    h('summary', {},
      h('span', { class: 'part-num' }, `Part ${p.path}`),
      h('span', { class: 'mono' }, partTitle(p)),
      p.filename ? h('span', { class: 'att-name' }, p.filename) : null,
      isLeaf ? h('span', { class: 'muted small' }, formatBytes(p.body.length)) : null,
    ),
    actions,
  );

  // Build the (possibly large) contents only when opened.
  let built = false;
  const build = () => {
    if (built) return;
    built = true;
    details.append(h('h4', {}, 'Part headers'), headerTable(p.headers));
    if (isLeaf) {
      details.append(h('h4', {}, `Body (${p.encoding})`), preview(p.body));
    } else {
      details.append(h('div', { class: 'part-children' }, p.children.map(renderPart)));
    }
  };
  if (details.open) build();
  details.addEventListener('toggle', () => details.open && build());
  return details;
}

export function renderRaw(target: HTMLElement, bytes: Uint8Array): void {
  const text = new TextDecoder('utf-8').decode(bytes);
  const root = parseRawMessage(text);

  const host = h('div');
  const seg = h('div', { class: 'seg' });
  const bar = h('div', { class: 'raw-bar' }, seg, h('span', { class: 'spacer' }), copyButton(() => text, 'Copy all'));
  target.append(bar, host);

  const views: Record<string, () => HTMLElement> = {
    'Full source': () => h('pre', { class: 'raw' }, text),
    'Headers & parts': () => {
      const wrap = h('div', { class: 'headers' },
        h('h3', {}, `Message headers (${root.headers.length})`,
          h('span', { class: 'spacer' }), copyButton(() => root.headerText, 'Copy all headers')),
        headerTable(root.headers),
      );
      if (root.children.length) {
        wrap.append(h('h3', {}, 'MIME parts'), h('div', { class: 'part-children top' }, root.children.map(renderPart)));
      } else {
        wrap.append(h('h3', {}, `Body (${root.encoding})`), h('div', { class: 'part-actions' },
          copyButton(() => root.body, `Copy body (${root.encoding})`),
          ['base64', 'quoted-printable'].includes(root.encoding) ? copyButton(() => decodedText(root) ?? '', 'Copy decoded text') : null,
        ), preview(root.body));
      }
      return wrap;
    },
  };

  const cache = new Map<string, HTMLElement>();
  const show = (name: string) => {
    if (!cache.has(name)) cache.set(name, views[name]());
    host.replaceChildren(cache.get(name)!);
    seg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.textContent === name)));
  };
  for (const name of Object.keys(views)) {
    const b = h('button', { type: 'button' }, name);
    b.addEventListener('click', () => show(name));
    seg.append(b);
  }
  show('Full source');
}
