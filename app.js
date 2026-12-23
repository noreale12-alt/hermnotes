// Herm Notes – interfaccia e flusso di lavoro.
import * as store from './store.js';
import { toHtml, toDocx, plain } from './md.js';
import { extractFile, extractUrl, MediaFileError, hashText } from './extract.js';
import { makeBridge, KINDS, LEVELS, DEPTHS, HL_KINDS, suggestSubject, BridgeError } from './ai.js';
import { mindmapPages, chartSvg, svgToPng } from './visuals.js';
import { pdfViewer, highlightedPdf, canMapPdf } from './pdfview.js';
import * as LS from './lscompat.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const wide = () => matchMedia('(min-width: 1000px)').matches;

/* ------------------------------------------------------------------ registro dettagliato */
const APP_VERSION = '1.0.0';
const LOG_KEY = 'hermnotes-log';
const LOG_MAX = 1500;
let logLines = [];
try { logLines = JSON.parse(localStorage.getItem(LOG_KEY) || '[]'); } catch {}
function fmtPart(p) {
  if (p instanceof Error || (p && p.stack && p.message)) {
    const stack = String(p.stack || '').split('\n').filter((l) => /at |@/.test(l)).slice(0, 6).map((l) => '      ' + l.trim()).join('\n');
    return `${p.name || 'Errore'}: ${p.message}${p.cause ? ` (causa: ${p.cause})` : ''}${stack ? '\n' + stack : ''}`;
  }
  if (typeof p === 'object' && p !== null) { try { return JSON.stringify(p).slice(0, 2000); } catch { return String(p); } }
  return String(p);
}
function log(level, ...parts) {
  const d = new Date();
  const time = d.toLocaleDateString('it-IT') + ' ' + d.toLocaleTimeString('it-IT') + '.' + String(d.getMilliseconds()).padStart(3, '0');
  const line = `${time} [${level}] ${parts.map(fmtPart).join(' ')}`;
  logLines.push(line);
  if (logLines.length > LOG_MAX) logLines = logLines.slice(-LOG_MAX);
  try { localStorage.setItem(LOG_KEY, JSON.stringify(logLines)); } catch { logLines = logLines.slice(-300); try { localStorage.setItem(LOG_KEY, JSON.stringify(logLines)); } catch {} }
  (level === 'ERRORE' ? console.error : level === 'avviso' ? console.warn : console.log)('[Herm Notes]', line);
}
const logInfo = (...p) => log('info', ...p);
const logWarn = (...p) => log('avviso', ...p);
const logError = (...p) => log('ERRORE', ...p);
addEventListener('error', (e) => logError('Errore pagina:', e.error || e.message, `${e.filename || ''}:${e.lineno || ''}:${e.colno || ''}`));
addEventListener('unhandledrejection', (e) => logError('Promessa non gestita:', e.reason));
addEventListener('online', () => logInfo('Connessione: tornata online'));
addEventListener('offline', () => logWarn('Connessione: offline'));

/** Intestazione del registro: tutto ciò che serve per capire un problema (mai le chiavi). */
async function deviceReport() {
  let storage = 'non disponibile';
  try { const { usage, quota } = await navigator.storage.estimate(); storage = `${(usage / 1048576).toFixed(1)} MB usati su ${(quota / 1048576).toFixed(0)} MB`; } catch {}
  let persisted = '?';
  try { persisted = (await navigator.storage.persisted()) ? 'sì' : 'no'; } catch {}
  let counts = '';
  try { counts = `materie ${state.subjects.length}, schede ${state.topics.length}, materiali ${state.docs.length}, risultati ${(await store.all('outputs')).length}`; } catch {}
  const host = (u) => { try { return new URL(u).host; } catch { return u ? 'indirizzo non valido' : 'non impostato'; } };
  const conn = navigator.connection ? `${navigator.connection.effectiveType || ''} ${navigator.connection.downlink || ''}Mbps` : '';
  return [
    `===== Herm Notes ${APP_VERSION} · registro del ${new Date().toLocaleString('it-IT')} =====`,
    `Browser: ${navigator.userAgent}`,
    `Lingua: ${navigator.language} · Fuso: ${Intl.DateTimeFormat().resolvedOptions().timeZone}`,
    `Schermo: ${screen.width}×${screen.height} · finestra ${innerWidth}×${innerHeight} · densità ${devicePixelRatio} · ${matchMedia('(orientation: portrait)').matches ? 'verticale' : 'orizzontale'} · ${matchMedia('(display-mode: standalone)').matches ? 'app installata' : 'nel browser'}`,
    `Rete: ${navigator.onLine ? 'online' : 'OFFLINE'} ${conn} · Memoria dispositivo: ${navigator.deviceMemory || '?'} GB · Processori: ${navigator.hardwareConcurrency || '?'}`,
    `Archivio: ${storage} · protetto dalla pulizia: ${persisted} · ${counts}`,
    `Ponte AI: ${host(settings.bridgeUrl)} · chiave ponte ${settings.bridgeKey ? 'impostata' : 'MANCANTE'} · chiavi personali: Mistral ${settings.mistralKey ? 'sì' : 'no'}, Groq ${settings.groqKey ? 'sì' : 'no'}, OpenRouter ${settings.openrouterKey ? 'sì' : 'no'}`,
    `Elaborazione: blocchi ${settings.chunkTokens} token · richieste contemporanee ${settings.parallel} · Loadscribe: ${host(settings.lsUrl)}`,
    `Funzioni del browser: DecompressionStream ${'DecompressionStream' in window ? 'sì' : 'no'} · IndexedDB ${'indexedDB' in window ? 'sì' : 'no'} · Service worker ${navigator.serviceWorker?.controller ? 'attivo' : 'non attivo'} · Condivisione ${navigator.share ? 'sì' : 'no'}`,
    '='.repeat(60),
  ].join('\n');
}
async function fullLog() { return (await deviceReport()) + '\n' + (logLines.join('\n') || 'Nessun evento registrato.'); }
async function copyLog() {
  const text = await fullLog();
  try { await navigator.clipboard.writeText(text); toast('Registro copiato: incollalo dove ti serve'); }
  catch {
    $('#logBox').textContent = text; openSheet('logSheet');
    const r = document.createRange(); r.selectNodeContents($('#logBox')); const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    toast('Tieni premuto sul testo selezionato e scegli Copia', 5000);
  }
}

/* ------------------------------------------------------------------ impostazioni */
const DEFAULTS = {
  bridgeUrl: '', bridgeKey: '', mistralKey: '', groqKey: '', openrouterKey: '', lsUrl: new URL('../loadscribe/', location.href).href,
  chunkTokens: 5000, parallel: 2, outLimit: 6000, level: 'superiori', depth: 'standard', lang: 'it',
};
let settings = { ...DEFAULTS };
try { settings = { ...DEFAULTS, ...JSON.parse(localStorage.getItem('hermnotes') || '{}') }; } catch {}
const saveSettings = () => { try { localStorage.setItem('hermnotes', JSON.stringify(settings)); } catch {} };
const bridge = makeBridge(() => ({ ...settings, highlightTokens: 2500, onLog: (level, ...p) => log(level, ...p) }));

/* ------------------------------------------------------------------ stato */
const state = { subjects: [], topics: [], docs: [], filter: { type: 'all' }, sel: new Set(), docIds: [], doc: null, out: null, kind: 'summary', history: [] };
const COLORS = ['#7d97b5', '#8fb8b0', '#a8a6cf', '#9fb4c9', '#b7a7c9', '#86aebb', '#a5b3a0', '#b4a493'];
const TYPE = { pdf: 'PDF', docx: 'Word', pptx: 'Slide', odt: 'Documento', odp: 'Slide', epub: 'Libro', sheet: 'Tabella', image: 'Immagine', web: 'Web', text: 'Testo', trascrizione: 'Trascrizione', sezione: 'Sezione' };
const KIND_INFO = {
  summary: ['📝', 'Legge tutto il materiale a blocchi (nessuna pagina saltata) e unisce i riassunti. Con «Completo» non si perde nulla di studiabile.'],
  outline: ['🧠', 'Schema gerarchico con parole chiave, cause → effetti, tabelle di confronto e una mappa concettuale.'],
  highlight: ['🖍️', 'Il testo NON viene riscritto: si evidenziano frasi chiave, definizioni, parole chiave e collegamenti. Lette in fila, le frasi evidenziate seguono il filo logico. Sui PDF puoi scaricare l\'originale evidenziato.'],
  quiz: ['❓', 'Domande a scelta multipla, vero/falso, aperte e flashcard su tutto il materiale o su un solo tema, poi ti alleni.'],
  deepdive: ['🔎', 'Raccoglie da tutto il materiale ciò che riguarda un tema e lo sviluppa in un approfondimento.'],
  charts: ['📊', 'Grafici solo con dati reali: dalle tabelle e dai numeri e date presenti nel testo, niente valori inventati.'],
  split: ['🗂️', 'Divide il testo originale per argomento e, se vuoi, crea una scheda per ciascuno.'],
  themes: ['🏷️', 'Elenca gli argomenti trattati: utile per approfondimenti e domande mirate.'],
  proofread: ['✍️', 'Trova gli errori di ortografia, grammatica, sintassi, punteggiatura e logica. Può riscrivere il testo corretto (con le correzioni evidenziate) o solo segnalarli, con una tabella che spiega ogni errore.'],
};

/* ------------------------------------------------------------------ messaggi */
let toastT;
function toast(msg, ms = 3200) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms);
}
function fail(msg, e) { logError(msg, e || ''); toast(msg, 6000); }

