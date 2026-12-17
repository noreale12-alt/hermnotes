// Herm Notes – il PDF originale: visualizzatore con le evidenziazioni e PDF evidenziato da scaricare.
import { pdfjs, pdfPageText, loadScript, hashText } from './extract.js';
import { resolveSpans, splitOnParagraphs } from './ai.js';

const PDFLIB = 'https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js';
export const HL_COLORS = { key: [0.965, 0.89, 0.63], def: [0.81, 0.9, 0.84], term: [0.85, 0.83, 0.93], link: [0.49, 0.59, 0.71] };

/** L'evidenziazione sul PDF è possibile solo se il testo estratto non è stato modificato. */
export const canMapPdf = (doc) => !!(doc?.meta?.pageStarts && doc.meta.textHash === hashText(doc.text));

/** Rettangoli (in coordinate PDF) delle frasi evidenziate, pagina per pagina. */
async function rectsByPage(pdf, doc, spans) {
  const sp = resolveSpans(splitOnParagraphs(doc.text, spans));
  const starts = doc.meta.pageStarts, ocr = new Set(doc.meta.ocrPages || []);
  const out = new Map();
  for (let n = 1; n <= pdf.numPages; n++) {
    if (ocr.has(n)) continue;
    const base = starts[n - 1];
    const page = await pdf.getPage(n);
    const { text, items } = await pdfPageText(page);
    const end = base + text.length;
    const mine = sp.filter(([s, e]) => e > base && s < end);
    if (!mine.length) continue;
    const rects = [];
    for (const [s, e, k] of mine) {
      const ls = s - base, le = e - base;
      for (const it of items) {
        if (it.e <= ls || it.s >= le) continue;
        const len = it.e - it.s || 1;
        const [a, b, c, d, tx, ty] = it.tr;
        if (Math.abs(b) > 0.01 || Math.abs(c) > 0.01) continue; // testo ruotato: salto
        const h = it.h || Math.abs(d) || 10;
        const x0 = tx + it.w * (Math.max(ls, it.s) - it.s) / len;
        const x1 = tx + it.w * (Math.min(le, it.e) - it.s) / len;
        if (x1 - x0 < 0.5) continue;
        rects.push({ x0, x1, y0: ty - h * 0.22, y1: ty + h * 0.9, k });
      }
    }
    out.set(n, rects);
    page.cleanup();
  }
  return out;
}

/** PDF originale con le evidenziazioni disegnate sopra (impaginazione intatta). */
export async function highlightedPdf(blob, doc, spans, progress = () => {}) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const lib = await pdfjs();
  const pdf = await lib.getDocument({ data: bytes.slice(0) }).promise;
  progress('Calcolo le posizioni nel PDF…');
  const rects = await rectsByPage(pdf, doc, spans);
  const PDFLib = await loadScript(PDFLIB, 'PDFLib');
  const out = await PDFLib.PDFDocument.load(bytes, { ignoreEncryption: true });
  const pages = out.getPages();
  for (const [n, list] of rects) {
    const page = pages[n - 1];
    for (const r of list) {
      const [cr, cg, cb] = HL_COLORS[r.k];
      if (r.k === 'link') {
        page.drawLine({ start: { x: r.x0, y: r.y0 + 0.6 }, end: { x: r.x1, y: r.y0 + 0.6 }, thickness: 1.2, color: PDFLib.rgb(cr, cg, cb) });
      } else {
        page.drawRectangle({ x: r.x0, y: r.y0, width: r.x1 - r.x0, height: r.y1 - r.y0, color: PDFLib.rgb(cr, cg, cb),
          opacity: r.k === 'term' ? 0.7 : 0.85, blendMode: PDFLib.BlendMode.Multiply });
      }
    }
  }
  progress('Salvo il PDF…');
  return out.save();
}

/** Visualizzatore: pagine disegnate solo quando compaiono sullo schermo, con le evidenziazioni sopra. */
export async function pdfViewer(container, blob, doc, spans) {
  container.innerHTML = '<div class="pdf-loading">Apro il PDF…</div>';
  const lib = await pdfjs();
  const pdf = await lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
  const rects = spans?.length && canMapPdf(doc) ? await rectsByPage(pdf, doc, spans) : new Map();
  container.innerHTML = '';
  const width = () => Math.min(container.clientWidth - 8, 1100);
  const obs = new IntersectionObserver((entries) => {
    for (const en of entries) if (en.isIntersecting && !en.target.dataset.done) { en.target.dataset.done = 1; draw(en.target); }
  }, { root: null, rootMargin: '600px 0px' });
  async function draw(div) {
    const n = +div.dataset.page;
    const page = await pdf.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: width() / base.width });
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const canvas = document.createElement('canvas');
    canvas.width = vp.width * dpr; canvas.height = vp.height * dpr;
    canvas.style.width = vp.width + 'px'; canvas.style.height = vp.height + 'px';
    const ctx = canvas.getContext('2d');
    await page.render({ canvas, canvasContext: ctx, viewport: page.getViewport({ scale: vp.scale * dpr }) }).promise;
    div.style.height = ''; div.appendChild(canvas);
    for (const r of rects.get(n) || []) {
      const [ta, tb, tc, td, te, tf] = vp.transform; // coordinate PDF → schermo (valido con tutte le versioni di pdf.js)
      const x0 = ta * r.x0 + tc * r.y0 + te, y0 = tb * r.x0 + td * r.y0 + tf;
      const x1 = ta * r.x1 + tc * r.y1 + te, y1 = tb * r.x1 + td * r.y1 + tf;
      const m = document.createElement('i');
      m.className = 'pdf-hl ' + r.k;
      Object.assign(m.style, { left: Math.min(x0, x1) + 'px', top: Math.min(y0, y1) + 'px', width: Math.abs(x1 - x0) + 'px', height: Math.abs(y1 - y0) + 'px' });
      div.appendChild(m);
    }
    page.cleanup();
  }
  const first = await pdf.getPage(1);
  const ratio = first.getViewport({ scale: 1 }).height / first.getViewport({ scale: 1 }).width;
  for (let n = 1; n <= pdf.numPages; n++) {
    const div = document.createElement('div');
    div.className = 'pdf-page'; div.dataset.page = n;
    div.style.height = Math.round(width() * ratio) + 'px';
    div.innerHTML = `<span class="pdf-num">${n} / ${pdf.numPages}</span>`;
    container.appendChild(div);
    obs.observe(div);
  }
  return { pages: pdf.numPages, highlighted: rects.size };
}
