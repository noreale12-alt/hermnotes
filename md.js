// Herm Notes – Markdown sicuro: un solo analizzatore per l'anteprima (HTML) e per Word (DOCX).
// Tutto il testo viene "escapato"; sono ammessi solo i segni che usa l'app:
// **grassetto**, *corsivo*, `codice`, <mark class="hl-key|hl-def">, <u class="hl-link">, [?]
import { zipFiles } from './zip.js';

const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/* ------------------------------------------------------------------ righe → frammenti formattati */
const TAGS = [
  ['<mark class="hl-key">', 'hl', 'key'], ['<mark class="hl-def">', 'hl', 'def'], ['</mark>', 'hl', null],
  ['<u class="hl-link">', 'u', true], ['<u>', 'u', true], ['</u>', 'u', false],
  ['<strong>', 'b', true], ['</strong>', 'b', false], ['<b>', 'b', true], ['</b>', 'b', false],
  ['<em>', 'i', true], ['</em>', 'i', false], ['<i>', 'i', true], ['</i>', 'i', false],
  ['<br>', 'br', true], ['<br/>', 'br', true],
];
const isWord = (c) => !!c && /[\p{L}\p{N}]/u.test(c);

export function inline(src) {
  const runs = [];
  const st = { b: false, i: false, u: false, hl: null, code: false };
  let buf = '';
  const flush = () => { if (buf) { runs.push({ t: buf, ...st }); buf = ''; } };
  for (let k = 0; k < src.length;) {
    const ch = src[k];
    if (st.code) {
      if (ch === '`') { flush(); st.code = false; k++; } else { buf += ch; k++; }
      continue;
    }
    if (ch === '\\' && k + 1 < src.length && '\\`*_[]#<>|-'.includes(src[k + 1])) { buf += src[k + 1]; k += 2; continue; }
    if (ch === '<') {
      const tag = TAGS.find(([s]) => src.startsWith(s, k));
      if (tag) {
        flush();
        if (tag[1] === 'br') runs.push({ t: '\n', ...st, br: true });
        else st[tag[1]] = tag[2];
        k += tag[0].length;
        continue;
      }
    }
    if (ch === '`') { flush(); st.code = true; k++; continue; }
    if (ch === '*' && src[k + 1] === '*') { flush(); st.b = !st.b; k += 2; continue; }
    if (ch === '_' && src[k + 1] === '_' && !isWord(src[k - 1])) { flush(); st.b = !st.b; k += 2; continue; }
    if (ch === '*' || ch === '_') {
      const prev = src[k - 1], next = src[k + 1];
      const opening = !st.i && next && next !== ' ' && (ch === '*' || !isWord(prev));
      const closing = st.i && prev && prev !== ' ' && (ch === '*' || !isWord(next));
      if (opening || closing) { flush(); st.i = !st.i; k++; continue; }
    }
    if (ch === '[' && src.startsWith('[?]', k)) { flush(); runs.push({ t: '[?]', ...st, unsure: true }); k += 3; continue; }
    buf += ch; k++;
  }
  flush();
  return runs;
}