/* ------------------------------------------------------------------ navigazione */
function show(id, push = true) {
  const cur = $('.screen.active')?.id;
  if (push && cur && cur !== id) state.history.push(cur);
  $$('.screen').forEach((s) => s.classList.toggle('active', s.id === id));
  $$('.nav[data-nav]').forEach((n) => n.classList.toggle('active', n.dataset.nav === id || (id !== 'subjects' && id !== 'settings' && n.dataset.nav === 'library')));
  closeSheets(); $('#tree').classList.remove('open');
  scrollTo({ top: 0 });
  if (id === 'library') renderLibrary();
  if (id === 'subjects') renderSubjects();
  if (id === 'settings') renderSettings();
}
$$('[data-nav]').forEach((b) => b.addEventListener('click', () => { state.history = []; show(b.dataset.nav, false); }));
$$('[data-back]').forEach((b) => b.addEventListener('click', goBack));
function goBack() {
  const prev = state.history.pop();
  if (prev === 'doc' && state.docIds.length) openDocs(state.docIds, false);
  else show(prev || 'library', false);
}
$('#brand').addEventListener('click', (e) => { e.preventDefault(); setFilter({ type: 'all' }); });
$('#treeBtn').addEventListener('click', () => $('#tree').classList.toggle('open'));

function openSheet(id) {
  $$('.sheet.show').forEach((s) => s.classList.remove('show'));
  $('#scrim').classList.add('show'); $('#' + id).classList.add('show');
}
function closeSheets() { $$('.sheet.show').forEach((s) => s.classList.remove('show')); $('#scrim').classList.remove('show'); }
document.addEventListener('click', (e) => {
  const o = e.target.closest('[data-open-sheet]');
  if (o) {
    if (o.dataset.openSheet === 'addSheet') prepareAddSheet();
    if (o.dataset.openSheet === 'textSheet') { editingTextDoc = null; $('#textSheet h3').textContent = 'Incolla testo'; $('#addPaste').textContent = 'Aggiungi'; }
    openSheet(o.dataset.openSheet);
  }
  if (e.target.closest('[data-close]') || e.target.id === 'scrim') closeSheets();
  if (e.target.closest('[data-open="settings"]')) show('settings');
});
addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheets(); });

/* ------------------------------------------------------------------ dati */
async function loadAll() {
  [state.subjects, state.topics, state.docs] = await Promise.all([store.all('subjects'), store.all('topics'), store.all('docs')]);
  state.subjects.sort((a, b) => a.name.localeCompare(b.name, 'it'));
  state.topics.sort((a, b) => a.name.localeCompare(b.name, 'it'));
  state.docs.sort((a, b) => b.createdAt - a.createdAt);
  renderTree();
}
const subjectOf = (id) => state.subjects.find((s) => s.id === id);
const topicOf = (id) => state.topics.find((t) => t.id === id);
const docsIn = (f) => state.docs.filter((d) => f.type === 'all' ? true : f.type === 'unsorted' ? !d.subjectId : f.type === 'subject' ? d.subjectId === f.id : d.topicId === f.id);

function fillSubjectSelects(subSel, topSel, subjectId, topicId) {
  subSel.innerHTML = '<option value="">— nessuna —</option>' + state.subjects.map((s) => `<option value="${s.id}" ${s.id === subjectId ? 'selected' : ''}>${esc(s.name)}</option>`).join('') + '<option value="__new">+ Nuova materia…</option>';
  const topics = () => {
    const list = state.topics.filter((t) => t.subjectId === subSel.value);
    topSel.innerHTML = '<option value="">— nessuna —</option>' + list.map((t) => `<option value="${t.id}" ${t.id === topicId ? 'selected' : ''}>${esc(t.name)}</option>`).join('') + (subSel.value ? '<option value="__new">+ Nuova scheda…</option>' : '');
  };
  topics();
  subSel.onchange = async () => {
    if (subSel.value === '__new') {
      const name = prompt('Nome della nuova materia:');
      if (!name) { subSel.value = ''; topics(); return; }
      const s = { id: store.uid(), name: name.trim(), color: COLORS[state.subjects.length % COLORS.length], level: settings.level, createdAt: Date.now() };
      await store.put('subjects', s); await loadAll();
      fillSubjectSelects(subSel, topSel, s.id, null);
    } else topics();
    subSel.dispatchEvent(new Event('picked'));
  };
  topSel.onchange = async () => {
    if (topSel.value === '__new') {
      const name = prompt('Nome della nuova scheda (argomento):');
      if (!name) { topSel.value = ''; return; }
      const t = { id: store.uid(), subjectId: subSel.value, name: name.trim(), createdAt: Date.now() };
      await store.put('topics', t); await loadAll();
      fillSubjectSelects(subSel, topSel, subSel.value, t.id);
    }
    topSel.dispatchEvent(new Event('picked'));
  };
}

/* ------------------------------------------------------------------ materie (elenco laterale e chip) */
function renderTree() {
  const count = (f) => docsIn(f).length;
  const f = state.filter;
  const act = (t, id) => (f.type === t && (id === undefined || f.id === id) ? 'active' : '');
  $('#treeList').innerHTML =
    `<button class="tree-item ${act('all')}" data-f="all"><svg><use href="#i-books"/></svg>Tutti i materiali<span class="n">${count({ type: 'all' })}</span></button>` +
    `<button class="tree-item ${act('unsorted')}" data-f="unsorted"><svg><use href="#i-cloud"/></svg>Da organizzare<span class="n">${count({ type: 'unsorted' })}</span></button>` +
    state.subjects.map((s) => `<button class="tree-item ${act('subject', s.id)}" data-f="subject" data-id="${s.id}"><span class="dot" style="background:${s.color}"></span>${esc(s.name)}<span class="n">${count({ type: 'subject', id: s.id })}</span></button>
      <div class="tree-sub">${state.topics.filter((t) => t.subjectId === s.id).map((t) => `<button class="tree-item ${act('topic', t.id)}" data-f="topic" data-id="${t.id}">${esc(t.name)}<span class="n">${count({ type: 'topic', id: t.id })}</span></button>`).join('')}</div>`).join('');
  $$('#treeList [data-f]').forEach((b) => b.addEventListener('click', () => setFilter({ type: b.dataset.f, id: b.dataset.id })));
}
$('#treeAdd').addEventListener('click', () => editSubject(null));
function setFilter(f) { state.filter = f; state.sel.clear(); state.history = []; show('library', false); renderTree(); }

/* ------------------------------------------------------------------ libreria */
function renderLibrary() {
  const f = state.filter;
  const s = f.type === 'subject' ? subjectOf(f.id) : f.type === 'topic' ? subjectOf(topicOf(f.id)?.subjectId) : null;
  $('#libTitle').textContent = f.type === 'all' ? 'Tutti i materiali' : f.type === 'unsorted' ? 'Da organizzare' : f.type === 'subject' ? s?.name : `${s?.name || ''} › ${topicOf(f.id)?.name || ''}`;
  const docs = docsIn(f);
  $('#libSub').textContent = docs.length ? `${docs.length} ${docs.length === 1 ? 'materiale' : 'materiali'}` : '';
  const chips = [{ type: 'all', label: 'Tutti' }, ...state.subjects.map((x) => ({ type: 'subject', id: x.id, label: x.name, color: x.color }))];
  if (f.type === 'subject' || f.type === 'topic') {
    const sid = f.type === 'subject' ? f.id : topicOf(f.id)?.subjectId;
    chips.push(...state.topics.filter((t) => t.subjectId === sid).map((t) => ({ type: 'topic', id: t.id, label: '› ' + t.name })));
  }
  $('#subjectChips').innerHTML = state.subjects.length ? chips.map((c) => `<button class="chip ${f.type === c.type && (f.id === c.id) ? 'active' : ''}" data-t="${c.type}" data-id="${c.id || ''}">${c.color ? `<span class="dot" style="display:inline-block;background:${c.color};margin-right:6px;vertical-align:-1px"></span>` : ''}${esc(c.label)}</button>`).join('') : '';
  $$('#subjectChips .chip').forEach((b) => b.addEventListener('click', () => setFilter({ type: b.dataset.t, id: b.dataset.id || undefined })));
  $('#libEmpty').classList.toggle('hidden', docs.length > 0 || f.type !== 'all');
  renderDocCards(docs);
  const studyAll = $('#studyAll');
  studyAll.classList.toggle('hidden', !(state.sel.size > 1 || ((f.type === 'subject' || f.type === 'topic') && docs.length > 1)));
  studyAll.textContent = state.sel.size > 1 ? `Studia insieme i ${state.sel.size} selezionati` : 'Studia tutto insieme';
  studyAll.onclick = () => openDocs(state.sel.size > 1 ? [...state.sel] : docs.map((d) => d.id));
}
const chars = (n) => n < 1000 ? `${n} caratteri` : n < 1e6 ? `${(n / 1000).toFixed(n < 10000 ? 1 : 0).replace('.', ',')} mila caratteri` : `${(n / 1e6).toFixed(1).replace('.', ',')} milioni di caratteri`;
function renderDocCards(docs) {
  $('#docList').innerHTML = docs.map((d) => {
    const s = subjectOf(d.subjectId), t = topicOf(d.topicId);
    const bits = [TYPE[d.type] || d.type, d.meta?.pages ? `${d.meta.pages} pag.` : '', d.meta?.durationSec ? `${Math.max(1, Math.round(d.meta.durationSec / 60))} min` : '', chars((d.text || '').length)].filter(Boolean);
    return `<div class="doc-card" style="--c:${s?.color || 'var(--sky)'}" data-id="${d.id}" role="button" tabindex="0">
      <input type="checkbox" class="sel" ${state.sel.has(d.id) ? 'checked' : ''} aria-label="Seleziona">
      <span class="type">${esc(bits[0])}</span><h3>${esc(d.title)}</h3>
      <p class="muted">${esc(bits.slice(1).join(' · '))}${s ? ` · ${esc(s.name)}${t ? ' › ' + esc(t.name) : ''}` : ''}</p></div>`;
  }).join('');
  $$('#docList .doc-card').forEach((el) => {
    $('.sel', el).addEventListener('click', (e) => { e.stopPropagation(); e.target.checked ? state.sel.add(el.dataset.id) : state.sel.delete(el.dataset.id); renderLibrary(); });
    el.addEventListener('click', () => openDocs([el.dataset.id]));
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter') openDocs([el.dataset.id]); });
  });
}

