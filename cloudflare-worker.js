// Herm Notes – ponte su Cloudflare Workers (versione 2: funziona tutto gratis con Groq).
//
// Da incollare nell'editor del Worker su dash.cloudflare.com (vedi CLOUDFLARE.md).
// Segreti da impostare nel Worker (Settings → Variables and Secrets):
//   HERMNOTES_KEY    la chiave generata nell'app (solo tu puoi usare il ponte)
//   GROQ_API_KEY     chiave gratuita di Groq (console.groq.com) – AI principale, anche per le foto
//   MISTRAL_API_KEY  facoltativa: Mistral ora è a pagamento a consumo, usata solo come riserva
// Facoltativo, per la massima privacy: un server AI tuo (Ollama, LM Studio, vLLM…) compatibile OpenAI
//   CUSTOM_AI_URL    es. https://ai.tuodominio.it/v1/chat/completions   (usato PRIMA di tutti gli altri)
//   CUSTOM_AI_KEY    la sua chiave, se serve
//   CUSTOM_AI_MODEL  es. qwen3:14b      · CUSTOM_AI_VISION = 1 se il modello legge anche le immagini
// Facoltativo: ALLOWED_ORIGIN = https://TUONOME.github.io  → il ponte risponde solo alla tua app.
// Facoltativo: variabile USE_CLOUDFLARE_AI = 1 e collegamento Workers AI con nome AI
//   (ultima riserva: consuma gli stessi minuti gratuiti di Loadscribe, per questo è spenta).
//
// Più persone, limiti separati: chi inserisce nell'app le PROPRIE chiavi Groq/Mistral
// (Impostazioni → Chiavi personali) usa il proprio account e i propri limiti gratuiti.
// Le chiavi arrivano al ponte con la richiesta e non vengono salvate.
//
// Il ponte NON salva nulla: passa la richiesta all'AI e restituisce la risposta.
// Fare da ponte non consuma i minuti di trascrizione di Loadscribe.

const VERSION = 5;
const MAX_FETCH = 15 * 1024 * 1024; // 15 MB per i file scaricati da un link

const MISTRAL_URL = 'https://api.mistral.ai/v1/chat/completions';
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
// «openrouter/free» sceglie da solo un modello gratuito disponibile (l'elenco dei modelli gratuiti cambia spesso)
const OPENROUTER_DEFAULT_MODELS = 'openrouter/free';
const GROQ_DEFAULT_MODELS = 'openai/gpt-oss-120b,openai/gpt-oss-20b,qwen/qwen3.8-27b';
// Limite gratuito sulle risposte di alcuni modelli (token in uscita al minuto): oltre, il modello si salta.
const OUT_CAP = { 'qwen/qwen3.8-27b': 1000 };
const GROQ_DEFAULT_VISION = 'qwen/qwen3.8-27b';

// Modelli al limite: vengono saltati finché non scade l'attesa, così non si perde tempo a riprovarli.
// (Vale finché Cloudflare tiene acceso il Worker; non contiene testi né chiavi.)
const cooling = new Map();
const isCooling = (id) => (cooling.get(id) || 0) > Date.now();
const cool = (id, s) => cooling.set(id, Date.now() + Math.min(300, Math.max(5, s || 20)) * 1000);

/** Parametri per avere SOLO la risposta finale, senza il ragionamento: meno token, risposte più rapide. */
function fastParams(provider, model) {
  if (provider !== 'Groq') return {};
  if (/gpt-oss/.test(model)) return { include_reasoning: false, reasoning_effort: 'low' };
  if (/qwen/.test(model)) return { reasoning_effort: 'none', reasoning_format: 'hidden' };
  return {};
}
const stripThinking = (t) => String(t || '').replace(/<think>[\s\S]*?<\/think>\s*/gi, '').trim();

