import PostalMime from 'postal-mime';
import type { Attachment, Email } from 'postal-mime';
import './style.css';
import { h, formatBytes, toUint8, bytesToBase64, copyButton } from './dom';
import { session } from './session';
import { addressesOnly, analyse, copyValue, formatAddress, renderHeaders } from './headers';
import { buildSrcdoc, linksFromText, prepareHtml, sandboxFrame, wrapPlainText, type LinkInfo } from './sandbox';
import { renderRaw } from './rawview';
import { displayName, downloadButton, kindOf, renderAttachment, sizeOf } from './attachments';

const MAX_SIZE = 100 * 1024 * 1024; // 100 MB: everything is held in memory

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const drop = $('#drop');
const fileInput = $<HTMLInputElement>('#file');
const viewer = $('#viewer');
const errorBox = $('#error');
const clearBtn = $<HTMLButtonElement>('#clear');
const panel = (name: string) => $(`[data-panel="${name}"]`);

// ---------- loading ----------

$('#pick').addEventListener('click', (e) => {
  e.stopPropagation();
  fileInput.click();
});
drop.addEventListener('click', () => fileInput.click());
drop.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    fileInput.click();
  }
});
fileInput.addEventListener('change', () => {
  const f = fileInput.files?.[0];
  if (f) void load(f);
});
['dragenter', 'dragover'].forEach((ev) =>
  window.addEventListener(ev, (e) => {
    e.preventDefault();
    drop.classList.add('over');
  }));
['dragleave', 'drop'].forEach((ev) =>
  window.addEventListener(ev, (e) => {
    e.preventDefault();
    if (ev === 'dragleave' && (e as DragEvent).relatedTarget) return;
    drop.classList.remove('over');
  }));
window.addEventListener('drop', (e) => {
  const f = e.dataTransfer?.files?.[0];
  if (f) void load(f);
});

function showError(msg: string) {
  errorBox.textContent = msg;
  errorBox.hidden = false;
}

async function load(file: File) {
  clearAll();
  if (file.size > MAX_SIZE) {
    showError(`This file is ${formatBytes(file.size)}. The limit is ${formatBytes(MAX_SIZE)} because everything is kept in memory.`);
    return;
  }
  try {
    await openEmail(file.name, new Uint8Array(await file.arrayBuffer()));
  } finally {
    fileInput.value = ''; // drop the browser's reference to the chosen file
  }
}

// ---------- nested emails (an email attached to an email) ----------

interface Level { name: string; bytes: Uint8Array; email: Email }
/** The outer email first, then any attached email the user opened. Memory only. */
let stack: Level[] = [];

async function openEmail(name: string, bytes: Uint8Array): Promise<void> {
  let email: Email;
  try {
    email = await PostalMime.parse(bytes, { attachmentEncoding: 'arraybuffer', rfc822Attachments: true });
  } catch (err) {
    showError(`Could not read “${name}” as an email: ${(err as Error).message}`);
    return;
  }
  stack.push({ name, bytes, email });
  showLevel(stack.length - 1);
}

function showLevel(i: number) {
  stack = stack.slice(0, i + 1);
  clearView();
  const top = stack[i];
  render(top.name, top.bytes.byteLength, top.bytes, top.email);
  window.scrollTo({ top: 0 });
}

function isEmailAttachment(a: Attachment): boolean {
  return kindOf(a) === 'eml';
}

// ---------- clearing ----------

/** Remove everything rendered for the email on screen (not the stack). */
function clearView() {
  session.clear();
  document.querySelectorAll('iframe').forEach((f) => {
    f.srcdoc = '';
    f.remove();
  });
  document.querySelectorAll('[data-panel]').forEach((p) => p.replaceChildren());
  $('#file-meta').replaceChildren();
  errorBox.hidden = true;
  selectTab('message');
}

/** Forget everything: the outer email and any opened attached emails. */
function clearAll() {
  clearView();
  stack = [];
  viewer.hidden = true;
  drop.hidden = false;
  clearBtn.hidden = true;
  errorBox.hidden = true;
  selectTab('message');
}

clearBtn.addEventListener('click', clearAll);
// Free memory when the tab is closed or navigated away.
window.addEventListener('pagehide', clearAll);

// ---------- tabs ----------

function selectTab(name: string) {
  document.querySelectorAll<HTMLButtonElement>('[role="tab"]').forEach((t) =>
    t.setAttribute('aria-selected', String(t.dataset.tab === name)));
  document.querySelectorAll<HTMLElement>('[data-panel]').forEach((p) => (p.hidden = p.dataset.panel !== name));
}
document.querySelectorAll<HTMLButtonElement>('[role="tab"]').forEach((t) =>
  t.addEventListener('click', () => selectTab(t.dataset.tab!)));

