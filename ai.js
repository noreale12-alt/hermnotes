// Herm Notes – intelligenza artificiale: ponte Cloudflare (Mistral, riserva Groq) e funzioni di studio.
// Ogni funzione legge TUTTO il materiale a blocchi (nessuna pagina saltata) e poi unisce i risultati.
// I risultati di ogni blocco vengono salvati: se chiudi l'app, alla ripresa non si ricomincia da zero.
import * as store from './store.js';

/* ------------------------------------------------------------------ livelli */
export const LEVELS = {
  elementari: ['Scuola primaria', 'Il lettore è un bambino della scuola primaria (6-10 anni). Frasi brevi e parole semplici, spiega ogni parola nuova, esempi concreti di tutti i giorni, elenchi corti, tono amichevole.'],
  medie: ['Scuola media', 'Il lettore frequenta la scuola media. Linguaggio chiaro, definizioni semplici ma corrette, esempi, collegamenti causa-effetto espliciti, date e nomi principali.'],
  superiori: ['Scuola superiore', 'Il lettore frequenta le superiori. Terminologia della disciplina spiegata, date, autori, formule e dati importanti, cause, conseguenze e collegamenti utili per interrogazioni e maturità.'],
  universita: ['Università', 'Il lettore prepara un esame universitario. Terminologia tecnica precisa, definizioni formali, formule, teoremi, dati, autori, riferimenti, distinzioni concettuali e posizioni critiche. Non omettere dettagli che potrebbero essere chiesti all\'esame.'],
  specialistico: ['Magistrale / professionale', 'Livello magistrale, dottorato o esame di Stato. Massima fedeltà: tutte le distinzioni, eccezioni, condizioni, dimostrazioni, riferimenti normativi e bibliografici, numeri e unità di misura.'],
};
export const DEPTHS = {
  essenziale: ['Essenziale', 0.06, 'Solo i concetti fondamentali: ciò che serve per capire l\'argomento.'],
  standard: ['Standard', 0.14, 'Concetti principali con le spiegazioni e gli esempi più utili.'],
  dettagliato: ['Dettagliato', 0.28, 'Tutti i concetti e i dettagli rilevanti, con esempi, dati e passaggi logici.'],
  completo: ['Completo (per esame)', 0.45, 'Non perdere nessuna informazione studiabile: ogni definizione, dato, data, nome, formula, elenco, eccezione. Elimina solo ripetizioni e parti di contorno.'],
};
export const DENSITY = {
  leggero: 'circa il 6-10% del testo: solo l\'indispensabile',
  medio: 'circa il 15-20% del testo',
  intenso: 'circa il 25-35% del testo, per uno studio molto dettagliato',
};
const LANG = { it: 'Scrivi sempre in italiano.', auto: 'Scrivi nella stessa lingua del testo di partenza.', en: 'Write in English.' };

function system(level, lang) {
  return `Sei un tutor esperto che prepara materiale di studio. ${(LEVELS[level] || LEVELS.superiori)[1]} ${LANG[lang] || LANG.it} ` +
    'Basati SOLO sul materiale fornito: non inventare dati, date, nomi o citazioni; se qualcosa è ambiguo o illeggibile, segnalalo. ' +
    'Se il materiale è una trascrizione (righe che iniziano con un minutaggio [mm:ss]) è parlato: togli intercalari e ripetizioni e, quando citi un punto, indica il minuto (es. min 12:30). ' +
    'Il segno [?] indica una parola trascritta in modo incerto: non usarla per dati, nomi o numeri senza scrivere «da verificare». ' +
    'Formatta in Markdown: titoli ## e ###, elenchi, **grassetto** per i termini chiave, tabelle quando servono. Niente HTML.';
}
const header = (i, n, title) => `Documento: «${title}». Questa è la parte ${i} di ${n}.`;

/* ------------------------------------------------------------------ blocchi */
const CPT = 3.6; // caratteri per token (italiano)
export const tokens = (t) => Math.ceil(t.length / CPT);

export function chunks(text, maxTokens) {
  text = text.trim();
  const max = Math.floor(maxTokens * CPT);
  if (text.length <= max) return text ? [text] : [];
  const units = [];
  for (const para of text.split(/\n\s*\n/)) {
    if (para.length <= max) { units.push(para); continue; }
    for (const s of para.split(/(?<=[.!?…:;])\s+/)) {
      if (s.length <= max) units.push(s);
      else for (let i = 0; i < s.length; i += max) units.push(s.slice(i, i + max));
    }
  }
  const out = [];
  let cur = [], size = 0;
  for (const u of units) {
    if (cur.length && size + u.length + 2 > max) { out.push(cur.join('\n\n')); cur = []; size = 0; }
    cur.push(u); size += u.length + 2;
  }
  if (cur.length) out.push(cur.join('\n\n'));
  return out;
}

/** Blocchi identici al testo originale, con la posizione (per l'evidenziazione). */
export function exactChunks(text, maxTokens) {
  const max = Math.floor(maxTokens * CPT);
  const out = [];
  for (let pos = 0; pos < text.length;) {
    let end = Math.min(pos + max, text.length);
    if (end < text.length) {
      const w = text.slice(pos, end);
      let cut = w.lastIndexOf('\n\n');
      if (cut < max * 0.5) { const m = [...w.matchAll(/[.!?…]\s/g)].pop(); cut = m && m.index + 2 > max * 0.5 ? m.index + 2 : -1; }
      if (cut < max * 0.5) cut = w.lastIndexOf(' ');
      if (cut > 0) end = pos + cut;
    }
    out.push([pos, text.slice(pos, end)]);
    pos = end;
  }
  return out;
}

