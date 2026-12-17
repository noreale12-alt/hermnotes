// Herm Notes – grafici e mappe concettuali disegnati in SVG (niente librerie esterne),
// con colori freddi e tenui. Si convertono in PNG per Word.

export const PALETTE = ['#7d97b5', '#8fb8b0', '#a8a6cf', '#b7c9d9', '#9aaecb', '#c2b8d6', '#a3c4c9', '#8c9fb8'];
const BRANCH = [
  { fill: '#e8eef5', stroke: '#7d97b5' }, { fill: '#e6f1ee', stroke: '#7faea4' },
  { fill: '#eeedf7', stroke: '#9b98c6' }, { fill: '#f1eef4', stroke: '#b09cc0' },
  { fill: '#e7f0f3', stroke: '#86b0bb' }, { fill: '#eef1f6', stroke: '#8c9fb8' },
];
const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const INK = '#34415a', MUTED = '#6b7a90', GRID = '#dfe5ec', FONT = "font-family=\"system-ui,-apple-system,'Segoe UI',Roboto,sans-serif\"";

function wrap(text, max = 18, lines = 3) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const out = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > max && cur) { out.push(cur); cur = w; } else cur = (cur + ' ' + w).trim();
  }
  if (cur) out.push(cur);
  if (out.length > lines) { out.length = lines; out[lines - 1] = out[lines - 1].replace(/.{0,2}$/, '…'); }
  return out.length ? out : ['…'];
}

/* ------------------------------------------------------------------ mappa concettuale */
export function mindmapSvg(tree) {
  if (!tree) return { svg: '', w: 0, h: 0 };
  const GAPX = 18, GAPY = 54, PAD = 20;
  const prep = (n, depth, branch) => {
    const fs = depth === 0 ? 17 : depth === 1 ? 13.5 : 12;
    const lines = wrap(n.name, depth === 0 ? 22 : 18);
    const node = { lines, depth, branch, fs, kids: [] };
    node.w = Math.max(...lines.map((l) => l.length)) * fs * 0.58 + (depth === 0 ? 40 : 24);
    node.h = lines.length * fs * 1.25 + (depth === 0 ? 22 : 14);
    node.kids = (n.children || []).slice(0, 8).map((c, i) => prep(c, depth + 1, depth === 0 ? i : branch));
    return node;
  };
  const root = prep(tree, 0, 0);
  const rowH = [];
  const measure = (n) => {
    rowH[n.depth] = Math.max(rowH[n.depth] || 0, n.h);
    n.kids.forEach(measure);
    const kw = n.kids.reduce((s, k) => s + k.sw, 0) + GAPX * Math.max(0, n.kids.length - 1);
    n.sw = Math.max(n.w, kw);
  };
  measure(root);
  const rowY = [];
  rowH.forEach((h, i) => { rowY[i] = i === 0 ? PAD : rowY[i - 1] + rowH[i - 1] + GAPY; });
  const place = (n, left) => {
    n.x = left + n.sw / 2;
    n.y = rowY[n.depth] + (rowH[n.depth] - n.h) / 2;
    const kw = n.kids.reduce((s, k) => s + k.sw, 0) + GAPX * Math.max(0, n.kids.length - 1);
    let x = left + (n.sw - kw) / 2;
    for (const k of n.kids) { place(k, x); x += k.sw + GAPX; }
  };
  place(root, PAD);
  const W = root.sw + PAD * 2, H = rowY.at(-1) + rowH.at(-1) + PAD;
  const edges = [], nodes = [];
  const draw = (n) => {
    const c = n.depth === 0 ? { fill: '#dfe7f0', stroke: '#5b7290' } : BRANCH[n.branch % BRANCH.length];
    for (const k of n.kids) {
      const x1 = n.x, y1 = n.y + n.h, x2 = k.x, y2 = k.y, my = (y1 + y2) / 2;
      edges.push(`<path d="M${x1},${y1} C${x1},${my} ${x2},${my} ${x2},${y2}" fill="none" stroke="${BRANCH[k.branch % BRANCH.length].stroke}" stroke-opacity=".7" stroke-width="${n.depth === 0 ? 2.2 : 1.6}"/>`);
      draw(k);
    }
    const x = n.x - n.w / 2;
    nodes.push(`<g><rect x="${x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="${n.depth === 0 ? 14 : 10}" fill="${c.fill}" stroke="${c.stroke}" stroke-width="${n.depth < 2 ? 2 : 1.4}"/>` +
      n.lines.map((l, i) => `<text x="${n.x}" y="${n.y + (n.depth === 0 ? 11 : 7) + n.fs * (1.25 * i + 1)}" text-anchor="middle" font-size="${n.fs}" font-weight="${n.depth < 2 ? 650 : 500}" fill="${INK}" ${FONT}>${esc(n.depth === 0 ? l.toUpperCase() : l)}</text>`).join('') + '</g>');
  };
  draw(root);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${Math.ceil(W)} ${Math.ceil(H)}" width="${Math.ceil(W)}" height="${Math.ceil(H)}" role="img" aria-label="Mappa concettuale"><rect width="100%" height="100%" fill="#fbfcfd"/>${edges.join('')}${nodes.join('')}</svg>`;
  return { svg, w: Math.ceil(W), h: Math.ceil(H) };
}

