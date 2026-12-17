// Herm Notes – lettura dei materiali nel dispositivo: PDF (anche scansionati), Word, PowerPoint,
// OpenDocument, ePub, Excel/CSV, immagini (OCR), pagine web, testi e trascrizioni di Loadscribe.
import { unzip } from './zip.js';
import * as LS from './lscompat.js';

const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs';
const PDFJS_WORKER = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs';
const XLSX_URL = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
const TESSERACT_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';

export class MediaFileError extends Error {}

const scripts = {};
export function loadScript(url, globalName) {
  if (window[globalName]) return Promise.resolve(window[globalName]);
  scripts[url] ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = url; s.crossOrigin = 'anonymous';
    s.onload = () => resolve(window[globalName]);
    s.onerror = () => { delete scripts[url]; reject(new Error('Serve internet la prima volta per scaricare un componente dell\'app.')); };
    document.head.appendChild(s);
  });
  return scripts[url];
}

let pdfjsPromise = null;
export function pdfjs() {
  pdfjsPromise ??= import(PDFJS).then((m) => { m.GlobalWorkerOptions.workerSrc = PDFJS_WORKER; return m; })
    .catch((e) => { pdfjsPromise = null; throw new Error('Lettore PDF non disponibile: serve internet la prima volta. ' + e.message); });
  return pdfjsPromise;
}

const ext = (name) => (String(name).match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();
const AUDIO_VIDEO = /^(mp3|wav|m4a|ogg|oga|opus|flac|aac|wma|mp4|mkv|mov|webm|avi|m4v|wmv|mpeg|mpg|3gp)$/;
const IMAGE = /^(png|jpe?g|gif|bmp|webp|tiff?|heic|heif|avif)$/;
const hashText = (t) => { let h = 2166136261; for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36) + ':' + t.length; };
export { hashText };

/* ------------------------------------------------------------------ OCR */
let ocrWorker = null;
export async function ocr(image, progress = () => {}) {
  const T = await loadScript(TESSERACT_URL, 'Tesseract');
  ocrWorker ??= await T.createWorker(['ita', 'eng'], 1, {
    logger: (m) => { if (m.status === 'recognizing text') progress(m.progress); },
  });
  const { data } = await ocrWorker.recognize(image);
  return (data.text || '').trim();
}

/** OCR; se legge poco (scritto a mano, formule, schemi) chiede al modello AI con la vista. */
async function ocrOrVision(canvasOrBlob, ctx) {
  let text = '';
  try { text = await ocr(canvasOrBlob, ctx.ocrProgress); } catch (e) { ctx.log?.('OCR non riuscito: ' + e.message); }
  if (text.length >= 40 || !ctx.vision) return text;
  try {
    const url = await toDataUrl(canvasOrBlob);
    const v = await ctx.vision(url);
    return (v || text).trim();
  } catch (e) { ctx.log?.('Lettura con la vista AI non riuscita: ' + e.message); return text; }
}
async function toDataUrl(src) {
  // sempre al massimo 1600 px per lato: immagini leggere, invio veloce e dentro i limiti di Groq
  const bmp = src instanceof HTMLCanvasElement ? src : await createImageBitmap(src);
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  let canvas = src;
  if (!(src instanceof HTMLCanvasElement) || k < 1) {
    canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * k); canvas.height = Math.round(bmp.height * k);
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
  }
  return canvas.toDataURL('image/jpeg', 0.85);
}

/* ------------------------------------------------------------------ PDF */
/** Testo di una pagina con la posizione di ogni pezzo (serve a evidenziare il PDF originale). */
export async function pdfPageText(page) {
  const content = await page.getTextContent();
  let text = '';
  const items = [];
  for (const it of content.items) {
    if (typeof it.str !== 'string') continue;
    const s = text.length;
    text += it.str;
    if (it.str) items.push({ s, e: text.length, tr: it.transform, w: it.width, h: it.height });
    if (it.hasEOL) text += '\n';
  }
  return { text, items };
}