// ---------- rendering ----------

function render(name: string, size: number, bytes: Uint8Array, email: Email) {
  drop.hidden = true;
  viewer.hidden = false;
  clearBtn.hidden = false;
  const meta = $('#file-meta');
  stack.forEach((lvl, i) => {
    if (i > 0) meta.append(h('span', { class: 'crumb-sep' }, ' › 📎 '));
    if (i < stack.length - 1) {
      const back = h('button', { type: 'button', class: 'link', title: 'Go back to this email' }, lvl.name);
      back.addEventListener('click', () => showLevel(i));
      meta.append(back);
    } else {
      meta.append(h('strong', {}, name));
    }
  });
  meta.append(` · ${formatBytes(size)}`);
  if (stack.length > 1) meta.append(h('span', { class: 'muted small' }, ' — attached email'));

  const cidMap = new Map<string, string>();
  for (const a of email.attachments) {
    if (a.contentId && kindOf(a) === 'image') {
      const id = a.contentId.replace(/^<|>$/g, '');
      const url = `data:${a.mimeType};base64,${bytesToBase64(toUint8(a.content))}`;
      cidMap.set(id, url);
      cidMap.set(id.toLowerCase(), url);
    }
  }
  const prepared = email.html ? prepareHtml(email.html, cidMap) : null;
  const links: LinkInfo[] = prepared ? prepared.links : linksFromText(email.text || '');

  renderMessage(email, prepared);
  panel('headers').append(renderHeaders(email));
  renderRaw(panel('raw'), bytes);
  const visible = email.attachments.filter((a) => !a.related);
  renderAttachments(visible);
  renderLinks(links);
  $('#att-count').textContent = String(visible.length);
  $('#link-count').textContent = String(links.length);
}

function renderMessage(email: Email, prepared: ReturnType<typeof prepareHtml> | null) {
  const p = panel('message');
  // Each row: label, what is shown, what "Copy" puts on the clipboard (just the content).
  const row = (k: string, shown?: string, copy?: string) => (shown
    ? h('tr', {}, h('th', {}, k), h('td', {}, shown),
      h('td', { class: 'copy-cell' }, copyButton(() => copy ?? shown, 'Copy', `Copy ${k}`)))
    : null);
  const date = email.date
    ? (isNaN(new Date(email.date).getTime()) ? email.date : new Date(email.date).toLocaleString())
    : undefined;
  p.append(h('table', { class: 'summary' }, h('tbody', {},
    row('Subject', email.subject || '(no subject)', email.subject || ''),
    row('From', formatAddress(email.from), addressesOnly(email.from)),
    row('Reply-To', formatAddress(email.replyTo), addressesOnly(email.replyTo)),
    row('Return-Path', email.returnPath ? copyValue(email.returnPath) : undefined),
    row('To', formatAddress(email.to), addressesOnly(email.to)),
    row('Cc', formatAddress(email.cc), addressesOnly(email.cc)),
    row('Date', date, email.date),
    row('Message-ID', email.messageId ? copyValue(email.messageId) : undefined),
  )));

  for (const w of analyse(email)) {
    p.append(h('p', { class: `notice ${w.level}` }, w.level === 'warn' ? '⚠ ' : 'ℹ ', w.text));
  }

  // Attached emails (e.g. a reported phishing email): offer to open them.
  email.attachments.filter((a) => !a.related && isEmailAttachment(a)).forEach((a, i) => {
    const open = h('button', { type: 'button', class: 'btn small' }, 'Open attached email');
    open.addEventListener('click', () => void openEmail(displayName(a, i), toUint8(a.content)));
    p.append(h('p', { class: 'notice nested' }, `📨 This email has an attached email: “${displayName(a, i)}”. `, open));
  });

  // Attachment chips
  const atts = email.attachments.filter((a) => !a.related);
  if (atts.length) {
    p.append(h('div', { class: 'chips' }, atts.map((a, i) => {
      const chip = h('button', { type: 'button', class: 'chip' }, `📎 ${displayName(a, i)} · ${sizeOf(a)}`);
      chip.addEventListener('click', () => {
        selectTab('attachments');
        document.getElementById(`att-${i}`)?.querySelector<HTMLButtonElement>('.preview-btn')?.click();
        document.getElementById(`att-${i}`)?.scrollIntoView({ behavior: 'smooth' });
      });
      return chip;
    })));
  }

  const bodyHost = h('div', { class: 'body-host' });
  const bar = h('div', { class: 'body-bar' });
  p.append(bar, bodyHost);

  let mode: 'html' | 'text' = prepared ? 'html' : 'text';
  let allowRemote = false;

  const draw = () => {
    bodyHost.querySelectorAll('iframe').forEach((f) => (f.srcdoc = ''));
    bodyHost.replaceChildren();
    const html = mode === 'html' && prepared ? prepared.html : wrapPlainText(email.text || '(no text body)');
    bodyHost.append(sandboxFrame(buildSrcdoc(html, allowRemote && mode === 'html'), 'Email body'));
    drawBar();
  };

  const drawBar = () => {
    bar.replaceChildren();
    if (prepared && email.text) {
      const seg = h('div', { class: 'seg' });
      (['html', 'text'] as const).forEach((m) => {
        const b = h('button', { type: 'button', 'aria-pressed': String(mode === m) }, m === 'html' ? 'HTML' : 'Plain text');
        b.addEventListener('click', () => { mode = m; draw(); });
        seg.append(b);
      });
      bar.append(seg);
    }
    if (prepared && prepared.remoteCount > 0 && mode === 'html') {
      if (!allowRemote) {
        const b = h('button', { type: 'button', class: 'btn small' }, 'Load remote content');
        b.addEventListener('click', () => {
          if (confirm('Loading remote content tells the sender that you opened this email and reveals your IP address. Continue?')) {
            allowRemote = true;
            draw();
          }
        });
        bar.append(h('span', { class: 'remote-note' },
          `🛡 ${prepared.remoteCount} remote resource${prepared.remoteCount === 1 ? '' : 's'} blocked (tracking pixels, images, fonts). `), b);
      } else {
        bar.append(h('span', { class: 'remote-note warn' }, '⚠ Remote content is loaded.'));
      }
    }
    bar.append(h('span', { class: 'muted small' }, 'Links are disabled — hover to see where they point, or use the Links tab.'));
  };

  draw();
}

