// Herm Notes – ponte su Cloudflare Workers.
//
// Da incollare nell'editor del Worker su dash.cloudflare.com (vedi CLOUDFLARE.md).
// Segreti da impostare nel Worker (Settings → Variables and Secrets):
//   HERMNOTES_KEY    la chiave generata nell'app (solo tu puoi usare il ponte)
//   MISTRAL_API_KEY  chiave gratuita di Mistral (console.mistral.ai) – AI principale
//   GROQ_API_KEY     chiave gratuita di Groq (console.groq.com) – riserva, facoltativa
// Facoltativo: variabile USE_CLOUDFLARE_AI = 1 e collegamento Workers AI con nome AI
//   (ultima riserva: consuma gli stessi minuti gratuiti di Loadscribe, per questo è spenta).
//
// Più persone, limiti separati: chi inserisce nell'app le PROPRIE chiavi Mistral/Groq
// (Impostazioni → Chiavi personali) usa il proprio account e i propri limiti gratuiti.
// Le chiavi arrivano al ponte con la richiesta e non vengono salvate.
//
// Il ponte NON salva nulla: passa la richiesta all'AI e restituisce la risposta.
// Fare da ponte non consuma i minuti di trascrizione di Loadscribe.

const VERSION = 1;
const MAX_FETCH = 15 * 1024 * 1024; // 15 MB per i file scaricati da un link

const MISTRAL_URL = 'https://api.mistral.ai/v1/chat/completions';
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';

function providers(env, personal = {}) {
  // con le chiavi personali si usano SOLO quelle: i limiti restano separati da quelli del proprietario del ponte
  if (personal.mistral || personal.groq) env = { ...env, MISTRAL_API_KEY: personal.mistral || '', GROQ_API_KEY: personal.groq || '' };
  const list = [];
  if (env.MISTRAL_API_KEY) list.push({ name: 'Mistral', url: MISTRAL_URL, key: env.MISTRAL_API_KEY,
    models: [env.MISTRAL_MODEL || 'mistral-medium-latest', 'mistral-small-latest'] });
  if (env.GROQ_API_KEY) list.push({ name: 'Groq', url: GROQ_URL, key: env.GROQ_API_KEY,
    models: [env.GROQ_MODEL || 'openai/gpt-oss-120b', 'llama-3.3-70b-versatile'] });
  if (env.USE_CLOUDFLARE_AI === '1' && env.AI) list.push({ name: 'Cloudflare', cf: true,
    models: [env.CF_MODEL || '@cf/meta/llama-3.3-70b-instruct-fp8-fast'] });
  return list;
}

async function callOpenAiLike(p, model, messages, maxTokens, json) {
  const body = { model, messages, max_tokens: maxTokens, temperature: 0.3 };
  if (json) body.response_format = { type: 'json_object' };
  const r = await fetch(p.url, { method: 'POST', headers: { Authorization: `Bearer ${p.key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (r.ok) return { text: data.choices?.[0]?.message?.content || '' };
  const msg = data.error?.message || data.message || data.detail || `HTTP ${r.status}`;
  return { status: r.status, error: String(typeof msg === 'string' ? msg : JSON.stringify(msg)), retryAfter: +r.headers.get('retry-after') || null };
}

async function chat(env, { system, prompt, maxTokens = 4000, json = false }, personal) {
  const messages = [{ role: 'system', content: String(system || '') }, { role: 'user', content: String(prompt || '') }];
  const list = providers(env, personal);
  if (!list.length) return { status: 500, body: { error: 'Nel ponte manca MISTRAL_API_KEY (o GROQ_API_KEY).' } };
  let retryAfter = null, last = '';
  for (const p of list) {
    for (const model of p.models) {
      if (p.cf) {
        try {
          const r = await env.AI.run(model, { messages, max_tokens: Math.min(maxTokens, 4000) });
          return { status: 200, body: { text: r.response || '', provider: p.name, model } };
        } catch (e) { last = `${p.name}: ${e.message || e}`; break; }
      }
      const r = await callOpenAiLike(p, model, messages, maxTokens, json);
      if (r.text !== undefined) return { status: 200, body: { text: r.text, provider: p.name, model } };
      last = `${p.name} (${model}): ${r.error}`;
      if (r.status === 429) { retryAfter = Math.min(retryAfter ?? 1e9, r.retryAfter || 20); break; } // limite: provo il prossimo servizio
      if (r.status === 401) break; // chiave sbagliata per questo servizio
      if ([400, 403, 404, 422].includes(r.status) && /model|access|not found|permission|tier/i.test(r.error)) continue; // modello non disponibile: provo il successivo
      if (r.status === 413 || /too large|context|tokens/i.test(r.error)) break; // testo troppo lungo per questo servizio
      if (r.status >= 500) break;
      return { status: 400, body: { error: last } };
    }
  }
  if (retryAfter !== null) return { status: 429, body: { error: 'Limite gratuito raggiunto per ora. ' + last, retryAfter } };
  return { status: 502, body: { error: last || 'Nessun servizio AI ha risposto' } };
}

async function vision(env, { image, prompt }, personal) {
  if (personal.mistral) env = { ...env, MISTRAL_API_KEY: personal.mistral };
  if (!env.MISTRAL_API_KEY) return { status: 400, body: { error: 'La lettura delle immagini con l\'AI richiede MISTRAL_API_KEY' } };
  const p = { name: 'Mistral', url: MISTRAL_URL, key: env.MISTRAL_API_KEY };
  const messages = [{ role: 'user', content: [{ type: 'text', text: String(prompt || 'Trascrivi fedelmente tutto il testo visibile.') }, { type: 'image_url', image_url: String(image) }] }];
  const r = await callOpenAiLike(p, env.MISTRAL_VISION_MODEL || 'mistral-small-latest', messages, 3000, false);
  if (r.text !== undefined) return { status: 200, body: { text: r.text } };
  return { status: r.status === 429 ? 429 : 502, body: { error: r.error, retryAfter: r.retryAfter || 20 } };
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

export default {
  async fetch(request, env) {
    const cors = {
      'Access-Control-Allow-Origin': request.headers.get('Origin') || '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-HermNotes-Key, X-Mistral-Key, X-Groq-Key',
      'Access-Control-Max-Age': '86400',
      'Vary': 'Origin',
    };
    const reply = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' } });
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (!env.HERMNOTES_KEY) return reply({ error: 'Manca il segreto HERMNOTES_KEY nelle impostazioni del Worker.' }, 500);
    if (request.headers.get('X-HermNotes-Key') !== env.HERMNOTES_KEY) return reply({ error: 'Chiave non valida.' }, 401);

    const personal = { mistral: request.headers.get('X-Mistral-Key') || '', groq: request.headers.get('X-Groq-Key') || '' };
    if (request.method === 'GET') {
      return reply({ ok: true, version: VERSION, personal: !!(personal.mistral || personal.groq), providers: {
        mistral: personal.mistral || personal.groq ? !!personal.mistral : !!env.MISTRAL_API_KEY,
        groq: personal.mistral || personal.groq ? !!personal.groq : !!env.GROQ_API_KEY, cloudflare: env.USE_CLOUDFLARE_AI === '1' && !!env.AI } });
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