/* ------------------------------------------------------------------ ricerca */
let searchT;
$('#search').addEventListener('input', (e) => {
  clearTimeout(searchT);
  const q = e.target.value.trim().toLowerCase();
  searchT = setTimeout(async () => {
    if (q.length < 2) { renderLibrary(); return; }
    show('library', false);
    const outs = await store.all('outputs');
    const docs = state.docs.filter((d) => d.title.toLowerCase().includes(q) || (d.text || '').toLowerCase().includes(q));
    const os = outs.filter((o) => o.title.toLowerCase().includes(q) || o.content.toLowerCase().includes(q)).slice(0, 20);
    $('#libTitle').textContent = `Risultati per «${e.target.value.trim()}»`;
    $('#libSub').textContent = `${docs.length} materiali · ${os.length} appunti`;
    renderDocCards(docs);
    if (os.length) {
      $('#docList').insertAdjacentHTML('afterbegin', `<div class="card" style="grid-column:1/-1;margin:0"><h2>Negli appunti</h2><div class="list">${os.map((o) => `<button class="list-item" data-o="${o.id}"><div class="grow"><b>${esc(o.title)}</b><span class="sub">${esc(KINDS[o.kind]?.[0] || '')}</span></div></button>`).join('')}</div></div>`);
      $$('#docList [data-o]').forEach((b) => b.addEventListener('click', () => openOutput(b.dataset.o)));
    }
    $('#libEmpty').classList.add('hidden');
  }, 250);
});

/* ------------------------------------------------------------------ materie (schermata) */
function renderSubjects() {
  $('#subjectCards').innerHTML = state.subjects.length ? state.subjects.map((s) => {
    const tps = state.topics.filter((t) => t.subjectId === s.id);
    return `<div class="doc-card subject-card" style="--c:${s.color}">
      <span class="type">${esc(LEVELS[s.level]?.[0] || '')}</span><h3>${esc(s.name)}</h3>
      <p class="muted">${docsIn({ type: 'subject', id: s.id }).length} materiali · ${tps.length} schede</p>
      <div class="topics">${tps.map((t) => `<button class="chip" data-topic="${t.id}">${esc(t.name)}</button>`).join('')}<button class="chip" data-addtopic="${s.id}">+ scheda</button></div>
      <div class="row wrap" style="margin-top:12px"><button class="btn small" data-opensub="${s.id}">Apri</button><button class="btn small ghost" data-editsub="${s.id}">Modifica</button></div></div>`;
  }).join('') : '<div class="empty"><h2>Nessuna materia</h2><p>Crea una materia (es. Storia, Anatomia, Diritto privato) e dentro le schede per argomento.</p></div>';
  $$('[data-opensub]').forEach((b) => b.addEventListener('click', () => setFilter({ type: 'subject', id: b.dataset.opensub })));
  $$('[data-editsub]').forEach((b) => b.addEventListener('click', () => editSubject(b.dataset.editsub)));
  $$('[data-topic]').forEach((b) => {
    b.addEventListener('click', () => setFilter({ type: 'topic', id: b.dataset.topic }));
    b.addEventListener('contextmenu', async (e) => {
      e.preventDefault();
      const t = topicOf(b.dataset.topic);
      const a = prompt(`Scheda «${t.name}»: nuovo nome, oppure ELIMINA`, t.name);
      if (!a) return;
      if (a === 'ELIMINA') { for (const d of docsIn({ type: 'topic', id: t.id })) await store.put('docs', { ...d, topicId: null }); await store.del('topics', t.id); }
      else await store.put('topics', { ...t, name: a.trim() });
      await loadAll(); renderSubjects();
    });
  });
  $$('[data-addtopic]').forEach((b) => b.addEventListener('click', async () => {
    const name = prompt('Nome della scheda (argomento):');
    if (!name) return;
    await store.put('topics', { id: store.uid(), subjectId: b.dataset.addtopic, name: name.trim(), createdAt: Date.now() });
    await loadAll(); renderSubjects();
  }));
}
$('#newSubject').addEventListener('click', () => editSubject(null));
let editingSubject = null, subColor = COLORS[0];
function editSubject(id) {
  editingSubject = id ? subjectOf(id) : null;
  $('#subjectSheetTitle').textContent = id ? 'Modifica materia' : 'Nuova materia';
  $('#subName').value = editingSubject?.name || '';
  $('#subLevel').innerHTML = Object.entries(LEVELS).map(([k, v]) => `<option value="${k}" ${k === (editingSubject?.level || settings.level) ? 'selected' : ''}>${v[0]}</option>`).join('');
  subColor = editingSubject?.color || COLORS[state.subjects.length % COLORS.length];
  $('#subColors').innerHTML = COLORS.map((c) => `<button class="swatch ${c === subColor ? 'sel' : ''}" style="background:${c}" data-c="${c}" aria-label="Colore"></button>`).join('');
  $$('#subColors .swatch').forEach((b) => b.addEventListener('click', () => { subColor = b.dataset.c; $$('#subColors .swatch').forEach((x) => x.classList.toggle('sel', x === b)); }));
  $('#subDelete').classList.toggle('hidden', !id);
  openSheet('subjectSheet');
  setTimeout(() => $('#subName').focus(), 250);
}
$('#subSave').addEventListener('click', async () => {
  const name = $('#subName').value.trim();
  if (!name) return toast('Scrivi il nome della materia');
  await store.put('subjects', { ...(editingSubject || { id: store.uid(), createdAt: Date.now() }), name, level: $('#subLevel').value, color: subColor });
  closeSheets(); await loadAll(); renderSubjects(); renderLibrary();
});
$('#subDelete').addEventListener('click', async () => {
  if (!editingSubject || !confirm(`Eliminare la materia «${editingSubject.name}»? I materiali restano in «Da organizzare».`)) return;
  for (const d of docsIn({ type: 'subject', id: editingSubject.id })) await store.put('docs', { ...d, subjectId: null, topicId: null });
  for (const t of state.topics.filter((x) => x.subjectId === editingSubject.id)) await store.del('topics', t.id);
  await store.del('subjects', editingSubject.id);
  closeSheets(); await loadAll(); renderSubjects();
});

/* ------------------------------------------------------------------ lavori in corso */
let wakeLock = null, activeJobs = 0, editingTextDoc = null;
async function holdAwake() { activeJobs++; try { wakeLock ??= await navigator.wakeLock?.request('screen'); } catch {} }
function releaseAwake() { if (--activeJobs <= 0) { activeJobs = 0; wakeLock?.release?.(); wakeLock = null; } }
document.addEventListener('visibilitychange', async () => { if (activeJobs && document.visibilityState === 'visible') { try { wakeLock = await navigator.wakeLock?.request('screen'); } catch {} } });

function jobCard(label) {
  const el = document.createElement('div');
  el.className = 'job';
  el.innerHTML = `<div class="top"><b>${esc(label)}</b><button class="x" aria-label="Annulla">✕</button></div><div class="msg">Avvio…</div><div class="bar"><i></i></div>`;
  $('#jobs').appendChild(el);
  const signal = { cancelled: false };
  $('.x', el).addEventListener('click', () => { if (el.classList.contains('error') || confirm('Interrompere? Le parti già fatte restano salvate e la prossima volta riparte da lì.')) { signal.cancelled = true; el.remove(); } });
  return {
    el, signal,
    progress(f, msg) {
      if (f != null) $('.bar i', el).style.width = `${Math.max(2, Math.min(100, f * 100))}%`;
      if (msg) $('.msg', el).textContent = msg;
    },
    done() { el.remove(); },
    error(msg) {
      el.classList.add('error'); $('.msg', el).textContent = msg; $('.bar', el)?.remove();
      const b = document.createElement('button'); b.className = 'btn small ghost'; b.style.marginTop = '8px'; b.textContent = 'Copia i dettagli dell\'errore';
      b.addEventListener('click', copyLog); el.appendChild(b);
    },
  };
}

/* ------------------------------------------------------------------ aggiungere materiale */
function prepareAddSheet() {
  const f = state.filter;
  const sid = f.type === 'subject' ? f.id : f.type === 'topic' ? topicOf(f.id)?.subjectId : null;
  fillSubjectSelects($('#addSubject'), $('#addTopic'), sid, f.type === 'topic' ? f.id : null);
}
const target = () => ({ subjectId: $('#addSubject').value || null, topicId: $('#addTopic').value || null, auto: $('#autoClassify').checked });
$('#fileInput').addEventListener('change', (e) => { ingestFiles([...e.target.files], target()); e.target.value = ''; closeSheets(); });
$('#cameraInput').addEventListener('change', (e) => { ingestFiles([...e.target.files], target()); e.target.value = ''; closeSheets(); });
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => { e.preventDefault(); if (e.dataTransfer?.files?.length) ingestFiles([...e.dataTransfer.files], { ...currentTarget(), auto: false }); });
function currentTarget() {
  const f = state.filter;
  return { subjectId: f.type === 'subject' ? f.id : f.type === 'topic' ? topicOf(f.id)?.subjectId : null, topicId: f.type === 'topic' ? f.id : null };
}

const extractCtx = (job) => ({
  progress: (f, m) => job.progress(f, m),
  ocrProgress: (p) => job.progress(null, `OCR ${Math.round(p * 100)}%`),
  vision: settings.bridgeUrl ? (url) => bridge.vision(url, 'Trascrivi fedelmente tutto il testo visibile, anche scritto a mano; le formule in LaTeX. Se ci sono grafici o schemi descrivi cosa mostrano e i valori leggibili. Rispondi in italiano.') : null,
  fetchViaBridge: (url) => bridge.fetchUrl(url),
  log: logInfo,
});