function providers(env, personal = {}) {
  // con le chiavi personali si usano SOLO quelle: i limiti restano separati da quelli del proprietario del ponte
  const own = !!(personal.mistral || personal.groq || personal.openrouter);
  if (own) env = { ...env, MISTRAL_API_KEY: personal.mistral || '', GROQ_API_KEY: personal.groq || '', OPENROUTER_API_KEY: personal.openrouter || '' };
  const list = [];
  if (env.CUSTOM_AI_URL && env.CUSTOM_AI_MODEL && !own) list.push({ name: 'Server personale', url: env.CUSTOM_AI_URL, key: env.CUSTOM_AI_KEY || '',
    models: env.CUSTOM_AI_MODEL.split(',').map((m) => m.trim()).filter(Boolean), vision: env.CUSTOM_AI_VISION === '1' });
  // Su Groq i limiti gratuiti valgono per ogni modello: se uno è al limite si passa al successivo.
  // tpm: token al minuto del piano gratuito (testo inviato + risposta prevista devono starci dentro)
  if (env.GROQ_API_KEY) list.push({ name: 'Groq', url: GROQ_URL, key: env.GROQ_API_KEY, maxOut: 3000, tpm: +env.GROQ_TPM || 8000,
    models: (env.GROQ_MODELS || GROQ_DEFAULT_MODELS).split(',').map((m) => m.trim()).filter(Boolean),
    visionModels: (env.GROQ_VISION_MODEL || GROQ_DEFAULT_VISION).split(',').map((m) => m.trim()).filter(Boolean) });
  // OpenRouter: limite sul numero di richieste (non sui token), quindi accetta anche i testi lunghi che Groq rifiuta
  if (env.OPENROUTER_API_KEY) list.push({ name: 'OpenRouter', url: OPENROUTER_URL, key: env.OPENROUTER_API_KEY, maxOut: 6000,
    headers: { 'HTTP-Referer': 'https://github.com/hermnotes', 'X-Title': 'Herm Notes' },
    models: (env.OPENROUTER_MODELS || OPENROUTER_DEFAULT_MODELS).split(',').map((m) => m.trim()).filter(Boolean) });
  if (env.MISTRAL_API_KEY) list.push({ name: 'Mistral', url: MISTRAL_URL, key: env.MISTRAL_API_KEY,
    models: [env.MISTRAL_MODEL || 'mistral-medium-latest', 'mistral-small-latest'],
    visionModels: [env.MISTRAL_VISION_MODEL || 'mistral-small-latest'] });
  if (env.USE_CLOUDFLARE_AI === '1' && env.AI && !own) list.push({ name: 'Cloudflare', cf: true,
    models: [env.CF_MODEL || '@cf/meta/llama-3.3-70b-instruct-fp8-fast'] });
  return list;
}

async function callOpenAiLike(p, model, messages, maxTokens, json) {
  const headers = { 'Content-Type': 'application/json', ...(p.headers || {}) };
  if (p.key) headers.Authorization = `Bearer ${p.key}`;
  let extra = fastParams(p.name, model), strictJson = json, last = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const body = { model, messages, max_tokens: maxTokens, temperature: 0.3, ...extra };
    if (strictJson) body.response_format = { type: 'json_object' };
    const r = await fetch(p.url, { method: 'POST', headers, body: JSON.stringify(body) });
    const data = await r.json().catch(() => ({}));
    if (r.ok) return { text: stripThinking(data.choices?.[0]?.message?.content) };
    const msg = data.error?.message || data.message || data.detail || `HTTP ${r.status}`;
    const error = String(typeof msg === 'string' ? msg : JSON.stringify(msg));
    last = { status: r.status, error, retryAfter: +r.headers.get('retry-after') || null };
    if (r.status !== 400) return last;
    // il servizio non accetta i parametri sul ragionamento: riprovo senza
    if (Object.keys(extra).length && /reasoning/i.test(error)) { extra = {}; continue; }
    // «Failed to generate JSON»: riprovo senza la modalità JSON rigida (l'app sa estrarre il JSON dal testo)
    if (strictJson && /generate json|json_validate|failed_generation|json/i.test(error)) {
      strictJson = false;
      const g = data.error?.failed_generation;
      if (typeof g === 'string' && g.trim().startsWith('{')) { try { JSON.parse(g); return { text: g }; } catch {} }
      continue;
    }
    return last;
  }
  return last;
}

/** Prova i servizi in ordine; salta i modelli al limite; restituisce la prima risposta buona. */
/** Stima prudente dei token di un messaggio (italiano ≈ 3,3 caratteri per token; immagini a parte). */
function estimateTokens(messages) {
  let chars = 0;
  for (const m of messages) chars += typeof m.content === 'string' ? m.content.length : m.content.filter((c) => c.type === 'text').reduce((n, c) => n + c.text.length, 0) + 1500 * 3.3;
  return Math.ceil(chars / 3.3) + 60;
}

