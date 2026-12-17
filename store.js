// Herm Notes – archivio nel dispositivo (IndexedDB): materie, schede, documenti, risultati.
const DB = 'hermnotes';
const VERSION = 1;
const STORES = {
  subjects: 'id', topics: 'id', docs: 'id', outputs: 'id', files: 'id', cache: 'key',
};
let dbPromise = null;

function open() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, VERSION);
    req.onupgradeneeded = () => {
      for (const [name, keyPath] of Object.entries(STORES)) {
        if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name, { keyPath });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { dbPromise = null; reject(req.error); };
  });
  return dbPromise;
}

async function tx(store, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const r = fn(t.objectStore(store));
    t.oncomplete = () => resolve(r instanceof IDBRequest ? r.result : r);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Spazio esaurito nel dispositivo?'));
  });
}

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
export const put = (store, rec) => tx(store, 'readwrite', (s) => s.put(rec));
export const get = (store, id) => tx(store, 'readonly', (s) => s.get(id));
export const del = (store, id) => tx(store, 'readwrite', (s) => s.delete(id));
export const all = (store) => tx(store, 'readonly', (s) => s.getAll()).then((x) => x || []);
export const clear = (store) => tx(store, 'readwrite', (s) => s.clear());

/** Cancella le voci della cache di elaborazione che iniziano con un prefisso. */
export async function clearCachePrefix(prefix) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction('cache', 'readwrite');
    const range = IDBKeyRange.bound(prefix, prefix + '\uffff');
    t.objectStore('cache').delete(range);
    t.oncomplete = resolve;
    t.onerror = () => reject(t.error);
  });
}

/** Copia di sicurezza di tutto l'archivio (senza la cache). */
export async function backup() {
  const out = { app: 'Herm Notes', version: 1, createdAt: Date.now() };
  for (const s of ['subjects', 'topics', 'docs', 'outputs']) out[s] = await all(s);
  out.files = [];
  for (const f of await all('files')) {
    const b = new Uint8Array(await f.blob.arrayBuffer());
    let s = '';
    for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
    out.files.push({ ...f, blob: undefined, base64: btoa(s) });
  }
  return out;
}

export async function restore(data) {
  if (data?.app !== 'Herm Notes') throw new Error('Questo non è un file di backup di Herm Notes');
  for (const s of ['subjects', 'topics', 'docs', 'outputs']) for (const r of data[s] || []) await put(s, r);
  for (const f of data.files || []) {
    const bin = atob(f.base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const { base64, ...rest } = f;
    await put('files', { ...rest, blob: new Blob([bytes], { type: f.type || 'application/octet-stream' }) });
  }
}