async function saveDoc(res, { title, source, file, subjectId, topicId, auto }) {
  if (!(res.text || '').trim()) throw new Error('Non ho trovato testo da leggere in questa fonte.');
  const doc = { id: store.uid(), title: (res.title || res.meta?.title || title || 'Materiale').slice(0, 300), type: res.type, source,
    subjectId: subjectId || null, topicId: topicId || null, text: res.text, meta: res.meta || {}, createdAt: Date.now() };
  if (file && /\.(pdf|docx)$/i.test(file.name)) {
    doc.fileId = store.uid();
    await store.put('files', { id: doc.fileId, blob: file, name: file.name, type: file.type });
  }
  await store.put('docs', doc);
  if (auto && !doc.subjectId && settings.bridgeUrl) await autoClassify(doc).catch((e) => logError('Classificazione non riuscita', e));
  return doc;
}
async function autoClassify(doc) {
  const sug = await suggestSubject(bridge, doc.text, state.subjects.map((s) => s.name));
  const name = String(sug.subject || '').trim();
  if (!name) return;
  let s = state.subjects.find((x) => x.name.toLowerCase() === name.toLowerCase());
  if (!s) { s = { id: store.uid(), name, color: COLORS[state.subjects.length % COLORS.length], level: LEVELS[sug.level] ? sug.level : settings.level, createdAt: Date.now() }; await store.put('subjects', s); state.subjects.push(s); }
  let t = null;
  if (sug.topic) {
    t = state.topics.find((x) => x.subjectId === s.id && x.name.toLowerCase() === String(sug.topic).toLowerCase());
    if (!t) { t = { id: store.uid(), subjectId: s.id, name: String(sug.topic).trim(), createdAt: Date.now() }; await store.put('topics', t); state.topics.push(t); }
  }
  await store.put('docs', { ...doc, subjectId: s.id, topicId: t?.id || null });
}