/* ------------------------------------------------------------------ grafici */
const fmt = (v) => (v == null || !Number.isFinite(+v) ? '' : Math.abs(v) >= 1000 ? (+v).toLocaleString('it-IT', { maximumFractionDigits: 0 }) : (+v).toLocaleString('it-IT', { maximumFractionDigits: 2 }));
const short = (t, n = 14) => { t = String(t); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

export function chartSvg(c) {
  const W = 640;
  let H = 360, body = '';
  const legend = (sets) => sets.length > 1 ? sets.map((d, i) => `<g transform="translate(${60 + (i % 4) * 140},${H - 14})"><rect width="12" height="12" rx="3" fill="${PALETTE[i % PALETTE.length]}"/><text x="18" y="10" font-size="11" fill="${MUTED}" ${FONT}>${esc(short(d.label, 18))}</text></g>`).join('') : '';
  if (c.type === 'timeline') {
    const ev = c.events || [];
    H = 40 + ev.length * 46;
    body = `<line x1="120" y1="24" x2="120" y2="${H - 20}" stroke="${GRID}" stroke-width="3"/>` + ev.map((e, i) => {
      const y = 36 + i * 46;
      return `<circle cx="120" cy="${y}" r="7" fill="${PALETTE[i % PALETTE.length]}"/><text x="104" y="${y + 4}" text-anchor="end" font-size="12" font-weight="650" fill="${INK}" ${FONT}>${esc(short(e.date, 14))}</text>` +
        wrap(e.label, 60, 2).map((l, k) => `<text x="138" y="${y + 4 + k * 15}" font-size="12" fill="${INK}" ${FONT}>${esc(l)}</text>`).join('');
    }).join('');
  } else if (c.type === 'pie' || c.type === 'doughnut') {
    const vals = (c.datasets[0]?.data || []).map((v) => Math.max(0, +v || 0));
    const tot = vals.reduce((a, b) => a + b, 0) || 1;
    let a0 = -Math.PI / 2;
    const cx = 190, cy = 175, r = 140, ri = c.type === 'doughnut' ? 70 : 0;
    body = vals.map((v, i) => {
      const a1 = a0 + (v / tot) * Math.PI * 2, large = a1 - a0 > Math.PI ? 1 : 0;
      const p = (rad, a) => `${cx + rad * Math.cos(a)},${cy + rad * Math.sin(a)}`;
      const d = vals.length === 1 ? `M${cx - r},${cy} a${r},${r} 0 1,0 ${2 * r},0 a${r},${r} 0 1,0 ${-2 * r},0` :
        `M${p(r, a0)} A${r},${r} 0 ${large} 1 ${p(r, a1)} ` + (ri ? `L${p(ri, a1)} A${ri},${ri} 0 ${large} 0 ${p(ri, a0)} Z` : `L${cx},${cy} Z`);
      a0 = a1;
      return `<path d="${d}" fill="${PALETTE[i % PALETTE.length]}" stroke="#fff" stroke-width="2"/>`;
    }).join('') + (ri ? `<circle cx="${cx}" cy="${cy}" r="${ri - 1}" fill="#fff"/>` : '') +
      c.labels.slice(0, 12).map((l, i) => `<g transform="translate(360,${40 + i * 24})"><rect width="13" height="13" rx="3" fill="${PALETTE[i % PALETTE.length]}"/><text x="20" y="11" font-size="12" fill="${INK}" ${FONT}>${esc(short(l, 22))} · ${(vals[i] / tot * 100).toFixed(1)}%</text></g>`).join('');
  } else if (c.type === 'radar') {
    const n = c.labels.length, cx = 320, cy = 175, R = 130;
    const max = Math.max(...c.datasets.flatMap((d) => d.data.map((v) => +v || 0)), 1);
    const pt = (i, v) => { const a = -Math.PI / 2 + i * 2 * Math.PI / n; return [cx + R * v * Math.cos(a), cy + R * v * Math.sin(a)]; };
    body = [0.25, 0.5, 0.75, 1].map((k) => `<polygon points="${c.labels.map((_, i) => pt(i, k).join(',')).join(' ')}" fill="none" stroke="${GRID}"/>`).join('') +
      c.labels.map((l, i) => { const [x, y] = pt(i, 1.13); return `<text x="${x}" y="${y}" text-anchor="middle" font-size="11" fill="${MUTED}" ${FONT}>${esc(short(l))}</text>`; }).join('') +
      c.datasets.map((d, k) => `<polygon points="${d.data.map((v, i) => pt(i, (+v || 0) / max).join(',')).join(' ')}" fill="${PALETTE[k % PALETTE.length]}" fill-opacity=".35" stroke="${PALETTE[k % PALETTE.length]}" stroke-width="2"/>`).join('') + legend(c.datasets);
  } else {
    const L = 64, R = 20, T = 20, B = 74, pw = W - L - R, ph = H - T - B;
    const all = c.datasets.flatMap((d) => d.data.map((v) => +v)).filter(Number.isFinite);
    let lo = Math.min(0, ...all), hi = Math.max(0, ...all);
    if (hi === lo) hi = lo + 1;
    const step = Math.pow(10, Math.floor(Math.log10((hi - lo) / 4)));
    const nice = [1, 2, 2.5, 5, 10].map((m) => m * step).find((s) => (hi - lo) / s <= 6) || step * 10;
    lo = Math.floor(lo / nice) * nice; hi = Math.ceil(hi / nice) * nice;
    const Y = (v) => T + ph - ((v - lo) / (hi - lo)) * ph;
    const n = c.labels.length;
    let grid = '';
    for (let v = lo; v <= hi + nice / 2; v += nice) grid += `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="${GRID}"/><text x="${L - 8}" y="${Y(v) + 4}" text-anchor="end" font-size="11" fill="${MUTED}" ${FONT}>${fmt(v)}</text>`;
    const every = Math.ceil(n / 14);
    const xl = (i, x) => i % every ? '' : `<text transform="translate(${x},${H - B + 14}) rotate(${n > 6 ? -35 : 0})" text-anchor="${n > 6 ? 'end' : 'middle'}" font-size="11" fill="${MUTED}" ${FONT}>${esc(short(c.labels[i]))}</text>`;
    if (c.type === 'line' || c.type === 'scatter') {
      const X = (i) => L + (n === 1 ? pw / 2 : (i / (n - 1)) * pw);
      body = grid + c.labels.map((_, i) => xl(i, X(i))).join('') + c.datasets.map((d, k) => {
        const col = PALETTE[k % PALETTE.length];
        const pts = d.data.map((v, i) => (Number.isFinite(+v) && v !== null ? [X(i), Y(+v)] : null)).filter(Boolean);
        return (c.type === 'line' ? `<polyline points="${pts.map((p) => p.join(',')).join(' ')}" fill="none" stroke="${col}" stroke-width="2.5" stroke-linejoin="round"/>` : '') +
          pts.map((p) => `<circle cx="${p[0]}" cy="${p[1]}" r="${c.type === 'scatter' ? 5 : 3.5}" fill="${col}"/>`).join('');
      }).join('') + legend(c.datasets);
    } else {
      const band = pw / n, gw = band * 0.72, bw = gw / c.datasets.length;
      body = grid + c.labels.map((_, i) => xl(i, L + band * (i + 0.5))).join('') + c.datasets.map((d, k) =>
        d.data.map((v, i) => {
          if (!Number.isFinite(+v) || v === null) return '';
          const x = L + band * i + (band - gw) / 2 + k * bw, y0 = Y(0), y1 = Y(+v);
          return `<rect x="${x}" y="${Math.min(y0, y1)}" width="${Math.max(1, bw - 2)}" height="${Math.abs(y1 - y0)}" rx="3" fill="${PALETTE[k % PALETTE.length]}"/>` +
            (n * c.datasets.length <= 16 ? `<text x="${x + bw / 2 - 1}" y="${Math.min(y0, y1) - 4}" text-anchor="middle" font-size="10" fill="${MUTED}" ${FONT}>${fmt(v)}</text>` : '');
        }).join('')).join('') + legend(c.datasets);
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(c.title || 'Grafico')}"><rect width="100%" height="100%" fill="#fbfcfd" rx="10"/>${body}</svg>`;
  return { svg, w: W, h: H };
}

/** SVG → PNG (per Word), a doppia risoluzione. */
export async function svgToPng({ svg, w, h }, scale = 2) {
  const img = new Image();
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('Immagine non convertibile')); img.src = url; });
    const k = Math.min(scale, 8000 / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * k); canvas.height = Math.round(h * k);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
    return { png: new Uint8Array(await blob.arrayBuffer()), w, h };
  } finally { URL.revokeObjectURL(url); }
}

