import type { Attachment } from 'postal-mime';
import { h, formatBytes, toUint8 } from './dom';
import { buildSrcdoc, prepareHtml, sandboxFrame } from './sandbox';
import { session } from './session';

export type Kind = 'pdf' | 'docx' | 'image' | 'html' | 'text' | 'eml' | 'other';

// Raster formats a browser shows in <img>. SVG is also safe in <img> (scripts don't run there).
const IMAGE_TYPES = new Set([
  'image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp', 'image/bmp',
  'image/avif', 'image/svg+xml', 'image/x-icon', 'image/vnd.microsoft.icon',
]);
const EXT_IMAGE: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  bmp: 'image/bmp', avif: 'image/avif', svg: 'image/svg+xml', ico: 'image/x-icon',
};

export function extOf(name: string | null): string {
  const m = (name || '').toLowerCase().match(/\.([a-z0-9]+)$/);
  return m ? m[1] : '';
}

export function kindOf(a: Attachment): Kind {
  const t = a.mimeType.toLowerCase();
  const ext = extOf(a.filename);
  if (t === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (t === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' || ext === 'docx') return 'docx';
  if (IMAGE_TYPES.has(t) || EXT_IMAGE[ext]) return 'image';
  if (t === 'text/html' || ext === 'html' || ext === 'htm') return 'html';
  if (t === 'message/rfc822' || ext === 'eml') return 'eml';
  if (t.startsWith('text/') || ['txt', 'csv', 'log', 'json', 'xml', 'ics', 'md'].includes(ext)) return 'text';
  return 'other';
}

export function displayName(a: Attachment, i: number): string {
  return a.filename || `attachment-${i + 1}${a.mimeType ? ` (${a.mimeType})` : ''}`;
}

function imageMime(a: Attachment): string {
  const t = a.mimeType.toLowerCase();
  return IMAGE_TYPES.has(t) ? t : EXT_IMAGE[extOf(a.filename)] || 'application/octet-stream';
}

function blobUrl(bytes: Uint8Array, type: string): string {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  session.objectUrls.add(url);
  return url;
}

async function renderPdf(bytes: Uint8Array, target: HTMLElement): Promise<void> {
  const pdfjs = await import('pdfjs-dist');
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

  // pdf.js gets a copy of the bytes (it transfers the buffer to its worker).
  const task = pdfjs.getDocument({
    data: bytes.slice(),
    enableXfa: false,
    disableAutoFetch: true,
    disableStream: true,
    useSystemFonts: true,
  });
  session.cleanups.add(() => void task.destroy());
  const pdf = await task.promise;

  const MAX_PAGES = 50;
  const info = h('p', { class: 'muted small' },
    `${pdf.numPages} page${pdf.numPages === 1 ? '' : 's'}` +
    (pdf.numPages > MAX_PAGES ? ` — showing the first ${MAX_PAGES}` : '') +
    '. Rendered as images: links and scripts in the PDF are not active.');
  target.append(info);

  const width = Math.min(target.clientWidth || 900, 1000);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  for (let p = 1; p <= Math.min(pdf.numPages, MAX_PAGES); p++) {
    const page = await pdf.getPage(p);
    const base = page.getViewport({ scale: 1 });
    const scale = width / base.width;
    const vp = page.getViewport({ scale: scale * dpr });
    const canvas = h('canvas', { class: 'pdf-page', 'aria-label': `Page ${p}` });
    canvas.width = Math.floor(vp.width);
    canvas.height = Math.floor(vp.height);
    canvas.style.width = `${Math.floor(vp.width / dpr)}px`;
    target.append(canvas);
    await page.render({ canvas, viewport: vp }).promise;
  }
}

async function renderDocx(bytes: Uint8Array, target: HTMLElement): Promise<void> {
  const { renderAsync } = await import('docx-preview');
  // Render off-screen, then move the result through the same sanitiser and into a
  // sandboxed iframe, like an email body. Images are embedded as data: URLs.
  const body = document.createElement('div');
  const styles = document.createElement('div');
  await renderAsync(new Blob([bytes as BlobPart]), body, styles, {
    inWrapper: true,
    useBase64URL: true,
    renderAltChunks: false, // altChunks can embed raw HTML
    renderComments: false,
    breakPages: true,
    ignoreLastRenderedPageBreak: true,
  });
  const styleHtml = Array.from(styles.querySelectorAll('style')).map((s) => s.outerHTML).join('');
  const prepared = prepareHtml(`<html><head>${styleHtml}</head><body>${body.innerHTML}</body></html>`);
  target.append(
    h('p', { class: 'muted small' }, 'Converted in your browser. Layout may differ slightly from Microsoft Word. Links are disabled.'),
    sandboxFrame(buildSrcdoc(prepared.html, false), 'Word document preview', '80vh'),
  );
}

function renderText(bytes: Uint8Array, target: HTMLElement): void {
  const text = new TextDecoder('utf-8').decode(bytes);
  target.append(h('pre', { class: 'raw' }, text));
}

export async function renderAttachment(a: Attachment, target: HTMLElement): Promise<void> {
  const bytes = toUint8(a.content);
  const kind = kindOf(a);
  target.replaceChildren();
  try {
    switch (kind) {
      case 'pdf':
        await renderPdf(bytes, target);
        break;
      case 'docx':
        await renderDocx(bytes, target);
        break;
      case 'image': {
        const img = h('img', { class: 'att-image', alt: a.filename || 'image attachment' });
        img.src = blobUrl(bytes, imageMime(a));
        target.append(img);
        break;
      }
      case 'html': {
        const p = prepareHtml(new TextDecoder('utf-8').decode(bytes));
        target.append(sandboxFrame(buildSrcdoc(p.html, false), 'HTML attachment preview'));
        break;
      }
      case 'text':
      case 'eml':
        renderText(bytes, target);
        break;
      default:
        target.append(h('p', { class: 'muted' }, `No preview for this file type (${a.mimeType || 'unknown'}).`));
    }
  } catch (err) {
    target.append(h('p', { class: 'error' }, `Could not render this file: ${(err as Error).message}`));
  }
}

/** Download button. Attachments can be dangerous, so we warn before saving. */
export function downloadButton(a: Attachment, i: number): HTMLButtonElement {
  const btn = h('button', { type: 'button', class: 'btn small' }, 'Save…');
  btn.addEventListener('click', () => {
    const ok = confirm(
      `Save “${displayName(a, i)}” to your computer?\n\n` +
      'Attachments from unknown senders can contain malware. Only open it if you trust it.',
    );
    if (!ok) return;
    const url = blobUrl(toUint8(a.content), 'application/octet-stream');
    const link = h('a', { href: url, download: a.filename || `attachment-${i + 1}` });
    link.click();
    // Free the copy shortly after the download starts.
    setTimeout(() => {
      URL.revokeObjectURL(url);
      session.objectUrls.delete(url);
    }, 10_000);
  });
  return btn;
}

export function sizeOf(a: Attachment): string {
  return formatBytes(toUint8(a.content).byteLength);
}