/* ------------------------------------------------------------------ blocchi */
const RE = {
  heading: /^(#{1,6})\s+(.*)$/,
  item: /^(\s*)([-*+•]|\d+[.)])\s+(.*)$/,
  hr: /^\s*([-*_])(\s*\1){2,}\s*$/,
  fence: /^\s*```\s*(\w*)\s*$/,
  quote: /^\s*>\s?(.*)$/,
  tableSep: /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/,
  widget: /^\s*<div class="(chart|mindmap)"(?: data-chart="(\d+)")?><\/div>\s*$/,
};
const cells = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim());

export function parse(md) {
  const lines = String(md || '').replace(/\r/g, '').split('\n');
  const blocks = [];
  let para = [];
  const flushPara = () => { if (para.length) { blocks.push({ type: 'p', runs: inline(para.join(' ')) }); para = []; } };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) { flushPara(); continue; }
    let m;
    if ((m = line.match(RE.fence))) {
      flushPara();
      const lang = m[1];
      const code = [];
      while (++i < lines.length && !RE.fence.test(lines[i])) code.push(lines[i]);
      blocks.push({ type: 'code', lang, text: code.join('\n') });
      continue;
    }
    if ((m = line.match(RE.widget))) { flushPara(); blocks.push({ type: m[1], index: m[2] ? +m[2] : 0 }); continue; }
    if ((m = line.match(RE.heading))) { flushPara(); blocks.push({ type: 'h', level: m[1].length, runs: inline(m[2]) }); continue; }
    if (RE.hr.test(line) && !para.length) { blocks.push({ type: 'hr' }); continue; }
    if (line.trim().startsWith('|') && i + 1 < lines.length && RE.tableSep.test(lines[i + 1])) {
      flushPara();
      const head = cells(line);
      const rows = [];
      i++;
      while (i + 1 < lines.length && lines[i + 1].trim().startsWith('|')) rows.push(cells(lines[++i]));
      blocks.push({ type: 'table', head: head.map(inline), rows: rows.map((r) => r.map(inline)) });
      continue;
    }
    if ((m = line.match(RE.quote))) {
      flushPara();
      const q = [m[1]];
      while (i + 1 < lines.length && RE.quote.test(lines[i + 1])) q.push(lines[++i].match(RE.quote)[1]);
      blocks.push({ type: 'quote', runs: inline(q.join(' ')) });
      continue;
    }
    if ((m = line.match(RE.item))) {
      flushPara();
      const items = [];
      let cur = m;
      for (;;) {
        const indent = cur[1].replace(/\t/g, '    ').length;
        const item = { level: Math.min(3, Math.floor(indent / 2)), ordered: /\d/.test(cur[2]), text: cur[3] };
        while (i + 1 < lines.length && lines[i + 1].trim() && !RE.item.test(lines[i + 1]) &&
               /^\s{2,}/.test(lines[i + 1]) && !RE.heading.test(lines[i + 1].trim())) item.text += ' ' + lines[++i].trim();
        items.push(item);
        const nxt = i + 1 < lines.length ? lines[i + 1].match(RE.item) : null;
        // un elenco numerato dopo uno puntato (o viceversa) allo stesso livello inizia un nuovo elenco
        if (nxt && !(nxt[1].length < 2 && /\d/.test(nxt[2]) !== items[0].ordered)) { cur = nxt; i++; continue; }
        break;
      }
      // livelli relativi: il primo elemento è sempre al livello 0
      const base = Math.min(...items.map((x) => x.level));
      blocks.push({ type: 'list', items: items.map((x) => ({ ...x, level: x.level - base, runs: inline(x.text) })) });
      continue;
    }
    para.push(line.trim());
  }
  flushPara();
  return blocks;
}

/* ------------------------------------------------------------------ HTML */
export function runsHtml(runs) {
  return runs.map((r) => {
    if (r.br) return '<br>';
    if (r.unsure) return '<span class="unsure" title="Parola incerta nella trascrizione: verifica nell\'audio">[?]</span>';
    let h = esc(r.t);
    if (r.code) h = `<code>${h}</code>`;
    if (r.i) h = `<em>${h}</em>`;
    if (r.b) h = `<strong>${h}</strong>`;
    if (r.u) h = `<u class="hl-link">${h}</u>`;
    if (r.hl) h = `<mark class="hl-${r.hl}">${h}</mark>`;
    return h;
  }).join('');
}

export function toHtml(md, widgets = {}) {
  const out = [];
  for (const b of parse(md)) {
    if (b.type === 'h') out.push(`<h${b.level}>${runsHtml(b.runs)}</h${b.level}>`);
    else if (b.type === 'p') out.push(`<p>${runsHtml(b.runs)}</p>`);
    else if (b.type === 'hr') out.push('<hr>');
    else if (b.type === 'quote') out.push(`<blockquote>${runsHtml(b.runs)}</blockquote>`);
    else if (b.type === 'code') out.push(`<pre><code>${esc(b.text)}</code></pre>`);
    else if (b.type === 'chart') out.push(widgets.chart ? widgets.chart(b.index) : '');
    else if (b.type === 'mindmap') out.push(widgets.mindmap ? widgets.mindmap() : '');
    else if (b.type === 'table') {
      out.push('<div class="table-wrap"><table><thead><tr>' + b.head.map((c) => `<th>${runsHtml(c)}</th>`).join('') +
        '</tr></thead><tbody>' + b.rows.map((r) => '<tr>' + r.map((c) => `<td>${runsHtml(c)}</td>`).join('') + '</tr>').join('') +
        '</tbody></table></div>');
    } else if (b.type === 'list') {
      const stack = [];
      let h = '';
      for (const it of b.items) {
        while (stack.length > it.level + 1) h += `</li></${stack.pop()}>`;
        if (stack.length === it.level + 1) h += '</li>';
        while (stack.length < it.level + 1) { const t = it.ordered ? 'ol' : 'ul'; stack.push(t); h += `<${t}>`; }
        h += `<li>${runsHtml(it.runs)}`;
      }
      while (stack.length) h += `</li></${stack.pop()}>`;
      out.push(h);
    }
  }
  return out.join('\n');
}

/** Testo semplice (per la copia e per la ricerca). */
export const plain = (md) => parse(md).map((b) =>
  b.runs ? b.runs.map((r) => r.t).join('') : b.items ? b.items.map((i) => '- ' + i.runs.map((r) => r.t).join('')).join('\n')
    : b.rows ? [b.head, ...b.rows].map((r) => r.map((c) => c.map((x) => x.t).join('')).join(' | ')).join('\n') : b.text || '').join('\n\n');

/* ------------------------------------------------------------------ Word (DOCX) */
const xml = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
const SHADE = { key: 'FBE7A1', def: 'CFE8D8' };

function runsXml(runs, extra = '') {
  return runs.map((r) => {
    if (r.br) return '<w:r><w:br/></w:r>';
    let p = extra;
    if (r.b || r.unsure) p += '<w:b/>';
    if (r.i) p += '<w:i/>';
    if (r.u) p += '<w:u w:val="single" w:color="5B7290"/><w:color w:val="3E5470"/>';
    if (r.code) p += '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>';
    if (r.unsure) p += '<w:color w:val="9A6B1F"/>';
    if (r.hl) p += `<w:shd w:val="clear" w:color="auto" w:fill="${SHADE[r.hl] || SHADE.key}"/>`;
    return `<w:r>${p ? `<w:rPr>${p}</w:rPr>` : ''}<w:t xml:space="preserve">${xml(r.t)}</w:t></w:r>`;
  }).join('');
}
const pXml = (inner, ppr = '') => `<w:p>${ppr ? `<w:pPr>${ppr}</w:pPr>` : ''}${inner}</w:p>`;

function imageXml(rid, n, wPx, hPx, maxW = 6000000, maxH = 0) {
  // maxW ~16,5 cm in EMU; maxH limita l'altezza (fogli A4 della mappa)
  let cx = Math.round(wPx * 9525), cy = Math.round(hPx * 9525);
  const k = Math.min(maxW / cx, maxH ? maxH / cy : Infinity);
  cx = Math.round(cx * k); cy = Math.round(cy * k);
  return pXml(`<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${n}" name="Immagine ${n}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${n}" name="img${n}.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`, '<w:jc w:val="center"/>');
}

/**
 * Crea un .docx dal Markdown. images: async (block) → { png: Uint8Array, w, h } | null
 * per grafici e mappe concettuali.
 */
export async function toDocx(md, title, images = async () => null) {
  const body = [];
  const media = [];
  for (const b of parse(md)) {
    if (b.type === 'h') body.push(pXml(runsXml(b.runs), `<w:pStyle w:val="${b.level === 1 ? 'Title' : 'Heading' + Math.min(b.level - 1, 3)}"/>`));
    else if (b.type === 'p') body.push(pXml(runsXml(b.runs)));
    else if (b.type === 'hr') body.push(pXml('', '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="C9D3DE"/></w:pBdr>'));
    else if (b.type === 'quote') body.push(pXml(runsXml(b.runs, '<w:i/><w:color w:val="4A5A70"/>'), '<w:ind w:left="567"/><w:pBdr><w:left w:val="single" w:sz="18" w:space="8" w:color="A9C3D9"/></w:pBdr>'));
    else if (b.type === 'code') body.push(...b.text.split('\n').map((l) => pXml(runsXml([{ t: l, code: true }]), '<w:spacing w:after="0"/>')));
    else if (b.type === 'list') {
      const counters = [0, 0, 0, 0];
      for (const it of b.items) {
        counters[it.level]++;
        for (let k = it.level + 1; k < 4; k++) counters[k] = 0;
        const mark = it.ordered ? `${counters[it.level]}.` : ['•', '◦', '▪', '·'][it.level];
        const left = 360 * (it.level + 1) + 200;
        body.push(pXml(`<w:r><w:t xml:space="preserve">${mark}\t</w:t></w:r>` + runsXml(it.runs),
          `<w:tabs><w:tab w:val="left" w:pos="${left}"/></w:tabs><w:spacing w:after="60"/><w:ind w:left="${left}" w:hanging="300"/>`));
      }
    } else if (b.type === 'table') {
      const cell = (runs, head) => `<w:tc><w:tcPr>${head ? '<w:shd w:val="clear" w:color="auto" w:fill="E6EDF4"/>' : ''}</w:tcPr>${pXml(runsXml(runs, head ? '<w:b/>' : ''), '<w:spacing w:after="0"/>')}</w:tc>`;
      const n = Math.max(b.head.length, ...b.rows.map((r) => r.length));
      const pad = (r) => [...r, ...Array(n - r.length).fill([])];
      body.push(`<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} w:val="single" w:sz="4" w:color="C9D3DE"/>`).join('')}</w:tblBorders></w:tblPr>` +
        `<w:tr>${pad(b.head).map((c) => cell(c, true)).join('')}</w:tr>` + b.rows.map((r) => `<w:tr>${pad(r).map((c) => cell(c, false)).join('')}</w:tr>`).join('') + '</w:tbl>');
      body.push(pXml(''));
    } else if (b.type === 'chart' || b.type === 'mindmap') {
      const res = await images(b).catch(() => null);
      const list = Array.isArray(res) ? res : res ? [res] : [];
      for (const [k, img] of list.entries()) {
        const n = media.length + 1;
        media.push({ name: `word/media/image${n}.png`, data: img.png });
        // ogni foglio della mappa concettuale va su una pagina A4 a sé (il primo subito sotto il titolo)
        if (b.type === 'mindmap' && k > 0) body.push(pXml('<w:r><w:br w:type="page"/></w:r>'));
        body.push(imageXml(`rIdImg${n}`, n, img.w, img.h, b.type === 'mindmap' ? 6100000 : 6000000, b.type === 'mindmap' ? 8600000 : 0));
      }
      if (b.type === 'mindmap' && list.length) body.push(pXml('<w:r><w:br w:type="page"/></w:r>'));
    }
  }
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const heading = (id, name, size, color, before) => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="${before}" w:after="120"/>${id.startsWith('Heading') ? `<w:outlineLvl w:val="${+id.slice(-1) - 1}"/>` : ''}</w:pPr><w:rPr><w:b/><w:color w:val="${color}"/><w:sz w:val="${size}"/></w:rPr></w:style>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:lang w:val="it-IT"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="288" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${heading('Title', 'Title', 40, '34415A', 0)}${heading('Heading1', 'heading 1', 30, '3E5470', 360)}${heading('Heading2', 'heading 2', 26, '4E6A88', 280)}${heading('Heading3', 'heading 3', 23, '5B7290', 200)}<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/></w:style></w:styles>`;
  const rels = media.map((m, i) => `<Relationship Id="rIdImg${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image${i + 1}.png"/>`).join('');
  return zipFiles([
    { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>` },
    { name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>` },
    { name: 'docProps/core.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xml(title || '')}</dc:title><dc:creator>Herm Notes</dc:creator></cp:coreProperties>` },
    { name: 'word/_rels/document.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${rels}</Relationships>` },
    { name: 'word/document.xml', data: doc },
    { name: 'word/styles.xml', data: styles },
    ...media,
  ]);
}