async function extractPdf(data, ctx) {
  const lib = await pdfjs();
  const pdf = await lib.getDocument({ data: data.slice(0) }).promise;
  const parts = [], pageStarts = [], ocrPages = [];
  let offset = 0;
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    let { text } = await pdfPageText(page);
    if (text.replace(/\s/g, '').length < 30) { // pagina scansionata: serve l'OCR
      ctx.progress((n - 1) / pdf.numPages, `OCR pagina ${n} di ${pdf.numPages}`);
      const vp = page.getViewport({ scale: 2.2 });
      const canvas = document.createElement('canvas');
      canvas.width = vp.width; canvas.height = vp.height;
      await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
      text = await ocrOrVision(canvas, ctx);
      ocrPages.push(n);
    } else ctx.progress(n / pdf.numPages, `Lettura pagina ${n} di ${pdf.numPages}`);
    const marker = `[Pagina ${n}]\n`;
    pageStarts.push(offset + marker.length);
    parts.push(marker + text);
    offset += marker.length + text.length + 2;
    page.cleanup();
  }
  const text = parts.join('\n\n');
  return { text, type: 'pdf', meta: { pages: pdf.numPages, ocrPages, pageStarts, textHash: hashText(text) } };
}

/* ------------------------------------------------------------------ Word, PowerPoint, OpenDocument, ePub */
const parseXml = (s) => new DOMParser().parseFromString(s, 'application/xml');
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const mdTable = (rows) => {
  if (!rows.length) return '';
  const n = Math.max(...rows.map((r) => r.length));
  const fix = (r) => [...r, ...Array(n - r.length).fill('')].map((c) => c.replace(/\|/g, '/').replace(/\s+/g, ' ').trim());
  return [`| ${fix(rows[0]).join(' | ')} |`, `|${' --- |'.repeat(n)}`, ...rows.slice(1).map((r) => `| ${fix(r).join(' | ')} |`)].join('\n');
};

function docxParagraph(p) {
  let t = '';
  for (const n of p.getElementsByTagNameNS(W, '*')) {
    if (n.localName === 't') t += n.textContent;
    else if (n.localName === 'tab') t += '\t';
    else if (n.localName === 'br' || n.localName === 'cr') t += '\n';
  }
  return t;
}

async function extractDocx(data) {
  const z = await unzip(data);
  const doc = parseXml(await z.text('word/document.xml'));
  const body = doc.getElementsByTagNameNS(W, 'body')[0];
  const out = [], tables = [];
  for (const el of body.children) {
    if (el.localName === 'p') {
      const t = docxParagraph(el).trim();
      if (!t) continue;
      const style = el.getElementsByTagNameNS(W, 'pStyle')[0]?.getAttributeNS(W, 'val') || '';
      const lvl = style.match(/^(?:heading|titolo|title)\s*(\d)?/i);
      if (lvl) out.push('#'.repeat(Math.min(6, (+lvl[1] || 0) + 1)) + ' ' + t);
      else if (el.getElementsByTagNameNS(W, 'numPr').length || /list|elenco/i.test(style)) out.push('- ' + t);
      else out.push(t);
    } else if (el.localName === 'tbl') {
      const rows = [...el.getElementsByTagNameNS(W, 'tr')].map((tr) =>
        [...tr.getElementsByTagNameNS(W, 'tc')].map((tc) => [...tc.getElementsByTagNameNS(W, 'p')].map(docxParagraph).join(' ')));
      out.push(mdTable(rows));
      if (rows.length > 1) tables.push({ name: `Tabella ${tables.length + 1}`, columns: rows[0], rows: rows.slice(1) });
    }
  }
  const text = out.join('\n\n');
  return { text, type: 'docx', meta: { tables, textHash: hashText(text) } };
}

async function extractPptx(data) {
  const z = await unzip(data);
  const num = (n) => +n.match(/(\d+)\.xml$/)[1];
  const slides = z.names.filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => num(a) - num(b));
  const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
  const paras = (x) => [...x.getElementsByTagNameNS(A, 'p')].map((p) =>
    [...p.getElementsByTagNameNS(A, 't')].map((t) => t.textContent).join('')).filter((t) => t.trim());
  const out = [];
  for (const s of slides) {
    const n = num(s);
    const lines = paras(parseXml(await z.text(s)));
    const notesXml = await z.text(`ppt/notesSlides/notesSlide${n}.xml`);
    const notes = notesXml ? paras(parseXml(notesXml)).filter((t) => !/^\d+$/.test(t)) : [];
    out.push(`## Slide ${n}\n\n` + lines.join('\n') + (notes.length ? `\n\nNote del relatore: ${notes.join(' ')}` : ''));
  }
  return { text: out.join('\n\n'), type: 'pptx', meta: { slides: slides.length } };
}