/* ------------------------------------------------------------------ ponte */
export class BridgeError extends Error {
  constructor(message, status = 0) { super(message); this.status = status; }
}
/** Errori che fermano tutto (chiave sbagliata, ponte non configurato); gli altri riguardano un solo blocco. */
export const isFatal = (e) => e?.message === 'annullato' || (e instanceof BridgeError && (e.status === 401 || e.status === 0 || e.status === 500));
/** Chiave del ponte + chiavi personali (facoltative): ognuno usa i propri limiti gratuiti. */
function personalHeaders(s, extra = {}) {
  const h = { ...extra, 'X-HermNotes-Key': s.bridgeKey };
  if (s.mistralKey) h['X-Mistral-Key'] = s.mistralKey;
  if (s.groqKey) h['X-Groq-Key'] = s.groqKey;
  if (s.openrouterKey) h['X-OpenRouter-Key'] = s.openrouterKey;
  return h;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function makeBridge(getSettings) {
  async function call(body, { signal, onWait } = {}) {
    const s = getSettings();
    const L = (level, ...p) => s.onLog?.(level, ...p);
    const what = body.op === 'chat' ? `chat (${(body.prompt || '').length} car., json ${body.json ? 'sì' : 'no'})` : body.op === 'fetch' ? `scarica ${body.url}` : body.op;
    const t0 = performance.now();
    if (!s.bridgeUrl || !s.bridgeKey) throw new BridgeError('Collega prima il ponte Cloudflare in Impostazioni (indirizzo e chiave).');
    let fails = 0;
    for (;;) {
      if (signal?.cancelled) throw new Error('annullato');
      let r, data;
      try {
        r = await fetch(s.bridgeUrl, { method: 'POST', headers: personalHeaders(s, { 'Content-Type': 'application/json' }), body: JSON.stringify(body) });
        data = await r.json().catch(() => ({ error: 'Risposta non valida (HTTP ' + r.status + ')' }));
      } catch (e) {
        if (!navigator.onLine) { onWait?.('Sei offline: riprendo appena torna internet'); await sleep(5000); continue; }
        data = { error: e.message }; r = { status: 0 };
      }
      const ms = Math.round(performance.now() - t0);
      if (r.status === 200 && !data.error) {
        L('info', `Ponte: ${what} → OK in ${ms} ms${data.provider ? ` · ${data.provider} ${data.model || ''}` : ''}${body.op === 'chat' ? ` · risposta ${(data.text || '').length} car.` : ''}${fails ? ` · dopo ${fails} tentativi` : ''}`);
        return data;
      }
      L(r.status === 429 ? 'avviso' : 'ERRORE', `Ponte: ${what} → HTTP ${r.status} in ${ms} ms · ${String(data.error || '').slice(0, 400)}`);
      if (r.status === 401) throw new BridgeError('La chiave del ponte non corrisponde: controllala in Impostazioni e su Cloudflare.', 401);
      if (r.status === 429) {
        const wait = Math.min(120, Math.max(5, +data.retryAfter || 20));
        onWait?.(`Limite gratuito raggiunto per ora: riprendo tra ${wait} s`);
        for (let k = 0; k < wait && !signal?.cancelled; k++) await sleep(1000);
        continue;
      }
      if (r.status === 400 || r.status === 413) throw new BridgeError(data.error || 'Richiesta non accettata', r.status);
      if (++fails >= 5) throw new BridgeError('Il ponte non risponde: ' + (data.error || 'HTTP ' + r.status));
      await sleep(1500 * fails * fails);
    }
  }
  return {
    chat: (o, opts) => call({ op: 'chat', ...o }, opts).then((d) => d.text || ''),
    vision: (image, prompt, opts) => call({ op: 'vision', image, prompt }, opts).then((d) => d.text || ''),
    fetchUrl: (url, opts) => call({ op: 'fetch', url }, opts),
    status: async () => {
      const s = getSettings();
      const r = await fetch(s.bridgeUrl, { headers: personalHeaders(s) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) throw new Error(d.error || 'HTTP ' + r.status);
      return d;
    },
  };
}

export function parseJson(text) {
  let t = String(text).trim();
  const f = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (f) t = f[1].trim();
  try { return JSON.parse(t); } catch {}
  for (const [o, c] of [['{', '}'], ['[', ']']]) {
    const a = t.indexOf(o), b = t.lastIndexOf(c);
    if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch {} }
  }
  throw new Error('Il modello non ha restituito dati validi');
}

/* ------------------------------------------------------------------ motore dei lavori */
/**
 * job: { bridge, key (per riprendere), progress(f, msg), signal, settings }
 */
let PROMPT_CHARS = 60000; // testo massimo inviato in una richiesta di unione
const isTooLong = (e) => e instanceof BridgeError && /troppo lung|too large/i.test(e.message);
function runner(job) {
  OUT_LIMIT = job.settings.outLimit || 6000;
  PROMPT_CHARS = OUT_LIMIT <= 3500 ? 11000 : 60000; // solo Groq gratuito: 8.000 token al minuto
  const parallel = Math.max(1, Math.min(4, job.settings.parallel || 2));
  const ask = async (cacheKey, sys, prompt, { json = false, maxTokens = 4000 } = {}) => {
    const k = `${job.key}:${cacheKey}`;
    const hit = await store.get('cache', k).catch(() => null);
    if (hit) return hit.value;
    const opts = { signal: job.signal, onWait: (m) => job.progress(null, m) };
    let value;
    if (json) {
      const sysJ = sys + '\nRispondi SOLO con JSON valido, senza testo prima o dopo.';
      try { value = parseJson(await job.bridge.chat({ system: sysJ, prompt, maxTokens, json: true }, opts)); }
      catch (e) {
        if (isFatal(e) || (e instanceof BridgeError && e.status === 413)) throw e;
        // secondo tentativo senza la modalità JSON rigida: il JSON viene estratto dal testo
        job.progress(null, 'Risposta non valida, riprovo il blocco');
        value = parseJson(await job.bridge.chat({ system: sysJ, prompt: prompt + '\n\nATTENZIONE: restituisci esclusivamente JSON valido, senza testo prima o dopo.', maxTokens, json: false }, opts));
      }
    } else value = await job.bridge.chat({ system: sys, prompt, maxTokens }, opts);
    await store.put('cache', { key: k, value, at: Date.now() }).catch(() => {});
    return value;
  };
  const map = async (items, label, from, to, fn) => {
    const res = new Array(items.length);
    let next = 0, done = 0;
    const worker = async () => {
      while (next < items.length) {
        const i = next++;
        if (job.signal?.cancelled) throw new Error('annullato');
        res[i] = await fn(items[i], i);
        done++;
        job.progress(from + (to - from) * done / items.length, `${label}: parte ${done} di ${items.length}`);
      }
    };
    await Promise.all(Array.from({ length: Math.min(parallel, items.length) }, worker));
    return res;
  };
  const compress = async (texts, sys, instruction, target, from, to, tag) => {
    for (let level = 1; ; level++) {
      const joined = texts.join('\n\n');
      if (tokens(joined) <= target || texts.length === 1) return joined;
      const groups = chunks(joined, job.settings.chunkTokens);
      const ratio = Math.max(0.25, target / tokens(joined));
      texts = await map(groups, `Unione (livello ${level})`, from, to, (g, i) => ask(`${tag}-c${level}-${i}`, sys,
        `${instruction}\nRiduci a circa il ${Math.round(ratio * 100)}% della lunghezza mantenendo i concetti.\n\n<testo>\n${g}\n</testo>`));
    }
  };
  return { ask, map, compress };
}

let OUT_LIMIT = 6000; // token massimi in uscita per un'unione in un solo passaggio

/* ------------------------------------------------------------------ RIASSUNTO */
async function summary(job, { text, title, level, depth, lang, options }) {
  const { ask, map, compress } = runner(job);
  const d = DEPTHS[depth] || DEPTHS.standard;
  const sys = system(level, lang);
  const parts = chunks(text, job.settings.chunkTokens);
  const n = parts.length;
  const focus = options.focus ? `\nDai particolare spazio a: ${options.focus}.` : '';
  job.progress(0.02, `Materiale diviso in ${n} parti: le leggo tutte`);
  const partials = await map(parts, 'Riassunto', 0.04, 0.8, (ch, i) => ask(`p${i}`, sys,
    `${header(i + 1, n, title)}\nRiassumi questa parte. Regola: ${d[2]}${focus}\nLunghezza indicativa: circa ${Math.max(120, Math.round(tokens(ch) * d[1] * 0.75))} parole (superala se servono dettagli d'esame).\n` +
    'Mantieni l\'ordine del testo, usa ### per i sotto-argomenti. Se compaiono segni [Pagina N] indica le pagine, es. (p. 12-14); se compaiono minutaggi [mm:ss] indica i minuti, es. (min 12-15).\n\n' +
    `<testo>\n${ch}\n</testo>`, { maxTokens: 6000 }));
  const total = partials.reduce((s, p) => s + tokens(p), 0);
  let body;
  if (n === 1) body = partials[0];
  else if (total <= OUT_LIMIT * 0.75) {
    job.progress(0.85, 'Unisco le parti in un unico riassunto');
    body = await ask('merge', sys, `Questi sono i riassunti, in ordine, di tutte le ${n} parti di «${title}».\n` +
      'Uniscili in un unico riassunto coerente, organizzato per argomenti con titoli ## e ###. NON eliminare informazioni: togli solo le ripetizioni. Mantieni i riferimenti a pagine o minuti.\n\n' +
      partials.map((p, i) => `<parte n=${i + 1}>\n${p}\n</parte>`).join('\n\n'), { maxTokens: 8000 });
  } else if (depth === 'essenziale' || depth === 'standard') {
    body = await compress(partials, sys, 'Unisci questi riassunti parziali (in ordine) senza perdere i concetti principali.', OUT_LIMIT * 0.75, 0.8, 0.97, 'sum');
  } else {
    job.progress(0.85, 'Scrivo la panoramica generale');
    const src = await compress(partials, sys, 'Condensa mantenendo la struttura.', Math.min(job.settings.chunkTokens, Math.floor(PROMPT_CHARS / CPT)), 0.85, 0.92, 'ov');
    const overview = await ask('overview', sys, `Scrivi una PANORAMICA di «${title}» (300-600 parole) che spieghi il filo logico complessivo e come si collegano le parti, seguita da un elenco «Concetti chiave» con definizioni di una riga.\n\n<materiale>\n${src}\n</materiale>`);
    body = `## Panoramica\n\n${overview}\n\n---\n\n` + partials.map((p, i) => `## Parte ${i + 1}\n\n${p}`).join('\n\n');
  }
  return { title: `Riassunto · ${title}`, content: `# Riassunto — ${title}\n\n${body.trim()}\n`, data: { parts: n, coverage: `${n}/${n} parti lette` } };
}

/* ------------------------------------------------------------------ SCHEMA e MAPPA */
async function outline(job, { text, title, level, depth, lang, options }) {
  const { ask, map } = runner(job);
  const d = DEPTHS[depth] || DEPTHS.standard;
  const sys = system(level, lang);
  const parts = chunks(text, job.settings.chunkTokens);
  const n = parts.length;
  const partials = await map(parts, 'Schema', 0.03, 0.7, (ch, i) => ask(`o${i}`, sys,
    `${header(i + 1, n, title)}\nCrea uno SCHEMA di studio di questa parte: elenco puntato annidato (massimo 4 livelli, rientro di 2 spazi per livello), parole chiave in **grassetto**, frecce → per cause e conseguenze. Regola di dettaglio: ${d[2]}\n` +
    (options.tables === false ? '' : 'Quando il testo confronta più elementi (autori, teorie, periodi, casi) aggiungi una tabella di confronto.\n') +
    `Niente frasi lunghe: solo voci sintetiche.\n\n<testo>\n${ch}\n</testo>`));
  const joined = partials.join('\n\n');
  let body;
  if (n > 1 && tokens(joined) <= OUT_LIMIT * 0.75) {
    job.progress(0.75, 'Unisco gli schemi');
    body = await ask('merge', sys, 'Unisci questi schemi parziali (in ordine) in un unico schema gerarchico coerente, raggruppando per argomento. Non perdere voci, togli solo i doppioni.\n\n' + joined, { maxTokens: 8000 });
  } else body = n > 1 ? partials.map((p, i) => `## Parte ${i + 1}\n\n${p}`).join('\n\n') : partials[0];
  job.progress(0.85, 'Disegno la mappa concettuale');
  // per la mappa bastano titoli e voci principali (se lo schema è lungo si tengono i primi due livelli)
  let src = body.length <= PROMPT_CHARS ? body : body.split('\n').filter((l) => /^(#|\s{0,2}[-*] )/.test(l)).join('\n');
  if (src.length > PROMPT_CHARS) src = body.split('\n').filter((l) => /^(#|[-*] )/.test(l)).join('\n');
  let tree = null;
  try {
    tree = await ask('tree', sys, 'Trasforma questo schema in una mappa concettuale ad albero. Formato: {"name": "argomento centrale", "children": [{"name": "...", "children": [...]}]}. ' +
      'Etichette brevi (massimo 5 parole), massimo 4 livelli, massimo 7 rami per nodo, i rami principali sono i grandi temi.\n\n' + src.slice(0, PROMPT_CHARS), { json: true, maxTokens: 2500 });
    if (!tree?.name) tree = null;
  } catch (e) { if (isTooLong(e)) job.progress(null, 'Mappa saltata: schema troppo lungo per il limite gratuito'); else if (e instanceof BridgeError || e.message === 'annullato') throw e; }
  const content = `# Schema — ${title}\n\n` + (tree ? '## Mappa concettuale\n\n<div class="mindmap"></div>\n\n' : '') + `## Schema dettagliato\n\n${body.trim()}\n`;
  return { title: `Schema · ${title}`, content, data: { tree, parts: n } };
}

/* ------------------------------------------------------------------ GRAFICI */
const CHART_TYPES = ['bar', 'line', 'pie', 'doughnut', 'radar', 'scatter'];
function chartFromTable(t, spec) {
  const ci = (name) => t.columns.indexOf(name);
  const xi = ci(spec.x);
  const ys = (spec.y || []).filter((y) => ci(y) >= 0);
  if (xi < 0 || (!ys.length && spec.agg !== 'count')) return null;
  const num = (v) => (typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.')));
  let labels, datasets;
  if (spec.agg === 'count') {
    const m = new Map();
    for (const r of t.rows) m.set(String(r[xi]), (m.get(String(r[xi])) || 0) + 1);
    labels = [...m.keys()]; datasets = [{ label: 'Conteggio', data: [...m.values()] }];
  } else if (['sum', 'mean', 'max', 'min'].includes(spec.agg)) {
    const groups = new Map();
    for (const r of t.rows) { const k = String(r[xi]); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
    labels = [...groups.keys()];
    datasets = ys.map((y) => ({ label: y, data: labels.map((k) => {
      const v = groups.get(k).map((r) => num(r[ci(y)])).filter((x) => Number.isFinite(x));
      if (!v.length) return null;
      const s = v.reduce((a, b) => a + b, 0);
      return +({ sum: s, mean: s / v.length, max: Math.max(...v), min: Math.min(...v) }[spec.agg]).toFixed(4);
    }) }));
  } else {
    const rows = t.rows.filter((r) => ys.every((y) => Number.isFinite(num(r[ci(y)])))).slice(0, 300);
    labels = rows.map((r) => String(r[xi]));
    datasets = ys.map((y) => ({ label: y, data: rows.map((r) => num(r[ci(y)])) }));
  }
  if (labels.length < 2) return null;
  return { type: CHART_TYPES.includes(spec.type) ? spec.type : 'bar', title: spec.title || `${ys.join(', ')} per ${spec.x}`, labels, datasets, why: spec.why || '', source: `Tabella «${t.name}» (dati reali del file)` };
}

async function charts(job, { text, title, level, depth, lang, options, tables }) {
  const { ask, map } = runner(job);
  const sys = system(level, lang);
  const found = [];
  for (const [ti, t] of (tables || []).entries()) {
    job.progress(0.05, `Analizzo la tabella ${t.name}`);
    try {
      const spec = await ask(`t${ti}`, sys, `Tabella «${t.name}» con colonne: ${JSON.stringify(t.columns)}. Prime righe:\n` +
        t.rows.slice(0, 8).map((r) => r.join(' | ')).join('\n') +
        `\n\nProponi fino a 4 grafici utili per studiare questi dati. Tipi: ${CHART_TYPES.join(', ')}.\n` +
        '{"charts": [{"type": "bar", "title": "...", "x": "colonna", "y": ["colonna"], "agg": "none|sum|mean|count|max|min", "why": "cosa mostra"}]}', { json: true });
      for (const s of (spec.charts || []).slice(0, 4)) { const c = chartFromTable(t, s); if (c) found.push(c); }
    } catch (e) { if (isFatal(e)) throw e; job.failedBlocks = (job.failedBlocks || 0) + 1; }
  }
  const parts = chunks(text, job.settings.chunkTokens);
  const res = await map(parts, 'Ricerca dati', 0.15, 0.95, (ch, i) => ask(`c${i}`, sys,
    `${header(i + 1, parts.length, title)}\nCerca nel testo dati numerici confrontabili (percentuali, quantità, serie nel tempo, confronti) e sequenze di date ed eventi.\n` +
    'Crea grafici SOLO con numeri scritti nel testo: non stimare e non inventare valori.\n' +
    '{"charts": [{"type": "bar|line|pie|doughnut|radar|scatter", "title": "...", "labels": ["..."], "datasets": [{"label": "...", "data": [numeri]}], "source": "frase del testo", "why": "cosa insegna"}, ' +
    '{"type": "timeline", "title": "...", "events": [{"date": "...", "label": "..."}]}]}\nSe non ci sono dati adatti: {"charts": []}\n\n' +
    `<testo>\n${ch}\n</testo>`, { json: true }).catch((e) => { if (isFatal(e)) throw e; job.progress(null, `Un blocco non è riuscito (${e.message.slice(0, 80)}): continuo con gli altri`); job.failedBlocks = (job.failedBlocks || 0) + 1; return { charts: [] }; }));
  for (const r of res) for (const c of r?.charts || []) {
    if (c.type === 'timeline') { if ((c.events || []).length >= 2) found.push(c); continue; }
    if ((c.labels || []).length >= 2 && (c.datasets || []).length && c.datasets.every((d) => (d.data || []).every((v) => v === null || typeof v === 'number'))) found.push(c);
  }
  const seen = new Set();
  const list = found.filter((c) => { const k = (c.title || '').toLowerCase() + c.type; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, options.maxCharts || 16);
  const md = [`# Grafici — ${title}`, ''];
  if (!list.length) md.push('Nel materiale non ci sono dati numerici o date sufficienti per un grafico affidabile. Prova **Schema e mappa** per una mappa concettuale.');
  list.forEach((c, i) => {
    md.push(`## ${i + 1}. ${c.title || 'Grafico'}`, '', `<div class="chart" data-chart="${i}"></div>`, '');
    if (c.why) md.push(`*${c.why}*`, '');
    if (c.type === 'timeline') { md.push('| Data | Evento |', '|---|---|', ...c.events.map((e) => `| ${e.date} | ${e.label} |`)); }
    else {
      md.push('| Voce | ' + c.datasets.map((d) => d.label || '').join(' | ') + ' |', '|' + '---|'.repeat(c.datasets.length + 1));
      c.labels.slice(0, 60).forEach((l, li) => md.push(`| ${l} | ` + c.datasets.map((d) => d.data[li] ?? '').join(' | ') + ' |'));
    }
    if (c.source) md.push('', `> Fonte: ${c.source}`);
    md.push('');
  });
  return { title: `Grafici · ${title}`, content: md.join('\n') + '\n', data: { charts: list } };
}

/* ------------------------------------------------------------------ DOMANDE */
const QUIZ_COUNT = { essenziale: 10, standard: 20, dettagliato: 35, completo: 60 };
const QTYPES = { mc: 'scelta multipla (4 opzioni, una corretta)', tf: 'vero/falso', open: 'domanda aperta da interrogazione o esame', card: 'flashcard (fronte breve / retro)' };
const QLABEL = { mc: 'Scelta multipla', tf: 'Vero o falso', open: 'Aperta', card: 'Flashcard' };

async function quiz(job, { text, title, level, depth, lang, options }) {
  const { ask, map } = runner(job);
  const sys = system(level, lang);
  const types = (options.types || Object.keys(QTYPES)).filter((t) => QTYPES[t]);
  const total = +options.count || QUIZ_COUNT[depth] || 20;
  const theme = options.theme || '';
  const parts = chunks(text, job.settings.chunkTokens);
  const tot = parts.reduce((s, p) => s + tokens(p), 0);
  const res = await map(parts, 'Domande', 0.03, 0.97, (ch, i) => ask(`q${i}`, sys,
    `${header(i + 1, parts.length, title)}\n` + (theme ? `Fai domande SOLO sul tema «${theme}» (se la parte non ne parla, lista vuota). ` : '') +
    `Crea circa ${Math.max(2, Math.round(total * tokens(ch) / tot))} domande di verifica su questa parte, mescolando: ${types.map((t) => `${QTYPES[t]} [${t}]`).join(', ')}.\n` +
    'Copri concetti diversi, adatta la difficoltà al livello, includi domande di ragionamento e collegamento, non solo mnemoniche.\n' +
    '{"questions": [{"type": "mc|tf|open|card", "q": "...", "options": ["...", "...", "...", "..."], "answer": "indice 0-3 per mc | true/false per tf | testo per open e card", "explanation": "perché", "ref": "pagina o minuto se noto"}]}\n\n' +
    `<testo>\n${ch}\n</testo>`, { json: true, maxTokens: 6000 }).catch((e) => { if (isFatal(e)) throw e; job.progress(null, `Un blocco non è riuscito (${e.message.slice(0, 80)}): continuo con gli altri`); job.failedBlocks = (job.failedBlocks || 0) + 1; return { questions: [] }; }));
  const seen = new Set();
  const qs = res.flatMap((r) => r?.questions || []).filter((q) => {
    const k = String(q.q || '').toLowerCase().replace(/\W+/g, '').slice(0, 120);
    if (!k || seen.has(k) || !QTYPES[q.type]) return false;
    seen.add(k); return true;
  });
  const md = [`# Domande — ${title}${theme ? ` · tema: ${theme}` : ''}`, ''];
  const sol = ['', '---', '', '## Soluzioni', ''];
  qs.forEach((q, i) => {
    md.push(`**${i + 1}. [${QLABEL[q.type]}]** ${q.q}`);
    let ans = String(q.answer ?? '');
    if (q.type === 'mc') { (q.options || []).forEach((o, j) => md.push(`- ${'ABCD'[j] || j}) ${o}`)); ans = 'ABCD'[+q.answer] ?? ans; }
    if (q.type === 'tf') ans = /^(true|vero|1)$/i.test(ans) ? 'Vero' : 'Falso';
    md.push('');
    sol.push(`**${i + 1}.** ${ans}${q.explanation ? ` — ${q.explanation}` : ''}${q.ref ? ` *(rif. ${q.ref})*` : ''}`, '');
  });
  return { title: `Domande · ${title}`, content: [...md, ...sol].join('\n') + '\n', data: { questions: qs, theme } };
}

/* ------------------------------------------------------------------ TEMI */
async function findThemes(job, { text, title, level, lang }, from = 0.02, to = 0.9) {
  const { ask, map } = runner(job);
  const sys = system(level, lang);
  const parts = chunks(text, job.settings.chunkTokens);
  const res = await map(parts, 'Ricerca dei temi', from, from + (to - from) * 0.8, (ch, i) => ask(`th${i}`, sys,
    `${header(i + 1, parts.length, title)}\nElenca i temi trattati in questa parte.\n{"themes": [{"name": "nome breve", "description": "una riga"}]}\n\n<testo>\n${ch}\n</testo>`, { json: true }));
  const raw = res.flatMap((r) => r?.themes || []);
  if (parts.length === 1 && raw.length <= 12) return raw;
  const merged = raw.length > 150 ? { themes: raw.slice(0, 20) } : await ask('thm', sys, 'Unisci questi temi trovati nelle parti di un documento in un elenco finale senza doppioni, da 3 a 20 voci, nell\'ordine in cui compaiono, abbastanza ampie da diventare capitoli di studio.\n{"themes": [{"name": "...", "description": "..."}]}\n\n' +
    raw.map((t) => `- ${t.name}: ${t.description || ''}`).join('\n'), { json: true });
  return merged.themes?.length ? merged.themes : raw;
}
async function themes(job, args) {
  const ts = await findThemes(job, args);
  return { title: `Temi · ${args.title}`, content: `# Temi — ${args.title}\n\n` + ts.map((t) => `- **${t.name}** — ${t.description || ''}`).join('\n') + '\n', data: { themes: ts } };
}

/* ------------------------------------------------------------------ APPROFONDIMENTO */
async function deepdive(job, { text, title, level, depth, lang, options }) {
  const { ask, map, compress } = runner(job);
  const theme = (options.theme || '').trim();
  if (!theme) throw new Error('Scegli un tema da approfondire');
  const sys = system(level, lang);
  const parts = chunks(text, job.settings.chunkTokens);
  const res = await map(parts, 'Ricerca nel materiale', 0.03, 0.7, (ch, i) => ask(`d${i}`, sys,
    `${header(i + 1, parts.length, title)}\nEstrai TUTTO ciò che in questa parte riguarda il tema «${theme}», anche indirettamente: definizioni, spiegazioni, dati, esempi, cause, conseguenze, collegamenti, con il riferimento alla pagina o al minuto se presente. Riporta fedelmente.\nSe la parte non tocca il tema rispondi solo: NESSUNO\n\n<testo>\n${ch}\n</testo>`));
  const rel = res.filter((r) => r.trim() && !/^NESSUNO/i.test(r.trim()));
  if (!rel.length) return { title: `Approfondimento · ${theme}`, content: `# ${theme}\n\nIl materiale non tratta il tema «${theme}».\n`, data: {} };
  const material = await compress(rel, sys, `Condensa mantenendo tutto ciò che riguarda «${theme}».`, Math.min(job.settings.chunkTokens * 2, Math.floor(PROMPT_CHARS / CPT)), 0.7, 0.8, 'dd');
  job.progress(0.85, 'Scrivo l\'approfondimento');
  const ext = options.external ? 'Puoi aggiungere conoscenze generali affidabili NON presenti nel materiale solo in una sezione finale «Integrazioni (fuori dal materiale)», chiaramente separata.' : 'Usa esclusivamente il materiale fornito.';
  const body = await ask('dd-final', sys, `Scrivi un APPROFONDIMENTO completo sul tema «${theme}» basato sul materiale estratto da «${title}».\nLivello di dettaglio: ${(DEPTHS[depth] || DEPTHS.dettagliato)[2]}\n` +
    `Struttura: ## Definizione e inquadramento · ## Spiegazione dettagliata · ## Esempi e casi · ## Collegamenti con altri argomenti del materiale · ## Errori comuni e punti delicati · ## Domande per verificare. ${ext}\n\n<materiale>\n${material}\n</materiale>`, { maxTokens: 8000 });
  return { title: `Approfondimento · ${theme}`, content: `# Approfondimento: ${theme}\n\n${body.trim()}\n`, data: { theme, partsWithTheme: rel.length, parts: parts.length } };
}

/* ------------------------------------------------------------------ EVIDENZIA (il testo non cambia) */
export const HL_KINDS = { key: 'Frase chiave', def: 'Definizione', term: 'Parola chiave', link: 'Collegamento logico' };
const PRIORITY = { key: 3, def: 3, term: 2, link: 1 };
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function findSpans(text, items) {
  const spans = [];
  for (const it of items) {
    const snip = String(it.t || '').trim();
    const k = it.k;
    if (!PRIORITY[k] || snip.length < 2) continue;
    const words = snip.split(/\s+/).map(reEsc);
    let src = words.join('(?:-?\\s+|\\s*-\\s*\\n\\s*)');
    if (k === 'term' && words.length <= 3) src = `(?<![\\p{L}\\p{N}])${src}(?![\\p{L}\\p{N}])`;
    let m;
    try { m = new RegExp(src, 'u').exec(text); } catch { continue; }
    if (m) spans.push([m.index, m.index + m[0].length, k]);
  }
  return spans;
}
const BREAK = /\n\s*\n|\[Pagina \d+\]/g;
export function splitOnParagraphs(text, spans) {
  const out = [];
  for (const [s, e, k] of spans) {
    let cur = s;
    BREAK.lastIndex = s;
    let m;
    while ((m = BREAK.exec(text)) && m.index < e) { out.push([cur, m.index, k]); cur = m.index + m[0].length; }
    out.push([cur, e, k]);
  }
  return out.map(([s, e, k]) => {
    const seg = text.slice(s, e);
    const a = s + (seg.length - seg.trimStart().length), b = e - (seg.length - seg.trimEnd().length);
    return [a, b, k];
  }).filter(([a, b]) => b - a > 1);
}
export function resolveSpans(spans) {
  const sorted = [...spans].sort((x, y) => PRIORITY[y[2]] - PRIORITY[x[2]] || (y[1] - y[0]) - (x[1] - x[0]));
  const ok = [];
  for (const s of sorted) {
    const conflict = ok.some((a) => {
      const disjoint = s[1] <= a[0] || s[0] >= a[1];
      const nested = (a[0] <= s[0] && s[1] <= a[1]) || (s[0] <= a[0] && a[1] <= s[1]);
      return !(disjoint || nested) || (nested && a[2] === s[2]);
    });
    if (!conflict) ok.push(s);
  }
  return ok.sort((x, y) => x[0] - y[0]);
}
const OPEN = { key: '<mark class="hl-key">', def: '<mark class="hl-def">', term: '<strong>', link: '<u class="hl-link">' };
const CLOSE = { key: '</mark>', def: '</mark>', term: '</strong>', link: '</u>' };
const mdEsc = (t) => t.replace(/([\\`*_<])/g, '\\$1').replace(/^(\s*)([#>|])/gm, '$1\\$2');

/** Inserisce solo i segni: il resto del testo resta identico. */
export function applyMarkup(text, spans) {
  const sp = resolveSpans(splitOnParagraphs(text, spans));
  const opens = new Map(), closes = new Map();
  for (const s of sp) { (opens.get(s[0]) || opens.set(s[0], []).get(s[0])).push(s); (closes.get(s[1]) || closes.set(s[1], []).get(s[1])).push(s); }
  const pos = [...new Set([0, text.length, ...opens.keys(), ...closes.keys()])].sort((a, b) => a - b);
  let out = '';
  pos.forEach((p, i) => {
    for (const s of (closes.get(p) || []).sort((a, b) => b[0] - a[0])) out += CLOSE[s[2]];
    for (const s of (opens.get(p) || []).sort((a, b) => b[1] - a[1])) out += OPEN[s[2]];
    if (i + 1 < pos.length) out += mdEsc(text.slice(p, pos[i + 1]));
  });
  return out.replace(/\[Pagina (\d+)\]/g, '\n\n*— Pagina $1 —*\n\n').replace(/\n{3,}/g, '\n\n').trim();
}
export const thread = (text, spans) => resolveSpans(splitOnParagraphs(text, spans)).filter((s) => s[2] === 'key' || s[2] === 'def')
  .map((s) => text.slice(s[0], s[1]).replace(/\s+/g, ' ').trim()).filter((t) => t.split(' ').length >= 3).map((t) => '- ' + t).join('\n');

async function highlight(job, { text, title, level, lang, options }) {
  const { ask, map } = runner(job);
  const density = options.density || 'medio';
  const kinds = options.kinds?.length ? options.kinds : Object.keys(HL_KINDS);
  const sys = system(level, lang) + '\nIl tuo compito è EVIDENZIARE, non riscrivere: copia i frammenti dal testo carattere per carattere.';
  const desc = { key: '"key" = frase o parte di frase chiave con senso compiuto', def: '"def" = definizione di un concetto', term: '"term" = parola o termine chiave (1-4 parole)', link: '"link" = connettivo che regge il ragionamento (es. "di conseguenza", "a causa di")' };
  const pieces = exactChunks(text, job.settings.highlightTokens || 2500);
  job.progress(0.02, `Testo diviso in ${pieces.length} blocchi`);
  const res = await map(pieces, 'Evidenziazione', 0.04, 0.97, ([, ch], i) => ask(`h${i}`, sys,
    `${header(i + 1, pieces.length, title)}\nScegli cosa evidenziare in questo testo per studiarlo. Quantità: ${DENSITY[density]}.\n` +
    'REGOLA FONDAMENTALE: leggendo in ordine SOLO le frasi "key" e "def" si deve ottenere un discorso sensato che segua il filo logico del testo, come farebbe uno studente bravo con l\'evidenziatore.\n' +
    `Tipi: ${kinds.map((k) => desc[k]).join('; ')}.\nOgni frammento "t" deve essere copiato ESATTAMENTE dal testo (stesse parole e punteggiatura), senza riassumere né correggere.\n` +
    '{"items": [{"t": "frammento esatto", "k": "key"}]}\n\n' + `<testo>\n${ch}\n</testo>`, { json: true, maxTokens: 5000 })
    .catch((e) => { if (isFatal(e)) throw e; job.progress(null, `Un blocco non è riuscito (${e.message.slice(0, 80)}): continuo con gli altri`); job.failedBlocks = (job.failedBlocks || 0) + 1; return { items: [] }; }));
  const spans = [], items = [];
  let missed = 0;
  pieces.forEach(([off, ch], i) => {
    const its = (res[i]?.items || []).filter((x) => kinds.includes(x.k));
    const found = findSpans(ch, its);
    missed += its.length - found.length;
    spans.push(...found.map(([s, e, k]) => [s + off, e + off, k]));
    items.push(...its);
  });
  const legend = '> <mark class="hl-key">Frase chiave</mark> · <mark class="hl-def">Definizione</mark> · **Parola chiave** · <u class="hl-link">Collegamento logico</u>';
  let content = `# ${title} — evidenziato\n\n${legend}\n\n${applyMarkup(text, spans)}\n`;
  const th = thread(text, spans);
  if (options.thread !== false && th) content += `\n---\n\n## Filo logico (solo le frasi evidenziate, in ordine)\n\n${th}\n`;
  const terms = [...new Set(spans.filter((s) => s[2] === 'term').map((s) => text.slice(s[0], s[1]).replace(/\s+/g, ' ').trim()))].slice(0, 60);
  return { title: `Evidenziato · ${title}`, content, data: { spans, items, terms, density, notFound: missed, blocks: pieces.length } };
}

/* ------------------------------------------------------------------ DIVIDI PER ARGOMENTI */
async function split(job, args) {
  const { ask, map } = runner(job);
  const ts = await findThemes(job, args, 0.02, 0.4);
  if (!ts.length) throw new Error('Non ho trovato argomenti distinti');
  const sys = system(args.level, args.lang);
  const units = exactChunks(args.text, 700);
  const batches = [];
  for (let i = 0; i < units.length; i += 8) batches.push(units.slice(i, i + 8));
  const list = ts.map((t, i) => `${i}: ${t.name} — ${t.description || ''}`).join('\n');
  const res = await map(batches, 'Assegnazione ai temi', 0.4, 0.97, (b, bi) => ask(`s${bi}`, sys,
    `Temi:\n${list}\n\nPer ciascun blocco indica il numero del tema principale.\n{"labels": [numero_tema_per_ogni_blocco_in_ordine]}\n\n` +
    b.map(([, u], j) => `<blocco n=${j}>\n${u}\n</blocco>`).join('\n\n'), { json: true }));
  const sections = new Map();
  batches.forEach((b, bi) => b.forEach(([, u], j) => {
    let t = parseInt(res[bi]?.labels?.[j], 10);
    if (!(t >= 0 && t < ts.length)) t = 0;
    if (!sections.has(t)) sections.set(t, []);
    sections.get(t).push(u.trim());
  }));
  const out = [...sections.entries()].sort((a, b) => a[0] - b[0]).map(([t, parts]) => ({ theme: ts[t].name, description: ts[t].description || '', text: parts.join('\n\n') }));
  const content = `# ${args.title} — diviso per argomenti\n\n` + out.map((s) => `## ${s.theme}\n\n*${s.description}*\n\n${mdEsc(s.text)}\n`).join('\n');
  return { title: `Argomenti · ${args.title}`, content, data: { themes: ts, sections: out } };
}

/* ------------------------------------------------------------------ CORREGGI ERRORI */
const PROOF_TYPES = 'ortografia, grammatica, sintassi, punteggiatura, lessico, logica';
async function proofread(job, { text, title, level, lang, options }) {
  const { ask, map } = runner(job);
  const onlyReport = options.mode === 'segnala';
  const sys = system(level, lang) + '\nOra fai il correttore di bozze: correggi SOLO gli errori, non cambiare contenuto, ordine, stile o lunghezza. Non riassumere e non aggiungere informazioni.';
  const parts = chunks(text, Math.min(job.settings.chunkTokens, 3500));
  const res = await map(parts, 'Correzione', 0.03, 0.97, (ch, i) => ask(`pr${i}`, sys,
    `${header(i + 1, parts.length, title)}\nControlla questa parte e trova gli errori di ${PROOF_TYPES}.\n` +
    'Rispondi esattamente con queste sezioni:\n' +
    (onlyReport ? '' : '=== TESTO ===\n(il testo completo corretto; racchiudi OGNI parola o frase che hai cambiato tra <mark class="hl-def"> e </mark>; se non ci sono errori ricopialo identico)\n') +
    '=== CORREZIONI ===\n| Prima | Dopo | Tipo | Perché |\n|---|---|---|---|\n(una riga per errore; se non ce ne sono scrivi solo: Nessuna)\n' +
    '=== LOGICA ===\n(elenco puntato di frasi contraddittorie, ragionamenti che non tornano o affermazioni che sembrano sbagliate, SENZA correggerle; se non ce ne sono scrivi: Nessuna)\n\n' +
    `<testo>\n${ch}\n</testo>`, { maxTokens: 8000 }));
  const fixed = [], rows = [], logic = [];
  const section = (r, name) => (r.split(new RegExp(`===\\s*${name}\\s*===`))[1] || '').split(/===\s*[A-Z]+\s*===/)[0].trim();
  res.forEach((r, i) => {
    const t = section(r, 'TESTO');
    if (!onlyReport) fixed.push(t || parts[i]);
    for (const line of section(r, 'CORREZIONI').split('\n')) {
      if (/^\s*\|/.test(line) && !/^\s*\|\s*-{2,}/.test(line) && !/^\s*\|\s*Prima\s*\|/i.test(line)) rows.push(line.trim());
    }
    const l = section(r, 'LOGICA');
    if (l && !/^nessun/i.test(l)) logic.push(...l.split('\n').filter((x) => x.trim()));
  });
  let content = `# Correzione — ${title}\n\n`;
  if (!onlyReport) content += '> Le parti corrette sono <mark class="hl-def">evidenziate in verde</mark>.\n\n' + fixed.join('\n\n') + '\n\n---\n\n';
  content += `## Errori trovati (${rows.length})\n\n` + (rows.length ? '| Prima | Dopo | Tipo | Perché |\n|---|---|---|---|\n' + rows.join('\n') : 'Nessun errore trovato.') + '\n\n';
  content += '## Logica e coerenza\n\n' + (logic.length ? logic.map((l) => (/^\s*[-*]/.test(l) ? l : '- ' + l)).join('\n') : 'Nessun problema di logica trovato.') + '\n';
  return { title: `Correzione · ${title}`, content, data: { errors: rows.length, logic: logic.length, mode: onlyReport ? 'segnala' : 'correggi' } };
}

export async function suggestSubject(bridge, text, subjects) {
  const raw = await bridge.chat({ system: 'Classifichi materiale di studio. Rispondi SOLO con JSON.', json: true, maxTokens: 300,
    prompt: `Materie esistenti: ${JSON.stringify(subjects)}.\nA quale materia appartiene questo materiale? Se nessuna è adatta proponine una nuova (nome scolastico o universitario standard). Suggerisci anche l'argomento e il livello (elementari|medie|superiori|universita|specialistico).\n{"subject": "...", "topic": "...", "level": "..."}\n\n${text.slice(0, 6000)}` });
  return parseJson(raw);
}

export const KINDS = {
  summary: ['Riassunto', summary], outline: ['Schema e mappa', outline], highlight: ['Evidenziato', highlight],
  quiz: ['Domande', quiz], deepdive: ['Approfondimento', deepdive], charts: ['Grafici', charts],
  split: ['Argomenti', split], themes: ['Temi', themes], proofread: ['Correggi errori', proofread],
};