async function ingestFiles(files, tgt) {
  for (const file of files) {
    const job = jobCard(`Lettura · ${file.name}`);
    await holdAwake();
    try {
      const t0 = performance.now();
      logInfo(`Lettura file: «${file.name}» · ${(file.size / 1048576).toFixed(2)} MB · tipo ${file.type || 'sconosciuto'}`);
      const res = await extractFile(file, extractCtx(job));
      await saveDoc(res, { title: file.name.replace(/\.[^.]+$/, ''), source: file.name, file, ...tgt });
      job.done();
      logInfo(`Aggiunto «${file.name}» in ${((performance.now() - t0) / 1000).toFixed(1)} s · riconosciuto come ${res.type} · ${res.text.length} caratteri` +
        (res.meta?.pages ? ` · ${res.meta.pages} pagine` : '') + (res.meta?.ocrPages?.length ? ` · OCR sulle pagine ${res.meta.ocrPages.join(', ')}` : '') +
        (res.meta?.tables?.length ? ` · ${res.meta.tables.length} tabelle` : '') + (res.meta?.segments ? ` · trascrizione con ${res.meta.segments.length} segmenti` : ''));
      toast(`«${file.name}» aggiunto`);
    } catch (e) {
      if (e instanceof MediaFileError) { job.done(); mediaHint(); }
      else { logError(`Lettura non riuscita: «${file.name}» (${file.type || 'tipo sconosciuto'}, ${(file.size / 1048576).toFixed(2)} MB)`, e); job.error(e.message); }
    } finally { releaseAwake(); }
    await loadAll(); renderLibrary();
  }
}
function mediaHint() {
  if (confirm('Audio e video si trascrivono con Loadscribe: poi tocchi «Studia» e la trascrizione arriva qui. Apro Loadscribe?')) open(settings.lsUrl, '_blank');
}
$('#addUrls').addEventListener('click', async () => {
  const urls = $('#urlInput').value.split(/\s+/).filter((u) => /^https?:\/\//i.test(u));
  if (!urls.length) return toast('Incolla almeno un link che inizia con https://');
  const tgt = target();
  $('#urlInput').value = ''; closeSheets();
  for (const url of urls) {
    const job = jobCard(`Link · ${new URL(url).hostname}`);
    await holdAwake();
    try {
      const res = await extractUrl(url, extractCtx(job));
      await saveDoc(res, { title: res.title || url, source: url, file: res.file, ...tgt });
      job.done(); toast('Link aggiunto');
    } catch (e) {
      if (e instanceof MediaFileError) { job.done(); mediaHint(); }
      else { logError(`Link non letto: ${url}`, e); job.error(e.message); }
    } finally { releaseAwake(); }
    await loadAll(); renderLibrary();
  }
});
$('#addPaste').addEventListener('click', async () => {
  const text = $('#pasteText').value.trim();
  if (!text) return toast('Incolla prima il testo');
  if (editingTextDoc) {
    await store.put('docs', { ...editingTextDoc, text, title: $('#pasteTitle').value.trim() || editingTextDoc.title });
    editingTextDoc = null; closeSheets(); await loadAll(); openDocs(state.docIds, false); toast('Testo aggiornato'); return;
  }
  const t = target();
  await saveDoc({ text, type: 'text', title: $('#pasteTitle').value.trim() || 'Appunti' }, { source: 'testo incollato', ...t });
  $('#pasteText').value = ''; $('#pasteTitle').value = ''; closeSheets();
  await loadAll(); renderLibrary(); toast('Testo aggiunto');
});
$('#addFromLs').addEventListener('click', async () => {
  const arch = await LS.loadscribeArchive().catch(() => null);
  if (arch?.length) return showLsArchive(arch);
  mediaHint();
});

/* ------------------------------------------------------------------ Loadscribe */
let pendingImport = null;
async function handleHandoff() {
  if (!/^#ls[01]\./.test(location.hash)) return;
  const hash = location.hash;
  history.replaceState(null, '', location.pathname + location.search);
  try {
    const rec = await LS.decodeHandoff(hash);
    askImport(LS.fromLoadscribe(rec));
  } catch (e) { fail('Trascrizione di Loadscribe non leggibile: ' + e.message, e); logError(`Dati ricevuti da Loadscribe: ${hash.length} caratteri, inizio «${hash.slice(0, 12)}»`); }
}
function askImport(parsed) {
  pendingImport = parsed;
  const m = parsed.meta;
  $('#importInfo').innerHTML = `<b>${esc(parsed.title)}</b><br><span class="muted">${Math.round((m.durationSec || 0) / 60)} min · ${esc(m.transcriber || 'Loadscribe')}${m.uncertain ? ` · ${m.uncertain} punti incerti [?]` : ''}</span>`;
  const t = currentTarget();
  fillSubjectSelects($('#impSubject'), $('#impTopic'), t.subjectId, t.topicId);
  openSheet('importSheet');
}
$('#importOk').addEventListener('click', async () => {
  if (!pendingImport) return;
  const p = pendingImport; pendingImport = null;
  const dup = state.docs.find((d) => d.text === p.text);
  closeSheets();
  if (dup) { toast('Era già nella libreria: lo apro'); return openDocs([dup.id]); }
  const doc = await saveDoc(p, { title: p.title, source: `Loadscribe · ${p.meta.sourceFile || p.title}`, subjectId: $('#impSubject').value, topicId: $('#impTopic').value });
  await loadAll(); openDocs([doc.id]);
});
function showLsArchive(arch) {
  $('#lsArchiveList').innerHTML = arch.map((r, i) => `<button class="list-item" data-i="${i}"><svg><use href="#i-wave"/></svg><div class="grow"><b>${esc(r.title)}</b><span class="sub">${LS.shortTs(r.duration)} · ${new Date(r.createdAt).toLocaleDateString('it-IT')}</span></div></button>`).join('');
  $$('#lsArchiveList [data-i]').forEach((b) => b.addEventListener('click', () => askImport(LS.fromLoadscribe(arch[+b.dataset.i]))));
  openSheet('lsArchiveSheet');
}
$('#lsArchiveBtn').addEventListener('click', async () => {
  const arch = await LS.loadscribeArchive().catch(() => null);
  if (arch?.length) showLsArchive(arch);
  else toast('L\'archivio di Loadscribe si vede solo se le due app sono sullo stesso indirizzo (es. tuonome.github.io). Altrimenti usa il pulsante «Studia» in Loadscribe.', 7000);
});
$('#openLs').addEventListener('click', () => open(settings.lsUrl, '_blank'));

/* ------------------------------------------------------------------ documento */
async function openDocs(ids, push = true) {
  const docs = (await Promise.all(ids.map((id) => store.get('docs', id)))).filter(Boolean);
  if (!docs.length) { toast('Materiale non trovato'); return show('library'); }
  state.docIds = docs.map((d) => d.id);
  state.doc = docs[0];
  state.docs_ = docs;
  show('doc', push);
  const multi = docs.length > 1;
  $('#docTitle').value = multi ? `${docs.length} materiali insieme` : state.doc.title;
  $('#docTitle').disabled = multi;
  const m = state.doc.meta || {};
  $('#docMeta').innerHTML = multi ? 'Verranno studiati insieme come un unico materiale.' : [
    TYPE[state.doc.type] || state.doc.type, m.pages && `${m.pages} pagine`, m.ocrPages?.length && `OCR su ${m.ocrPages.length} pagine`,
    m.durationSec && `${Math.round(m.durationSec / 60)} min`, m.transcriber && esc(m.transcriber),
    m.uncertain && `<span class="unsure">[?]</span> ${m.uncertain} punti incerti`, m.tables?.length && `${m.tables.length} tabelle`,
    /^https?:/.test(state.doc.source || '') && `<a href="${esc(state.doc.source)}" target="_blank" rel="noopener">fonte</a>`,
  ].filter(Boolean).join(' · ');
  const sub = subjectOf(state.doc.subjectId);
  $('#optLevel').value = sub?.level || settings.level;
  $('#docMenuBtn').classList.toggle('hidden', multi);
  await renderOriginal($('#docOriginal'), state.doc, multi ? docs : null);
  await renderOutList();
  setDocPane(wide() ? 'study' : 'study');
}
function setDocPane(p) {
  const two = wide();
  $('#docSplit').classList.toggle('two', two);
  $$('#docTabs .ptab').forEach((t) => {
    t.classList.toggle('active', t.dataset.pane === p);
    if (t.dataset.pane === 'original') t.classList.toggle('hidden', two);
  });
  $$('#docSplit > .pane').forEach((x) => x.classList.toggle('show', x.dataset.pane === p || (two && x.dataset.pane === 'original')));
}
$$('#docTabs .ptab').forEach((t) => t.addEventListener('click', () => setDocPane(t.dataset.pane)));

async function renderOriginal(box, doc, many, spans) {
  box.innerHTML = '';
  if (!many && doc.fileId && /pdf/i.test(doc.type)) {
    const f = await store.get('files', doc.fileId).catch(() => null);
    if (f) {
      try { await pdfViewer(box, f.blob, doc, spans); return; }
      catch (e) { logError('Visualizzatore PDF', e); }
    }
  }
  const text = many ? many.map((d) => `# ${d.title}\n\n${d.text}`).join('\n\n') : doc.text;
  const pre = document.createElement('div');
  pre.className = 'text-view';
  pre.textContent = text.length > 400000 ? text.slice(0, 400000) + '\n\n…' : text;
  box.appendChild(pre);
}

const saveDocField = async (patch) => { state.doc = { ...state.doc, ...patch }; await store.put('docs', state.doc); await loadAll(); };
$('#docTitle').addEventListener('change', (e) => saveDocField({ title: e.target.value.trim() || state.doc.title }));
$('#docMenuBtn').addEventListener('click', () => {
  const d = state.doc;
  fillSubjectSelects($('#docSubject'), $('#docTopic'), d.subjectId, d.topicId);
  const acts = [
    ['edit', '✏️', 'Correggi il testo estratto', 'Errori di OCR o di trascrizione'],
    d.fileId && ['orig', '📄', 'Scarica il file originale', ''],
    d.meta?.segments && ['srt', '🎬', 'Trascrizione in SRT', 'Sottotitoli'],
    d.meta?.segments && ['vtt', '🎬', 'Trascrizione in VTT', ''],
    d.meta?.segments && ['lsjson', '🎙️', 'Trascrizione in JSON di Loadscribe', ''],
    ['del', '🗑️', 'Elimina il materiale', 'Con i suoi risultati'],
  ].filter(Boolean);
  $('#docActions').innerHTML = acts.map(([k, e, t, s]) => `<button class="list-item" data-a="${k}"><span>${e}</span><div class="grow"><b>${t}</b>${s ? `<span class="sub">${s}</span>` : ''}</div></button>`).join('');
  $$('#docActions [data-a]').forEach((b) => b.addEventListener('click', () => docAction(b.dataset.a)));
  openSheet('docMenu');
});
async function docAction(a) {
  const d = state.doc;
  if (a === 'edit') {
    editingTextDoc = d; $('#pasteTitle').value = d.title; $('#pasteText').value = d.text;
    $('#textSheet h3').textContent = 'Correggi il testo'; $('#addPaste').textContent = 'Salva';
    openSheet('textSheet');
    if (d.meta?.pageStarts) toast('Dopo una modifica non si potrà più evidenziare il PDF originale (il resto funziona).', 5000);
  } else if (a === 'orig') {
    const f = await store.get('files', d.fileId); download(f.blob, f.name);
  } else if (a === 'srt') download(new Blob([LS.toSrt(d.meta.segments)], { type: 'application/x-subrip' }), safe(d.title) + '.srt');
  else if (a === 'vtt') download(new Blob([LS.toVtt(d.meta.segments)], { type: 'text/vtt' }), safe(d.title) + '.vtt');
  else if (a === 'lsjson') download(new Blob([LS.toLoadscribeJson(d.title, d.meta)], { type: 'application/json' }), safe(d.title) + '.json');
  else if (a === 'del') {
    if (!confirm(`Eliminare «${d.title}» e i suoi risultati?`)) return;
    for (const o of (await store.all('outputs')).filter((o) => o.docIds?.[0] === d.id)) await store.del('outputs', o.id);
    if (d.fileId) await store.del('files', d.fileId);
    await store.del('docs', d.id);
    await loadAll(); closeSheets(); state.history = []; show('library', false);
  }
}
$('#docSubject').addEventListener('picked', () => saveDocField({ subjectId: $('#docSubject').value || null, topicId: null }));
$('#docTopic').addEventListener('picked', () => saveDocField({ topicId: $('#docTopic').value || null }));

/* opzioni */
function renderKinds() {
  const LABEL = { summary: 'Riassunto', outline: 'Schema e mappa', highlight: 'Evidenzia', quiz: 'Domande e quiz', deepdive: 'Approfondisci un tema', charts: 'Grafici', split: 'Dividi per argomenti', themes: 'Trova i temi', proofread: 'Correggi errori' };
  $('#kindGrid').innerHTML = Object.keys(KINDS).map((k) => `<button class="kind ${k === state.kind ? 'active' : ''}" data-k="${k}"><span class="e">${KIND_INFO[k][0]}</span>${LABEL[k] || KINDS[k][0]}</button>`).join('');
  $$('#kindGrid .kind').forEach((b) => b.addEventListener('click', () => setKind(b.dataset.k)));
}
function setKind(k) {
  state.kind = k;
  $$('#kindGrid .kind').forEach((b) => b.classList.toggle('active', b.dataset.k === k));
  $('#kindHint').textContent = KIND_INFO[k][1];
  const vis = { pmode: k === 'proofread', depth: !['highlight', 'split', 'themes', 'proofread'].includes(k), density: k === 'highlight', theme: k === 'deepdive' || k === 'quiz', focus: k === 'summary',
    count: k === 'quiz', qtypes: k === 'quiz', hkinds: k === 'highlight', external: k === 'deepdive', createTopics: k === 'split' };
  for (const [key, v] of Object.entries(vis)) $$(`[data-for="${key}"]`).forEach((el) => el.classList.toggle('hidden', !v));
  $('#optTheme').placeholder = k === 'quiz' ? 'Tutti i temi (oppure scegline uno)' : 'Scrivi o scegli un tema';
}
function collectOptions() {
  const k = state.kind, o = {};
  if (k === 'summary' && $('#optFocus').value.trim()) o.focus = $('#optFocus').value.trim();
  if ((k === 'deepdive' || k === 'quiz') && $('#optTheme').value.trim()) o.theme = $('#optTheme').value.trim();
  if (k === 'deepdive') o.external = $('#optExternal').checked;
  if (k === 'quiz') { o.types = $$('.qtype:checked').map((x) => x.value); if (+$('#optCount').value) o.count = +$('#optCount').value; }
  if (k === 'highlight') { o.density = $('#optDensity').value; o.kinds = $$('.hkind:checked').map((x) => x.value); o.thread = $('#optThread').checked; }
  if (k === 'split') o.createTopics = $('#optCreateTopics').checked;
  if (k === 'proofread') o.mode = $('#optPMode').value;
  return o;
}
$('#runBtn').addEventListener('click', () => {
  if (state.kind === 'deepdive' && !$('#optTheme').value.trim()) { toast('Scrivi o scegli il tema (usa «Trova i temi»)'); $('#optTheme').focus(); return; }
  if (!settings.bridgeUrl || !settings.bridgeKey) { toast('Prima collega il ponte AI in Impostazioni'); return show('settings'); }
  settings.level = $('#optLevel').value; settings.depth = $('#optDepth').value; settings.lang = $('#optLang').value; saveSettings();
  runKind(state.kind, collectOptions());
});
$('#themesBtn').addEventListener('click', () => runKind('themes', {}, async (o) => {
  $('#themeList').innerHTML = (o.data.themes || []).map((t) => `<option value="${esc(t.name)}">${esc(t.description || '')}</option>`).join('');
  toast(`Trovati ${(o.data.themes || []).length} temi: sceglili dal campo «Tema»`);
  if (!['deepdive', 'quiz'].includes(state.kind)) setKind('deepdive');
  return false;
}));

async function runKind(kind, options, onDone) {
  if (!settings.bridgeUrl || !settings.bridgeKey) { toast('Prima collega il ponte AI in Impostazioni'); return show('settings'); }
  const docs = state.docs_;
  const text = docs.length === 1 ? docs[0].text : docs.map((d) => `# Materiale: ${d.title}\n\n${d.text}`).join('\n\n');
  const title = docs.length === 1 ? docs[0].title : `${docs[0].title} + altri ${docs.length - 1}`;
  const args = { text, title, level: $('#optLevel').value, depth: $('#optDepth').value, lang: $('#optLang').value, options, tables: docs.flatMap((d) => d.meta?.tables || []) };
  const key = [kind, hashText(text), args.level, args.depth, args.lang, JSON.stringify(options), settings.chunkTokens].join('|');
  const job = jobCard(`${KINDS[kind][0]} · ${title}`);
  await holdAwake();
  const t0 = performance.now();
  logInfo(`Avvio «${KINDS[kind][0]}» su «${title}» · ${docs.length} materiali · ${text.length} caratteri · livello ${args.level} · dettaglio ${args.depth} · lingua ${args.lang} · opzioni ${JSON.stringify(options)} · blocchi da ${settings.chunkTokens} token`);
  const progress = (f, m) => { job.progress(f, m); if (m && /Limite|offline|riprendo/i.test(m)) logWarn(m); };
  try {
    const ctx = { bridge, key, progress, signal: job.signal, settings };
    const res = await KINDS[kind][1](ctx, args);
    if (ctx.failedBlocks) {
      logWarn(`«${KINDS[kind][0]}»: ${ctx.failedBlocks} blocchi non riusciti (gli altri sono completi). Rigenera per riprovarli: le parti riuscite sono già salvate.`);
      res.data = { ...(res.data || {}), failedBlocks: ctx.failedBlocks };
    }
    const out = { id: store.uid(), docIds: docs.map((d) => d.id), kind, title: res.title.slice(0, 300), level: args.level, depth: args.depth, options, content: res.content, data: res.data || {}, createdAt: Date.now(), updatedAt: Date.now() };
    await store.put('outputs', out);
    if (kind === 'split' && options.createTopics) await topicsFromSplit(docs[0], res.data);
    await store.clearCachePrefix(key).catch(() => {});
    job.done();
    logInfo(`Completato «${KINDS[kind][0]}» in ${((performance.now() - t0) / 1000).toFixed(0)} s · ${res.content.length} caratteri · dati: ${JSON.stringify(Object.fromEntries(Object.entries(res.data || {}).map(([k, v]) => [k, Array.isArray(v) ? `${v.length} elementi` : v])))}`);
    if (onDone && (await onDone(out)) === false) { renderOutList(); return; }
    if ($('#doc').classList.contains('active') && state.docIds[0] === out.docIds[0]) openOutput(out.id);
    else toast(`${KINDS[kind][0]} pronto: lo trovi nei risultati del materiale`, 5000);
  } catch (e) {
    if (e.message === 'annullato') { job.done(); logInfo(`Interrotto «${KINDS[kind][0]}» dopo ${((performance.now() - t0) / 1000).toFixed(0)} s`); toast('Interrotto: la prossima volta riparte dalle parti già fatte'); }
    else { logError(`Elaborazione «${KINDS[kind][0]}» non riuscita dopo ${((performance.now() - t0) / 1000).toFixed(0)} s:`, e); job.error(e.message); }
  } finally { releaseAwake(); }
}
async function topicsFromSplit(src, data) {
  let sid = src.subjectId;
  if (!sid) { const s = { id: store.uid(), name: src.title.slice(0, 80), color: COLORS[state.subjects.length % COLORS.length], level: $('#optLevel').value, createdAt: Date.now() }; await store.put('subjects', s); sid = s.id; await store.put('docs', { ...src, subjectId: sid }); }
  for (const sec of data.sections || []) {
    const t = { id: store.uid(), subjectId: sid, name: sec.theme.slice(0, 120), createdAt: Date.now() };
    await store.put('topics', t);
    await store.put('docs', { id: store.uid(), title: `${sec.theme} (${src.title})`.slice(0, 300), type: 'sezione', source: `Da: ${src.title}`, subjectId: sid, topicId: t.id, text: sec.text, meta: { fromDoc: src.id }, createdAt: Date.now() });
  }
  await loadAll();
  toast(`Create ${(data.sections || []).length} schede nella materia`);
}
async function renderOutList() {
  const outs = (await store.all('outputs')).filter((o) => o.docIds?.join() === state.docIds.join()).sort((a, b) => b.createdAt - a.createdAt);
  $('#resCount').textContent = outs.length || '';
  $('#outList').innerHTML = outs.length ? outs.map((o) => `<button class="list-item" data-o="${o.id}"><span>${KIND_INFO[o.kind]?.[0] || '📄'}</span><div class="grow"><b>${esc(o.title)}</b><span class="sub">${esc(LEVELS[o.level]?.[0] || '')} · ${new Date(o.createdAt).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' })}</span></div></button>`).join('')
    : '<p class="muted">Ancora nessun risultato: scegli cosa vuoi ottenere e premi Genera.</p>';
  $$('#outList [data-o]').forEach((b) => b.addEventListener('click', () => openOutput(b.dataset.o)));
}

/* ------------------------------------------------------------------ risultato */
const visualHtml = (data) => ({
  chart: (i) => { const c = data?.charts?.[i]; return c ? `<figure class="visual">${chartSvg(c).svg}</figure>` : ''; },
  mindmap: () => {
    const pages = data?.tree ? mindmapPages(data.tree) : [];
    return pages.length ? `<div class="map-pages">${pages.map((p) => `<figure class="map-page">${p.svg}</figure>`).join('')}</div>` : '';
  },
});
async function openOutput(id, push = true) {
  const o = await store.get('outputs', id);
  if (!o) return toast('Risultato non trovato');
  state.out = o;
  if (!state.docIds.length || state.docIds.join() !== o.docIds.join()) {
    state.docIds = o.docIds;
    state.docs_ = (await Promise.all(o.docIds.map((d) => store.get('docs', d)))).filter(Boolean);
    state.doc = state.docs_[0];
  }
  show('output', push);
  $('#outTitle').value = o.title;
  $('#outMeta').textContent = [KINDS[o.kind]?.[0], LEVELS[o.level]?.[0], o.kind !== 'highlight' && DEPTHS[o.depth]?.[0], o.data?.coverage,
    o.data?.notFound ? `${o.data.notFound} frasi suggerite non ritrovate` : '', o.data?.failedBlocks ? `⚠️ ${o.data.failedBlocks} blocchi non riusciti: rigenera per completarli` : ''].filter(Boolean).join(' · ');
  $('#editor').value = o.content;
  const hasOriginal = !!state.doc && state.docIds.length === 1;
  $('[data-mode="quiz"]', $('#outTabs')).classList.toggle('hidden', o.kind !== 'quiz' || !o.data?.questions?.length);
  $('#hlToggles').classList.toggle('hidden', o.kind !== 'highlight');
  const chips = $('#termChips');
  chips.classList.toggle('hidden', !(o.kind === 'highlight' && o.data?.terms?.length));
  chips.innerHTML = (o.data?.terms || []).map((t) => `<button class="chip term-chip">${esc(t)}</button>`).join('');
  $$('.term-chip', chips).forEach((b) => b.addEventListener('click', () => {
    const el = $$('#reader strong').find((s) => s.textContent.replace(/\s+/g, ' ').trim() === b.textContent);
    if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.animate([{ background: 'var(--hl-term)' }, { background: 'transparent' }], { duration: 1600 }); }
  }));
  $('[data-mode="original"]', $('#outTabs')).classList.toggle('hidden', !hasOriginal);
  $('#outSplit').dataset.hasOriginal = hasOriginal ? '1' : '';
  if (hasOriginal) renderOriginal($('#outOriginal'), state.doc, null, o.kind === 'highlight' ? o.data.spans : null).catch((e) => logError(e));
  setOutMode('read');
}
function setOutMode(mode) {
  const hasOrig = !!$('#outSplit').dataset.hasOriginal;
  const two = wide() && hasOrig && mode !== 'edit';
  if (two && mode === 'original') mode = 'read';
  $('#outSplit').classList.toggle('two', two);
  $$('#outTabs .ptab').forEach((t) => {
    t.classList.toggle('active', t.dataset.mode === mode);
    if (t.dataset.mode === 'original') t.classList.toggle('hidden', !hasOrig || (wide()));
  });
  $$('#outSplit > .pane').forEach((p) => p.classList.toggle('show', p.dataset.mode === mode || (two && p.dataset.mode === 'original')));
  if (mode === 'read') renderReader();
  if (mode === 'edit') renderLive();
  if (mode === 'quiz') renderQuiz();
}
$$('#outTabs .ptab').forEach((t) => t.addEventListener('click', () => setOutMode(t.dataset.mode)));
function bindZoom(root) {
  $$('.mindmap-box', root).forEach((box) => {
    let z = 1;
    $$('[data-z]', box).forEach((b) => b.addEventListener('click', () => { z = Math.max(0.6, Math.min(3, z + (+b.dataset.z) * 0.25)); box.style.setProperty('--z', z); }));
  });
}
function renderReader() {
  const r = $('#reader');
  r.innerHTML = toHtml($('#editor').value, visualHtml(state.out.data));
  bindZoom(r);
  applyToggles();
}
function applyToggles() {
  const r = $('#reader');
  $$('#hlToggles [data-hl]').forEach((c) => r.classList.toggle(`hide-${c.dataset.hl}`, !c.checked));
  r.classList.toggle('dim', $('#dimOthers').checked);
}
$$('#hlToggles input').forEach((c) => c.addEventListener('change', applyToggles));
let liveT;
function renderLive() { $('#live').innerHTML = toHtml($('#editor').value, visualHtml(state.out.data)); }
$('#editor').addEventListener('input', () => { clearTimeout(liveT); liveT = setTimeout(renderLive, 350); });
$$('[data-wrap]').forEach((b) => b.addEventListener('click', () => {
  const ta = $('#editor'), [pre, post] = b.dataset.wrap.split('|');
  const s = ta.selectionStart, e = ta.selectionEnd;
  if (s === e) return toast('Prima seleziona del testo');
  ta.setRangeText(pre + ta.value.slice(s, e) + post, s, e, 'end'); ta.focus(); ta.dispatchEvent(new Event('input'));
}));
$$('[data-line]').forEach((b) => b.addEventListener('click', () => {
  const ta = $('#editor'), s = ta.value.lastIndexOf('\n', ta.selectionStart - 1) + 1;
  ta.setRangeText(b.dataset.line, s, s, 'end'); ta.focus(); ta.dispatchEvent(new Event('input'));
}));
async function saveOut(silent) {
  state.out = { ...state.out, content: $('#editor').value, title: $('#outTitle').value.trim() || state.out.title, updatedAt: Date.now() };
  await store.put('outputs', state.out);
  if (!silent) toast('Salvato');
}
$('#saveOut').addEventListener('click', () => saveOut());
$('#outTitle').addEventListener('change', () => saveOut(true));
addEventListener('beforeunload', (e) => { if (state.out && $('#output').classList.contains('active') && $('#editor').value !== state.out.content) { e.preventDefault(); e.returnValue = ''; } });

/* quiz */
function renderQuiz() {
  const qs = state.out.data?.questions || [];
  const box = $('#quizBox');
  let right = 0, answered = 0;
  box.innerHTML = '<div class="score"></div> <button class="btn small ghost" id="shuffle">Mescola</button><div id="qList"></div>';
  const score = () => { $('.score', box).textContent = `Corrette ${right} su ${answered} · totale ${qs.length}`; };
  const draw = (arr) => {
    $('#qList', box).innerHTML = '';
    arr.forEach((q, i) => {
      const el = document.createElement('div');
      el.className = 'q';
      const expl = `<div class="explain hidden">${esc(q.explanation || '')}${q.ref ? ` <i>(rif. ${esc(q.ref)})</i>` : ''}</div>`;
      if (q.type === 'mc' || q.type === 'tf') {
        const opts = q.type === 'tf' ? ['Vero', 'Falso'] : q.options || [];
        const correct = q.type === 'tf' ? (/^(true|vero|1)$/i.test(String(q.answer)) ? 0 : 1) : +q.answer;
        el.innerHTML = `<b>${i + 1}. ${esc(q.q)}</b><div class="opts">${opts.map((o, j) => `<button class="opt" data-j="${j}">${esc(o)}</button>`).join('')}</div>${expl}`;
        $$('.opt', el).forEach((b) => b.addEventListener('click', () => {
          if (el.dataset.done) return;
          el.dataset.done = 1; answered++;
          const ok = +b.dataset.j === correct; if (ok) right++;
          b.classList.add(ok ? 'right' : 'wrong'); $$('.opt', el)[correct]?.classList.add('right');
          $('.explain', el).classList.remove('hidden'); score();
        }));
      } else if (q.type === 'card') {
        el.innerHTML = `<div class="flash" role="button" tabindex="0">${esc(q.q)}</div><p class="muted">Tocca la carta per girarla</p>`;
        let back = false;
        $('.flash', el).addEventListener('click', (e) => { back = !back; e.currentTarget.textContent = back ? String(q.answer) : q.q; });
      } else {
        el.innerHTML = `<b>${i + 1}. ${esc(q.q)}</b><textarea rows="3" placeholder="Scrivi la tua risposta, poi confrontala"></textarea><div class="row" style="margin-top:8px"><button class="btn small">Mostra la risposta</button></div><div class="explain hidden"><b>Risposta:</b> ${esc(q.answer)}${q.explanation ? '<br>' + esc(q.explanation) : ''}</div>`;
        $('.btn', el).addEventListener('click', () => $('.explain', el).classList.toggle('hidden'));
      }
      $('#qList', box).appendChild(el);
    });
  };
  $('#shuffle', box).addEventListener('click', () => { right = answered = 0; score(); draw([...qs].sort(() => Math.random() - 0.5)); });
  score(); draw(qs);
}

/* ------------------------------------------------------------------ esportazione */
const safe = (t) => (t || 'Herm Notes').replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 80) || 'Herm Notes';
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 20000);
}
function standaloneHtml(title, content, data) {
  const css = `body{font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;line-height:1.7;color:#2f3a4d;max-width:860px;margin:2rem auto;padding:0 1rem;background:#fff}
h1{border-bottom:2px solid #e1e8f1;padding-bottom:.3em}h2{color:#4d6584}mark.hl-key{background:#f4e6b0}mark.hl-def{background:#d3e8db}u.hl-link{text-decoration:underline 2px #7d97b5}
table{border-collapse:collapse}td,th{border:1px solid #d9e1ea;padding:6px 9px}th{background:#e1e8f1}blockquote{border-left:4px solid #a9c1d6;margin:1em 0;padding:.4em 1em;background:#f4f7fa}
.visual svg{width:100%;height:auto}.map-page{margin:1em auto;max-width:560px;border:1px solid #d9e1ea;border-radius:10px;overflow:hidden}.map-page svg{display:block;width:100%;height:auto}@media print{.map-page{break-before:page;break-inside:avoid;border:0;max-width:none}}.unsure{background:#f1e2bd;border-radius:4px;padding:0 .2em;font-size:.85em}@page{size:A4;margin:18mm}`;
  return `<!DOCTYPE html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${css}</style></head><body>${toHtml(content, visualHtml(data))}</body></html>`;
}
function printHtml(html) {
  const f = document.createElement('iframe');
  Object.assign(f.style, { position: 'fixed', right: 0, bottom: 0, width: 0, height: 0, border: 0 });
  document.body.appendChild(f);
  f.contentDocument.open(); f.contentDocument.write(html); f.contentDocument.close();
  setTimeout(() => { f.contentWindow.focus(); f.contentWindow.print(); setTimeout(() => f.remove(), 60000); }, 400);
}
$('#exportBtn').addEventListener('click', () => {
  const o = state.out;
  const pdfOrig = o.kind === 'highlight' && state.docIds.length === 1 && state.doc?.fileId && state.doc.type === 'pdf';
  const items = [
    ['docx', '📘', 'Word (.docx)', 'Modificabile, con evidenziazioni, mappe e grafici'],
    ['pdf', '📕', 'PDF', 'Si apre la stampa: scegli «Salva come PDF»'],
    pdfOrig && ['orig', '🖍️', 'PDF originale evidenziato', canMapPdf(state.doc) ? 'Il tuo PDF con le evidenziazioni sopra' : 'Non disponibile: il testo è stato modificato'],
    ['html', '🌐', 'Pagina HTML', 'Da aprire con qualsiasi browser'],
    ['md', '📝', 'Markdown', 'Testo semplice con formattazione'],
    o.kind === 'quiz' && ['csv', '🗂️', 'Flashcard per Anki (.csv)', ''],
    ['copy', '📋', 'Copia il testo', ''],
    navigator.share && ['share', '📤', 'Condividi', 'Invia gli appunti con WhatsApp, email, Drive…'],
  ].filter(Boolean);
  $('#exportList').innerHTML = items.map(([k, e, t, s]) => `<button class="list-item" data-x="${k}"><span>${e}</span><div class="grow"><b>${t}</b>${s ? `<span class="sub">${s}</span>` : ''}</div></button>`).join('');
  $$('#exportList [data-x]').forEach((b) => b.addEventListener('click', () => (b.dataset.x === 'share' ? shareNow() : exportAs(b.dataset.x))));
  openSheet('exportSheet');
});
async function docxBlob() {
  const data = state.out.data;
  const bytes = await toDocx($('#editor').value, state.out.title, async (b) =>
    b.type === 'chart' && data?.charts?.[b.index] ? svgToPng(chartSvg(data.charts[b.index]))
      : b.type === 'mindmap' && data?.tree ? Promise.all(mindmapPages(data.tree).map((p) => svgToPng(p, 3))) : null);
  return new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}