/* ------------------------------------------------------------------ mappa concettuale a fogli A4 */
// Ogni foglio ha proporzioni A4 verticali e caratteri di grandezza fissa: niente mappa enorme rimpicciolita.
// Foglio 1: panoramica (argomento centrale + rami principali). Poi un foglio per ramo, che continua se serve.
const PAGE_W = 420, PAGE_H = Math.round(420 * 1.414), MP = 18, IND = 24, GAP = 8;
const BRANCH_FILL = ['#7d97b5', '#7faea4', '#9b98c6', '#b09cc0', '#86b0bb', '#8c9fb8', '#a3a98f', '#b5a08c'];
const tint = (hex, k) => { const n = parseInt(hex.slice(1), 16); const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(v + (255 - v) * k)); return `rgb(${c.join(',')})`; };

function rowsOf(node, depth, branch, out, max = 4) {
  out.push({ name: String(node.name || '…'), depth, branch });
  if (depth < max) for (const c of node.children || []) rowsOf(c, depth + 1, branch, out, max);
  return out;
}

function layoutRows(rows, pageTitle) {
  const pages = [];
  let cur = null, y = 0;
  const newPage = (cont) => {
    cur = { rows: [], title: pageTitle + (cont ? ' (continua)' : '') };
    pages.push(cur);
    y = MP + 30;
  };
  newPage(false);
  for (const r of rows) {
    const fs = r.depth === 0 ? 17 : r.depth === 1 ? 15 : 14;
    const x = MP + r.depth * IND;
    const maxW = PAGE_W - x - MP;
    const cw = fs * (r.depth === 0 && r.branch < 0 ? 0.7 : 0.56); // il titolo centrale è in maiuscolo: lettere più larghe
    const lines = wrap(r.name, Math.max(10, Math.floor((maxW - 22) / cw)), 4);
    const w = Math.min(maxW, Math.max(...lines.map((l) => l.length)) * cw + 22);
    const h = lines.length * fs * 1.28 + 14;
    if (y + h > PAGE_H - MP && cur.rows.length) newPage(true);
    cur.rows.push({ ...r, x, y, w, h, fs, lines });
    y += h + GAP;
  }
  return pages;
}