function renderAttachments(atts: Attachment[]) {
  const p = panel('attachments');
  if (!atts.length) {
    p.append(h('p', { class: 'muted' }, 'This email has no attachments.'));
    return;
  }
  atts.forEach((a, i) => {
    const area = h('div', { class: 'att-preview' });
    const kind = kindOf(a);
    const previewBtn = h('button', { type: 'button', class: 'btn small preview-btn' }, 'Preview');
    let open = false;
    previewBtn.addEventListener('click', async () => {
      if (open) return;
      open = true;
      previewBtn.disabled = true;
      area.append(h('p', { class: 'muted' }, 'Rendering…'));
      await renderAttachment(a, area);
    });
    p.append(h('div', { class: 'att', id: `att-${i}` },
      h('div', { class: 'att-head' },
        h('span', { class: `kind ${kind}` }, kind.toUpperCase()),
        h('span', { class: 'att-name' }, displayName(a, i)),
        h('span', { class: 'muted small' }, `${a.mimeType} · ${sizeOf(a)}`),
        h('span', { class: 'spacer' }),
        kind === 'eml' ? openNestedButton(a, i) : null,
        copyButton(() => bytesToBase64(toUint8(a.content)), 'Copy base64', 'Copy the file as base64'),
        kind !== 'other' ? previewBtn : null,
        downloadButton(a, i),
      ),
      area,
    ));
  });
}

function openNestedButton(a: Attachment, i: number): HTMLButtonElement {
  const b = h('button', { type: 'button', class: 'btn small primary' }, 'Open as email');
  b.addEventListener('click', () => void openEmail(displayName(a, i), toUint8(a.content)));
  return b;
}

function renderLinks(links: LinkInfo[]) {
  const p = panel('links');
  if (!links.length) {
    p.append(h('p', { class: 'muted' }, 'No links found.'));
    return;
  }
  const bad = links.filter((l) => l.mismatch).length;
  if (bad) {
    p.append(h('p', { class: 'notice warn' }, `⚠ ${bad} link${bad === 1 ? '' : 's'} show one address but go to another.`));
  }
  p.append(h('p', { class: 'muted small' }, 'Links are listed for inspection only. Copy a URL with care; do not open links from senders you don’t trust.'));
  p.append(h('div', { class: 'table-wrap' }, h('table', {},
    h('thead', {}, h('tr', {}, h('th', {}, 'Shown text'), h('th', {}, 'Real destination'), h('th', {}, ''))),
    h('tbody', {}, links.map((l) => h('tr', { class: l.mismatch ? 'mismatch' : '' },
      h('td', {}, l.text || (l.source === 'text' ? '(plain text)' : '')),
      h('td', { class: 'mono val' }, l.href),
      h('td', {}, l.mismatch ? '⚠ mismatch' : ''),
    ))),
  )));
}