/**
 * Condividi: deve partire SUBITO dal tocco (il browser blocca la condivisione se prima si aspetta qualcosa)
 * e su Android Chrome non permette di condividere file Word: si condivide la pagina HTML (si apre ovunque,
 * con evidenziazioni, mappe e grafici), oppure il testo se i file non sono ammessi.
 */
function shareNow() {
  const o = state.out;
  const content = $('#editor').value;
  closeSheets();
  const html = new File([standaloneHtml(o.title, content, o.data)], safe(o.title) + '.html', { type: 'text/html' });
  const withFile = navigator.canShare?.({ files: [html] });
  logInfo(`Condivisione: ${withFile ? 'file HTML' : 'solo testo'} · ${html.size} byte`);
  navigator.share(withFile ? { files: [html], title: o.title } : { title: o.title, text: plain(content).slice(0, 60000) })
    .then(() => logInfo('Condivisione completata'))
    .catch((e) => {
      if (e.name === 'AbortError') return logInfo('Condivisione annullata');
      logError('Condivisione non riuscita:', e);
      toast('Condivisione non riuscita: scarico il file, così puoi inviarlo dall\'app File.', 5000);
      download(html, html.name);
    });
  saveOut(true).catch(() => {});
}
async function exportAs(k) {
  const o = state.out;
  await saveOut(true);
  closeSheets();
  try {
    if (k === 'docx') download(await docxBlob(), safe(o.title) + '.docx');
    else if (k === 'pdf') printHtml(standaloneHtml(o.title, o.content, o.data));
    else if (k === 'html') download(new Blob([standaloneHtml(o.title, o.content, o.data)], { type: 'text/html' }), safe(o.title) + '.html');
    else if (k === 'md') download(new Blob([o.content], { type: 'text/markdown' }), safe(o.title) + '.md');
    else if (k === 'copy') { await navigator.clipboard.writeText(plain(o.content)); toast('Testo copiato'); }
    else if (k === 'csv') {
      const rows = (o.data.questions || []).map((q) => {
        let front = q.q, back = String(q.answer ?? '');
        if (q.type === 'mc') { front += '<br>' + (q.options || []).map((x, i) => `${'ABCD'[i]}) ${x}`).join('<br>'); back = `${'ABCD'[+q.answer] || ''}) ${(q.options || [])[+q.answer] || q.answer}`; }
        if (q.type === 'tf') back = /^(true|vero|1)$/i.test(back) ? 'Vero' : 'Falso';
        if (q.explanation) back += `<br><i>${q.explanation}</i>`;
        return [front, back].map((c) => `"${String(c).replace(/"/g, '""')}"`).join(';');
      });
      download(new Blob(['\uFEFF' + rows.join('\n')], { type: 'text/csv' }), safe(o.title) + '.csv');
    } else if (k === 'orig') {
      if (!canMapPdf(state.doc)) return toast('Il testo del materiale è stato modificato: non posso più ritrovare le frasi nel PDF.');
      const job = jobCard('PDF evidenziato');
      const f = await store.get('files', state.doc.fileId);
      const bytes = await highlightedPdf(f.blob, state.doc, o.data.spans, (m) => job.progress(null, m));
      job.done();
      download(new Blob([bytes], { type: 'application/pdf' }), safe(state.doc.title) + ' - evidenziato.pdf');
    }
    logInfo('Esportato', k);
  } catch (e) { if (e.name !== 'AbortError') fail(`Esportazione «${k}» non riuscita: ` + e.message, e); }
}