function drawPage(page, index, total) {
  const parts = [`<rect width="${PAGE_W}" height="${PAGE_H}" fill="#fbfcfd"/>`,
    `<text x="${MP}" y="${MP + 10}" font-size="11" fill="${MUTED}" ${FONT}>${esc(page.title)}</text>`,
    `<text x="${PAGE_W - MP}" y="${MP + 10}" text-anchor="end" font-size="11" fill="${MUTED}" ${FONT}>${index + 1} / ${total}</text>`];
  const last = [];
  page.rows.forEach((r) => {
    const col = BRANCH_FILL[r.branch % BRANCH_FILL.length];
    const parent = r.depth > 0 ? last[r.depth - 1] : null;
    if (r.depth > 0) {
      const px = (parent ? parent.x : MP + (r.depth - 1) * IND) + 11;
      const py = parent ? parent.y + parent.h : MP + 22;
      const my = r.y + r.h / 2;
      parts.push(`<path d="M${px},${py} V${my - 6} Q${px},${my} ${px + 6},${my} H${r.x}" fill="none" stroke="${col}" stroke-opacity=".75" stroke-width="1.8"/>`);
    }
    last[r.depth] = r; last.length = r.depth + 1;
    const root = r.depth === 0, isMain = r.depth === 1 && r.branch >= 0;
    const fill = root ? (r.branch < 0 ? '#dfe7f0' : tint(col, 0.55)) : tint(col, r.depth === 1 ? 0.78 : 0.9);
    const stroke = r.branch < 0 && root ? '#5b7290' : col;
    parts.push(`<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" rx="${root ? 12 : 9}" fill="${fill}" stroke="${stroke}" stroke-width="${root || isMain ? 2 : 1.3}"/>`);
    r.lines.forEach((l, i) => parts.push(`<text x="${r.x + 11}" y="${r.y + 7 + r.fs * (1.28 * i + 1) - 2}" font-size="${r.fs}" font-weight="${root ? 700 : r.depth === 1 ? 620 : 450}" fill="${INK}" ${FONT}>${esc(root && r.branch < 0 ? l.toUpperCase() : l)}</text>`));
  });
  // il foglio si ferma dove finisce la mappa: niente spazio vuoto sui fogli corti
  const end = page.rows.at(-1);
  const H = Math.min(PAGE_H, Math.ceil(end ? end.y + end.h + MP : PAGE_H));
  parts[0] = `<rect width="${PAGE_W}" height="${H}" fill="#fbfcfd"/>`;
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PAGE_W} ${H}" width="${PAGE_W}" height="${H}" role="img" aria-label="${esc(page.title)}">${parts.join('')}</svg>`, h: H };
}

/** Restituisce i fogli della mappa: [{ svg, w, h, label }]. */
export function mindmapPages(tree) {
  if (!tree) return [];
  const kids = (tree.children || []).filter(Boolean);
  // panoramica: argomento centrale (colore neutro) e rami principali, ognuno col suo colore
  const overview = [{ name: tree.name, depth: 0, branch: -1 }, ...kids.map((k, i) => ({ name: k.name, depth: 1, branch: i }))];
  const pages = layoutRows(overview, `Panoramica · ${tree.name}`);
  kids.forEach((k, i) => {
    if (!(k.children || []).length) return; // ramo senza dettagli: basta la panoramica
    pages.push(...layoutRows(rowsOf(k, 0, i, []), k.name));
  });
  return pages.map((p, i) => { const d = drawPage(p, i, pages.length); return { svg: d.svg, w: PAGE_W, h: d.h, label: p.title }; });
}