async function extractOdf(data, type) {
  const z = await unzip(data);
  const x = parseXml(await z.text('content.xml'));
  const out = [];
  const walk = (node) => {
    for (const el of node.children) {
      if (el.localName === 'h') out.push('#'.repeat(Math.min(6, +(el.getAttribute('text:outline-level') || 1) + 1)) + ' ' + el.textContent.trim());
      else if (el.localName === 'p') { const t = el.textContent.trim(); if (t) out.push(el.parentElement?.localName === 'list-item' ? '- ' + t : t); }
      else if (el.localName === 'page') { out.push(`## Pagina ${out.filter((l) => l.startsWith('## Pagina')).length + 1}`); walk(el); }
      else walk(el);
    }
  };
  walk(x.documentElement);
  return { text: out.join('\n\n'), type };
}

async function extractEpub(data) {
  const z = await unzip(data);
  const container = parseXml(await z.text('META-INF/container.xml'));
  const opfPath = container.querySelector('rootfile')?.getAttribute('full-path');
  const opf = parseXml(await z.text(opfPath));
  const base = opfPath.includes('/') ? opfPath.replace(/[^/]+$/, '') : '';
  const manifest = Object.fromEntries([...opf.getElementsByTagName('item')].map((i) => [i.getAttribute('id'), i.getAttribute('href')]));
  const out = [];
  for (const ref of opf.getElementsByTagName('itemref')) {
    const href = manifest[ref.getAttribute('idref')];
    const html = href && await z.text(decodeURIComponent(base + href));
    if (html) out.push(htmlToText(html));
  }
  const title = opf.getElementsByTagName('dc:title')[0]?.textContent;
  return { text: out.filter(Boolean).join('\n\n'), type: 'epub', meta: { title } };
}

/* ------------------------------------------------------------------ Fogli di calcolo */
function parseCsv(text) {
  const first = text.split('\n')[0];
  const delim = [';', ',', '\t', '|'].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true;
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}
const toNum = (v) => typeof v === 'number' ? v : (typeof v === 'string' && /^-?[\d.]+(,\d+)?$|^-?\d+(\.\d+)?$/.test(v.trim()) ? +v.trim().replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.') : v);

function sheetsToResult(sheets, type) {
  const out = [], tables = [];
  for (const { name, rows } of sheets) {
    const clean = rows.filter((r) => r.some((c) => c !== '' && c != null));
    if (clean.length < 1) continue;
    const head = clean[0].map((c, i) => String(c ?? '').trim() || `Colonna ${i + 1}`);
    const body = clean.slice(1, 5001).map((r) => head.map((_, i) => toNum(r[i] ?? '')));
    tables.push({ name, columns: head, rows: body });
    out.push(`## Foglio: ${name}\nRighe: ${clean.length - 1} · Colonne: ${head.join(', ')}`);
    out.push(mdTable([head, ...body.map((r) => r.map((c) => String(c ?? '')))]));
  }
  return { text: out.join('\n\n'), type, meta: { tables } };
}

async function extractSheet(data, name) {
  if (/^(csv|tsv)$/.test(ext(name))) {
    return sheetsToResult([{ name: name.replace(/\.[^.]+$/, ''), rows: parseCsv(new TextDecoder().decode(data)) }], 'sheet');
  }
  const XLSX = await loadScript(XLSX_URL, 'XLSX');
  const wb = XLSX.read(data, { type: 'array' });
  return sheetsToResult(wb.SheetNames.map((n) => ({ name: n, rows: XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: '' }) })), 'sheet');
}

/* ------------------------------------------------------------------ Pagine web */
export function htmlToText(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script,style,noscript,nav,header,footer,aside,form,iframe,svg,button,[role=navigation],[aria-hidden=true],.advertisement,.cookie,.share').forEach((n) => n.remove());
  const root = doc.querySelector('article') || doc.querySelector('main,[role=main]') || doc.body;
  if (!root) return '';
  const out = [];
  const BLOCK = /^(P|DIV|SECTION|LI|H[1-6]|BLOCKQUOTE|PRE|TABLE|FIGCAPTION|DD|DT)$/;
  const walk = (el) => {
    for (const n of el.children) {
      const tag = n.tagName;
      if (/^H[1-6]$/.test(tag)) { const t = n.textContent.trim(); if (t) out.push('#'.repeat(+tag[1]) + ' ' + t); }
      else if (tag === 'LI') { const t = n.textContent.replace(/\s+/g, ' ').trim(); if (t) out.push('- ' + t); }
      else if (tag === 'TABLE') out.push(mdTable([...n.querySelectorAll('tr')].map((tr) => [...tr.children].map((c) => c.textContent))));
      else if (tag === 'P' || tag === 'BLOCKQUOTE' || tag === 'PRE' || tag === 'FIGCAPTION' || ![...n.children].some((c) => BLOCK.test(c.tagName))) {
        const t = n.textContent.replace(/\s+/g, ' ').trim();
        if (t.length > 1) out.push(tag === 'BLOCKQUOTE' ? '> ' + t : t);
      } else walk(n);
    }
  };
  walk(root);
  return out.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
}