async function run(list, messages, maxTokens, json, pickModels, clampCap = false) {
  let retryAfter = null, last = '', tooLarge = false;
  const inTokens = estimateTokens(messages);
  for (const p of list) {
    for (const model of pickModels(p)) {
      const id = `${p.name}:${model}:${(p.key || '').slice(-6)}`;
      if (isCooling(id)) { retryAfter = Math.min(retryAfter ?? 1e9, Math.ceil(((cooling.get(id) || 0) - Date.now()) / 1000)); last ||= `${p.name} (${model}): al limite`; continue; }
      if (p.cf) {
        try {
          const r = await p.ai.run(model, { messages, max_tokens: Math.min(maxTokens, 4000) });
          return { status: 200, body: { text: stripThinking(r.response), provider: p.name, model } };
        } catch (e) { last = `${p.name}: ${e.message || e}`; break; }
      }
      let out = Math.min(maxTokens, p.maxOut || maxTokens);
      if (OUT_CAP[model] && out > OUT_CAP[model]) {
        if (clampCap) out = OUT_CAP[model]; // foto: una pagina trascritta sta in 1.000 token
        else { last ||= `${p.name} (${model}): risposta troppo lunga per questo modello`; continue; }
      }
      if (p.tpm) {
        // spazio rimasto per la risposta dentro il limite al minuto (testo inviato + risposta)
        const room = p.tpm - inTokens - 250;
        if (room < Math.min(out, 500)) { tooLarge = true; last = `${p.name}: testo troppo lungo per il limite gratuito (${inTokens} token stimati su ${p.tpm})`; break; }
        out = Math.min(out, room);
      }
      let r;
      try { r = await callOpenAiLike(p, model, messages, out, json); }
      catch (e) { last = `${p.name}: ${e.message || e}`; break; } // server non raggiungibile: passo al servizio successivo
      if (r.text !== undefined) return { status: 200, body: { text: r.text, provider: p.name, model } };
      last = `${p.name} (${model}): ${r.error}`;
      if (/output tokens per minute|OTPM|reduce max_tokens/i.test(r.error)) continue; // risposta troppo lunga per questo modello: provo il successivo
      if (r.status === 429 && /per.day|daily|free-models-per-day/i.test(r.error)) { cool(id, 300); last = `${p.name}: richieste gratuite di oggi finite`; continue; } // tetto giornaliero
      if (r.status === 429) { cool(id, r.retryAfter); retryAfter = Math.min(retryAfter ?? 1e9, r.retryAfter || 20); continue; } // limite di questo modello: provo il successivo
      if (r.status === 401 || r.status === 402 || /subscription|payment|billing/i.test(r.error)) break; // chiave sbagliata o servizio non attivo
      if ([400, 403, 404, 422].includes(r.status) && /model|access|not found|permission|tier|image|vision|json/i.test(r.error)) continue; // modello non disponibile o JSON non riuscito: provo il successivo
      if (r.status === 413 || /too large|context.length|reduce your message/i.test(r.error)) { tooLarge = true; break; } // testo troppo lungo per questo servizio
      if (r.status >= 500) break;
      return { status: 400, body: { error: last } };
    }
  }
  if (retryAfter !== null) return { status: 429, body: { error: 'Limite gratuito raggiunto per ora. ' + last, retryAfter: Math.max(5, retryAfter) } };
  if (tooLarge) return { status: 413, body: { error: 'Richiesta troppo lunga per il limite gratuito: ' + last } };
  return { status: 502, body: { error: last || 'Nessun servizio AI ha risposto' } };
}

async function chat(env, { system, prompt, maxTokens = 4000, json = false }, personal) {
  const messages = [{ role: 'system', content: String(system || '') }, { role: 'user', content: String(prompt || '') }];
  const list = providers(env, personal).map((p) => (p.cf ? { ...p, ai: env.AI } : p));
  if (!list.length) return { status: 500, body: { error: 'Nel ponte manca GROQ_API_KEY: aggiungila (è gratuita, vedi CLOUDFLARE.md).' } };
  return run(list, messages, maxTokens, json, (p) => p.models);
}