/* ------------------------------------------------------------------ impostazioni */
function renderSettings() {
  $('#bridgeUrl').value = settings.bridgeUrl; $('#bridgeKey').value = settings.bridgeKey;
  $('#mistralKey').value = settings.mistralKey; $('#groqKey').value = settings.groqKey; $('#openrouterKey').value = settings.openrouterKey; $('#lsUrl').value = settings.lsUrl;
  $('#chunkSel').value = String(settings.chunkTokens); $('#parallelSel').value = String(settings.parallel);
  navigator.storage?.estimate?.().then(({ usage, quota }) => {
    $('#storageInfo').textContent = `Tutto resta nel dispositivo: ${(usage / 1048576).toFixed(0)} MB usati su ${(quota / 1073741824).toFixed(1)} GB disponibili. Fai ogni tanto una copia di sicurezza.`;
  }).catch(() => {});
}
function updatePill(ok, text) {
  const p = $('#bridgePill');
  p.textContent = text || (ok ? 'AI collegata' : 'AI non collegata');
  p.classList.toggle('ok', !!ok);
}
$('#bridgeUrl').addEventListener('change', (e) => { let v = e.target.value.trim().replace(/\/+$/, ''); if (v && !/^https?:\/\//.test(v)) v = 'https://' + v; settings.bridgeUrl = v; e.target.value = v; saveSettings(); });
$('#bridgeKey').addEventListener('change', (e) => { settings.bridgeKey = e.target.value.trim(); saveSettings(); });
$('#mistralKey').addEventListener('change', (e) => { settings.mistralKey = e.target.value.trim(); saveSettings(); });
$('#groqKey').addEventListener('change', (e) => { settings.groqKey = e.target.value.trim(); saveSettings(); });
$('#openrouterKey').addEventListener('change', (e) => { settings.openrouterKey = e.target.value.trim(); saveSettings(); });
$('#lsUrl').addEventListener('change', (e) => { settings.lsUrl = e.target.value.trim() || DEFAULTS.lsUrl; saveSettings(); });
$('#chunkSel').addEventListener('change', (e) => { settings.chunkTokens = +e.target.value; saveSettings(); });
$('#parallelSel').addEventListener('change', (e) => { settings.parallel = +e.target.value; saveSettings(); });
$('#genKey').addEventListener('click', () => {
  if (settings.bridgeKey && !confirm('Generare una nuova chiave? Dovrai aggiornarla anche su Cloudflare.')) return;
  const b = crypto.getRandomValues(new Uint8Array(24));
  settings.bridgeKey = 'hn_' + [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  saveSettings(); renderSettings(); toast('Chiave generata: copiala e incollala su Cloudflare');
});
$('#copyKey').addEventListener('click', async () => {
  if (!settings.bridgeKey) return toast('Prima genera o incolla una chiave');
  try { await navigator.clipboard.writeText(settings.bridgeKey); toast('Chiave copiata'); } catch { $('#bridgeKey').select(); toast('Tieni premuto sulla chiave e scegli Copia'); }
});
$('#testBridge').addEventListener('click', async () => {
  settings.bridgeUrl = $('#bridgeUrl').value.trim().replace(/\/+$/, ''); settings.bridgeKey = $('#bridgeKey').value.trim(); saveSettings();
  if (!settings.bridgeUrl || !settings.bridgeKey) return toast('Inserisci indirizzo e chiave');
  $('#bridgeInfo').textContent = 'Provo…';
  try {
    const d = await bridge.status();
    const p = d.providers || {};
    const list = [p.custom && 'Server personale', p.groq && 'Groq', p.openrouter && (p.groq ? 'OpenRouter (testi lunghi e riserva)' : 'OpenRouter'), p.mistral && (p.groq ? 'Mistral (riserva)' : 'Mistral'), p.cloudflare && 'AI di Cloudflare (ultima riserva)'].filter(Boolean);
    const old = !d.version || d.version < 3 ? ' ⚠️ Il ponte è di una versione precedente: aggiorna cloudflare-worker.js su Cloudflare (o su GitHub, se hai l\'aggiornamento automatico). La nuova versione evita gli errori «Request too large» di Groq.' : '';
    $('#bridgeInfo').textContent = list.length ? `Collegato ✓ Servizi attivi: ${list.join(', ')}${p.vision ? ' · lettura foto attiva' : ''}${d.personal ? ' · con le tue chiavi personali' : ''}.${old}` : 'Il ponte risponde, ma manca la chiave gratuita di Groq (GROQ_API_KEY): vedi CLOUDFLARE.md.';
    updatePill(list.length > 0);
    // Solo Groq gratuito: 8.000 token al minuto per modello → blocchi piccoli, una richiesta alla volta
    const groqOnly = !p.mistral && p.groq && !p.cloudflare && !p.custom;
    if (groqOnly && (settings.chunkTokens > 3500 || settings.parallel > 1 || settings.outLimit > 3500)) {
      Object.assign(settings, { chunkTokens: 3500, parallel: 1, outLimit: 3500 }); saveSettings(); renderSettings();
      logInfo('Solo Groq attivo: impostati blocchi piccoli e una richiesta alla volta');
    } else if (!groqOnly && settings.outLimit !== 6000) { settings.outLimit = 6000; saveSettings(); }
    if (list.length) { const t = await bridge.chat({ system: 'Rispondi in una parola.', prompt: 'Scrivi soltanto: pronto', maxTokens: 60 }); logInfo('Prova AI:', t); toast('Collegato ✓ L\'AI risponde'); }
  } catch (e) {
    const hint = /subscription|pay-as-you-go|payment|billing/i.test(e.message)
      ? 'Mistral non è più gratuito: togli MISTRAL_API_KEY dal ponte e usa Groq, che è gratuito e basta da solo (vedi CLOUDFLARE.md).'
      : 'Controlla indirizzo, chiave e i passaggi di CLOUDFLARE.md.';
    $('#bridgeInfo').textContent = 'Non collegato: ' + e.message + ' ' + hint;
    updatePill(false); logError('Prova ponte', e);
  }
});
$('#clearCache').addEventListener('click', async () => { await store.clear('cache'); toast('Memoria delle elaborazioni svuotata'); });
$('#backupBtn').addEventListener('click', async () => {
  try {
    const data = await store.backup();
    download(new Blob([JSON.stringify(data)], { type: 'application/json' }), `hermnotes-copia-${new Date().toISOString().slice(0, 10)}.json`);
  } catch (e) { fail('Copia non riuscita: ' + e.message, e); }
});
$('#restoreInput').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f || !confirm('Ripristinare la copia? I materiali con lo stesso identificativo verranno sostituiti.')) return;
  try { await store.restore(JSON.parse(await f.text())); await loadAll(); toast('Copia ripristinata'); show('library'); }
  catch (err) { fail('Ripristino non riuscito: ' + err.message, err); }
});
async function showLog(onlyErrors = false) {
  const head = await deviceReport();
  const lines = onlyErrors ? logLines.filter((l) => /\[(ERRORE|avviso)\]/.test(l)) : logLines;
  $('#logBox').textContent = head + '\n' + (lines.join('\n') || 'Nessun evento registrato.');
  $('#logCount').textContent = `${logLines.length} eventi · ${logLines.filter((l) => l.includes('[ERRORE]')).length} errori`;
  openSheet('logSheet');
  requestAnimationFrame(() => { $('#logBox').scrollTop = 1e9; });
}
$('#logBtn').addEventListener('click', () => showLog());
$('#logOnlyErr').addEventListener('change', (e) => showLog(e.target.checked));
$('#logCopy').addEventListener('click', copyLog);
$('#logSave').addEventListener('click', async () => download(new Blob([await fullLog()], { type: 'text/plain' }), `hermnotes-registro-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.txt`));
$('#logClear').addEventListener('click', () => { if (!confirm('Svuotare il registro?')) return; logLines = []; localStorage.removeItem(LOG_KEY); showLog(); });

/* ------------------------------------------------------------------ adattamento allo schermo */
let lastWide = wide();
addEventListener('resize', () => {
  if (wide() === lastWide) return;
  lastWide = wide();
  if ($('#doc').classList.contains('active')) setDocPane($('#docTabs .ptab.active')?.dataset.pane === 'original' ? 'study' : $('#docTabs .ptab.active')?.dataset.pane || 'study');
  if ($('#output').classList.contains('active')) setOutMode($('#outTabs .ptab.active')?.dataset.mode || 'read');
});

/* ------------------------------------------------------------------ avvio */
(async function init() {
  $('#optLevel').innerHTML = Object.entries(LEVELS).map(([k, v]) => `<option value="${k}">${v[0]}</option>`).join('');
  $('#optDepth').innerHTML = Object.entries(DEPTHS).map(([k, v]) => `<option value="${k}">${v[0]}</option>`).join('');
  $('#optLevel').value = settings.level; $('#optDepth').value = settings.depth; $('#optLang').value = settings.lang;
  renderKinds(); setKind('summary');
  updatePill(!!(settings.bridgeUrl && settings.bridgeKey), settings.bridgeUrl ? 'AI configurata' : 'AI non collegata');
  try { await navigator.storage?.persist?.(); } catch {}
  await loadAll();
  show('library', false);
  await handleHandoff();
  addEventListener('hashchange', handleHandoff);
  if ('launchQueue' in window) {
    launchQueue.setConsumer(async (params) => { const files = await Promise.all((params.files || []).map((h) => h.getFile())); if (files.length) ingestFiles(files, { ...currentTarget(), auto: false }); });
  }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch((e) => logError('Service worker', e));
  logInfo(`Avvio Herm Notes ${APP_VERSION} · ${innerWidth}×${innerHeight} · ${navigator.onLine ? 'online' : 'offline'} · ${state.docs.length} materiali`);
})();