/* ------------------------------------------------------------------ ingresso principale */
/**
 * Estrae il testo da un file. ctx: { progress(f, msg), vision(dataUrl), log(msg) }
 * Restituisce { text, type, meta, title? }
 */
export async function extractFile(file, ctx) {
  const name = file.name || 'file';
  const e = ext(name);
  const title = name.replace(/\.[^.]+$/, '');
  if (AUDIO_VIDEO.test(e) || /^(audio|video)\//.test(file.type)) throw new MediaFileError(name);
  const data = new Uint8Array(await file.arrayBuffer());
  ctx.progress(0.02, `Lettura di ${name}`);
  if (e === 'pdf') return extractPdf(data, ctx);
  if (e === 'docx' || e === 'docm' || e === 'dotx') return extractDocx(data);
  if (e === 'pptx' || e === 'ppsx') return extractPptx(data);
  if (e === 'odt') return extractOdf(data, 'odt');
  if (e === 'odp') return extractOdf(data, 'odp');
  if (e === 'epub') return extractEpub(data);
  if (/^(xlsx|xlsm|xls|ods|csv|tsv)$/.test(e)) return extractSheet(data, name);
  if (IMAGE.test(e) || file.type.startsWith('image/')) {
    const text = await ocrOrVision(file, ctx);
    return { text, type: 'image', meta: {} };
  }
  if (e === 'zip') {
    const z = await unzip(data);
    for (const x of ['json', 'srt', 'vtt', 'md', 'txt', 'docx', 'pdf', 'pptx', 'odt']) {
      const inner = z.names.find((n) => n.toLowerCase().endsWith('.' + x) && !n.startsWith('__MACOSX'));
      if (inner) return extractFile(new File([await z.read(inner)], inner.split('/').pop()), ctx);
    }
    throw new Error('Lo ZIP non contiene file leggibili');
  }
  if (e === 'doc' || e === 'ppt' || e === 'rtf' || e === 'pages') {
    throw new Error(`I file .${e} non si leggono nel browser: aprili e salvali come .docx/.pptx (o PDF), poi caricali.`);
  }
  const raw = new TextDecoder().decode(data).replace(/^\uFEFF/, '');
  if (e === 'json') {
    try {
      const o = JSON.parse(raw);
      if (LS.isLoadscribeJson(o)) return LS.fromLoadscribe(o);
      return { text: JSON.stringify(o, null, 1), type: 'text' };
    } catch { return { text: raw, type: 'text' }; }
  }
  if (e === 'srt' || e === 'vtt') return LS.fromSubtitles(raw, title) || { text: raw, type: 'text' };
  if (e === 'html' || e === 'htm') return { text: htmlToText(raw), type: 'web' };
  return LS.fromTimestampedText(raw, title) || { text: raw, type: 'text' };
}

/** Link: pagine web e file online (scaricati dal ponte, così non ci sono blocchi del browser). */
export async function extractUrl(url, ctx) {
  const u = new URL(url);
  if (/(^|\.)(youtube\.com|youtu\.be|vimeo\.com|tiktok\.com|instagram\.com|soundcloud\.com|spotify\.com|raiplay\.it)$/.test(u.hostname)) {
    throw new MediaFileError(url);
  }
  ctx.progress(0.1, 'Scarico la pagina');
  const r = await ctx.fetchViaBridge(url);
  const ctype = (r.contentType || '').split(';')[0];
  if (/^(audio|video)\//.test(ctype)) throw new MediaFileError(url);
  if (r.text != null && /html/.test(ctype)) {
    const title = (r.text.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || u.hostname).replace(/\s+/g, ' ').trim();
    const box = document.createElement('textarea'); box.innerHTML = title;
    return { text: htmlToText(r.text), type: 'web', title: box.value, meta: { url: r.url || url } };
  }
  if (r.text != null) return { text: r.text, type: 'text', title: u.pathname.split('/').pop() || u.hostname };
  const bin = atob(r.base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  let name = decodeURIComponent(u.pathname.split('/').pop() || 'file');
  if (!/\.\w+$/.test(name)) name += { 'application/pdf': '.pdf' }[ctype] || '';
  const file = new File([bytes], name, { type: ctype });
  const res = await extractFile(file, ctx);
  return { ...res, title: res.title || name.replace(/\.[^.]+$/, ''), file, meta: { ...res.meta, url } };
}