async function vision(env, { image, prompt }, personal) {
  const list = providers(env, personal).filter((p) => p.visionModels || p.vision);
  if (!list.length) return { status: 400, body: { error: 'Per leggere le immagini con l\'AI serve GROQ_API_KEY nel ponte.' } };
  const messages = [{ role: 'user', content: [{ type: 'text', text: String(prompt || 'Trascrivi fedelmente tutto il testo visibile.') }, { type: 'image_url', image_url: { url: String(image) } }] }];
  return run(list, messages, 3000, false, (p) => p.visionModels || p.models, true);
}

function toBase64(buf) {
  const b = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

async function fetchUrl({ url }) {
  let u;
  try { u = new URL(url); } catch { return { status: 400, body: { error: 'Link non valido' } }; }
  if (!/^https?:$/.test(u.protocol)) return { status: 400, body: { error: 'Sono ammessi solo link http e https' } };
  const r = await fetch(u.toString(), { redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Herm Notes)', 'Accept-Language': 'it,en;q=0.8' } });
  if (!r.ok) return { status: 502, body: { error: `Il sito ha risposto con l'errore ${r.status}` } };
  const len = +r.headers.get('content-length') || 0;
  if (len > MAX_FETCH) return { status: 413, body: { error: 'File troppo grande da scaricare con il link: scaricalo e caricalo come file' } };
  const contentType = r.headers.get('content-type') || '';
  const buf = await r.arrayBuffer();
  if (buf.byteLength > MAX_FETCH) return { status: 413, body: { error: 'File troppo grande da scaricare con il link' } };
  const isText = /^text\/|json|xml|javascript/.test(contentType);
  return { status: 200, body: { url: r.url, contentType, ...(isText ? { text: new TextDecoder().decode(buf) } : { base64: toBase64(buf) }) } };
}

/** Confronto a tempo costante della chiave del ponte. */
function sameKey(a, b) {
  a = String(a || ''); b = String(b || '');
  let d = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return d === 0;
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const allowed = (env.ALLOWED_ORIGIN || '').split(',').map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean);
    const cors = {
      'Access-Control-Allow-Origin': allowed.length ? (allowed.includes(origin) ? origin : allowed[0]) : (origin || '*'),
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-HermNotes-Key, X-Mistral-Key, X-Groq-Key, X-OpenRouter-Key',
      'Access-Control-Max-Age': '86400',
      'Vary': 'Origin',
    };
    const reply = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (allowed.length && origin && !allowed.includes(origin)) return reply({ error: 'Origine non autorizzata.' }, 403);
    if (!env.HERMNOTES_KEY) return reply({ error: 'Manca il segreto HERMNOTES_KEY nelle impostazioni del Worker.' }, 500);
    if (!sameKey(request.headers.get('X-HermNotes-Key'), env.HERMNOTES_KEY)) return reply({ error: 'Chiave non valida.' }, 401);

    const personal = { mistral: request.headers.get('X-Mistral-Key') || '', groq: request.headers.get('X-Groq-Key') || '', openrouter: request.headers.get('X-OpenRouter-Key') || '' };
    if (request.method === 'GET') {
      const list = providers(env, personal);
      const has = (n) => list.some((p) => p.name === n);
      return reply({ ok: true, version: VERSION, personal: !!(personal.mistral || personal.groq || personal.openrouter), providers: {
        custom: has('Server personale'), groq: has('Groq'), openrouter: has('OpenRouter'), mistral: has('Mistral'), cloudflare: has('Cloudflare'),
        vision: list.some((p) => p.visionModels || p.vision) } });
    }
    if (request.method !== 'POST') return reply({ error: 'Metodo non supportato.' }, 405);
    let body;
    try { body = await request.json(); } catch { return reply({ error: 'Richiesta non valida.' }, 400); }
    try {
      const r = body.op === 'chat' ? await chat(env, body, personal)
        : body.op === 'vision' ? await vision(env, body, personal)
          : body.op === 'fetch' ? await fetchUrl(body)
            : { status: 400, body: { error: 'Operazione sconosciuta' } };
      return reply(r.body, r.status);
    } catch (e) {
      return reply({ error: String(e?.message || e) }, 502);
    }
  },
};
