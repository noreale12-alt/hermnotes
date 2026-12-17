// Herm Notes – compatibilità con Loadscribe (trascrizioni audio e video).
// Legge i file esportati da Loadscribe e le trascrizioni inviate col pulsante «Studia».

const SENTENCE_END = /[.?!…]["»”]?$/;

/** Paragrafi come in Loadscribe: a capo solo a fine frase, su una pausa o se il paragrafo è lungo. */
export function paragraphs(segs, target = 700, hardMax = 2000) {
  const out = [];
  let cur = [], start = 0, prevEnd = null;
  for (const s of segs) {
    if (cur.length) {
      const gap = s.start - (prevEnd ?? s.start);
      const len = cur.reduce((n, t) => n + t.length, 0);
      const atEnd = SENTENCE_END.test(cur[cur.length - 1]);
      if ((atEnd && (gap > 1.5 || len > target)) || len > hardMax) { out.push({ start, text: cur.join(' ') }); cur = []; }
    }
    if (!cur.length) start = s.start;
    cur.push(s.text);
    prevEnd = s.end;
  }
  if (cur.length) out.push({ start, text: cur.join(' ') });
  return out;
}

export function shortTs(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const mm = String(m).padStart(2, '0'), ss = String(s).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
export function ts(sec, sep = ',') {
  sec = Math.max(0, sec || 0);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.floor(sec % 60);
  const ms = Math.floor((sec % 1) * 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${sep}${String(ms).padStart(3, '0')}`;
}

/** Testo da studiare: un paragrafo per riga vuota, ognuno con il minuto di inizio. */
export const studyText = (segs) => paragraphs(segs).map((p) => `[${shortTs(p.start)}] ${p.text}`).join('\n\n');
const uncertain = (segs) => segs.reduce((n, s) => n + (s.text.match(/\[\?\]/g) || []).length, 0);

function build(segs, info) {
  segs = segs.filter((s) => s.text && s.text.trim());
  return {
    title: info.title || 'Trascrizione',
    type: 'trascrizione',
    text: studyText(segs),
    meta: {
      loadscribe: true, uncertain: uncertain(segs), durationSec: Math.round(info.duration || segs.at(-1)?.end || 0),
      language: info.language || '', transcriber: info.model ? `Loadscribe · ${info.model}` : 'Loadscribe',
      sourceFile: info.source || '',
      segments: segs.map((s) => ({ start: +(+s.start).toFixed(2), end: +(+s.end).toFixed(2), text: s.text })),
    },
  };
}

export const isLoadscribeJson = (o) => !!o && typeof o === 'object' &&
  ((Array.isArray(o.segmenti) && 'testo' in o) || (Array.isArray(o.segments) && 'createdAt' in o));

/** Export JSON di Loadscribe (chiavi italiane) oppure record dell'archivio. */
export function fromLoadscribe(o) {
  if (Array.isArray(o.segmenti)) {
    return build(o.segmenti.map((s) => ({ start: +s.inizio || 0, end: +s.fine || 0, text: String(s.testo || '') })),
      { title: o.titolo, duration: o.durata_secondi, language: o.lingua, model: o.modello, source: o.file });
  }
  return build(o.segments.map((s) => ({ start: +s.start || 0, end: +s.end || 0, text: String(s.text || '') })),
    { title: o.title, duration: o.duration, language: o.language, model: o.model, source: o.source });
}

const CUE = /(\d{1,2}:)?(\d{1,2}):(\d{2})[.,](\d{3})\s*-->\s*(\d{1,2}:)?(\d{1,2}):(\d{2})[.,](\d{3})/;
const secs = (h, m, s, ms) => (parseInt(h || '0', 10) * 3600) + (+m * 60) + (+s) + (+ms / 1000);

/** SRT o VTT → trascrizione (null se non sono sottotitoli). */
export function fromSubtitles(raw, title) {
  const segs = [];
  for (const block of raw.replace(/\r/g, '').split(/\n\s*\n/)) {
    const lines = block.trim().split('\n').filter((l) => l.trim());
    const i = lines.findIndex((l) => CUE.test(l));
    if (i < 0) continue;
    const g = lines[i].match(CUE);
    const text = lines.slice(i + 1).map((l) => l.replace(/<[^>]+>/g, '')).join(' ').trim();
    if (text) segs.push({ start: secs(g[1], g[2], g[3], g[4]), end: secs(g[5], g[6], g[7], g[8]), text });
  }
  return segs.length ? build(segs, { title, duration: segs.at(-1).end }) : null;
}

const TS_LINE = /^\s*(?:\*\*)?\[(\d{1,2}:)?(\d{1,2}):(\d{2})(?:[.,]\d+)?\](?:\*\*)?\s*(.*)$/;
/** TXT o MD di Loadscribe con minutaggi «[00:01:23] testo» (null se non lo è). */
export function fromTimestampedText(raw, title) {
  const segs = [];
  for (const line of raw.replace(/\r/g, '').split('\n')) {
    const m = line.match(TS_LINE);
    if (m) {
      const start = parseInt(m[1] || '0', 10) * 3600 + +m[2] * 60 + +m[3];
      if (segs.length) segs.at(-1).end = start;
      segs.push({ start, end: start, text: m[4].trim() });
    } else if (segs.length && line.trim() && !/^(#|- (File|Durata|Lingua|Data):)/.test(line)) {
      segs.at(-1).text += ' ' + line.trim();
    }
  }
  return segs.length >= 2 ? build(segs, { title }) : null;
}

export const toSrt = (segs) => segs.map((s, i) => `${i + 1}\n${ts(s.start)} --> ${ts(s.end)}\n${s.text}\n`).join('\n');
export const toVtt = (segs) => 'WEBVTT\n\n' + segs.map((s) => `${ts(s.start, '.')} --> ${ts(s.end, '.')}\n${s.text}\n`).join('\n');
export const toLoadscribeJson = (title, meta) => JSON.stringify({
  titolo: title, file: meta.sourceFile || title, durata_secondi: meta.durationSec || 0,
  lingua: meta.language || 'automatica', modello: meta.transcriber || 'Herm Notes',
  testo: paragraphs(meta.segments).map((p) => p.text).join('\n\n'),
  segmenti: meta.segments.map((s) => ({ inizio: s.start, fine: s.end, testo: s.text })),
}, null, 2);

/* ------------------------------------------------------------------ pulsante «Studia» di Loadscribe */
// Loadscribe apre Herm Notes con la trascrizione nell'indirizzo, dopo il #:
//   #ls1.<base64url di JSON compresso>   oppure   #ls0.<base64url di JSON>
// La parte dopo # non viene mai inviata a nessun server: resta nel dispositivo.
function b64urlToBytes(s) {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}
export async function decodeHandoff(hash) {
  const m = String(hash).match(/^#?ls([01])\.([A-Za-z0-9_-]+)$/);
  if (!m) return null;
  let bytes = b64urlToBytes(m[2]);
  if (m[1] === '1') {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  }
  const rec = JSON.parse(new TextDecoder().decode(bytes));
  if (!isLoadscribeJson(rec)) throw new Error('Trascrizione non valida');
  return rec;
}

/** Archivio di Loadscribe nello stesso indirizzo (es. TUONOME.github.io/loadscribe e /hermnotes). */
export async function loadscribeArchive() {
  if (!indexedDB.databases) return null;
  const dbs = await indexedDB.databases();
  if (!dbs.some((d) => d.name === 'loadscribe')) return null;
  return new Promise((resolve) => {
    const req = indexedDB.open('loadscribe');
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('transcripts')) { db.close(); resolve(null); return; }
      const r = db.transaction('transcripts').objectStore('transcripts').getAll();
      r.onsuccess = () => { db.close(); resolve((r.result || []).sort((a, b) => b.createdAt - a.createdAt)); };
      r.onerror = () => { db.close(); resolve(null); };
    };
    req.onerror = () => resolve(null);
  });
}
