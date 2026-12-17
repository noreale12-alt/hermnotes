# ☁️ Ponte AI di Herm Notes (Cloudflare)

Herm Notes funziona tutta nel tuo dispositivo. Per riassunti, schemi, quiz ed evidenziazioni usa un'intelligenza artificiale gratuita, raggiunta attraverso un **ponte**: un piccolo programma che crei una volta sola sul tuo account Cloudflare gratuito.

- **AI principale: Mistral** (gratis, ottimo in italiano).
- **Riserva automatica: Groq** (gratis, facoltativa): entra in gioco quando Mistral raggiunge il limite.
- Il ponte **non salva nulla** e **non consuma i minuti di trascrizione di Loadscribe**, anche se sta sullo stesso account Cloudflare.
- È protetto da una chiave segreta: solo chi la conosce può usarlo.

Ci vogliono circa 15 minuti. Dal telefono usa Chrome con **⋮ → Sito desktop** attivo.

---

## 1. Chiave gratuita di Mistral (obbligatoria)
1. Vai su **console.mistral.ai** e crea un account (o entra con Google).
2. Se te lo chiede, scegli il piano **gratuito** (può chiamarsi *Experiment* o *Free*). Potrebbe chiederti di confermare il numero di telefono.
3. Apri **API Keys** → **Create new key**, dai un nome (es. `hermnotes`) e **copia la chiave**: viene mostrata una volta sola.

> Nel piano gratuito Mistral può usare le richieste per migliorare i suoi modelli. Se vuoi, controlla nelle impostazioni dell'organizzazione se c'è l'opzione per disattivarlo.

## 2. Chiave gratuita di Groq (facoltativa, consigliata)
1. Vai su **console.groq.com** e accedi (Google, GitHub o email).
2. Apri **API Keys** → **Create API Key** e **copia la chiave**.

## 3. Crea il ponte su Cloudflare
1. Vai su **dash.cloudflare.com** (puoi usare lo stesso account di Loadscribe).
2. Apri **Workers & Pages** (a volte sotto **Compute**) → **Create** → **Create Worker** → modello **Hello World**.
3. Come nome scrivi `hermnotes` e premi **Deploy**.
4. Premi **Edit code**, cancella tutto, incolla **tutto** il contenuto di **`cloudflare-worker.js`** e premi **Deploy**.

## 4. Inserisci le chiavi segrete
1. In **Herm Notes** → **Impostazioni** → **Genera chiave** → **Copia chiave**.
2. Su Cloudflare apri il Worker → **Settings** → **Variables and Secrets** → **Add**, tipo **Secret**, e aggiungi:

| Nome | Valore |
|---|---|
| `HERMNOTES_KEY` | la chiave copiata da Herm Notes |
| `MISTRAL_API_KEY` | la chiave di Mistral |
| `GROQ_API_KEY` | la chiave di Groq (se l'hai creata) |

3. Premi **Deploy** (o **Save**).

## 5. Collega Herm Notes
1. Copia l'indirizzo del Worker, tipo `https://hermnotes.TUONOME.workers.dev` (in **Domains & Routes** o vicino al titolo).
2. In Herm Notes → **Impostazioni** incollalo in **Indirizzo del tuo ponte**.
3. Premi **Prova collegamento**: deve comparire **«Collegato ✓ Servizi attivi: Mistral, Groq (riserva)»**.

---

## Più persone, limiti separati
Se un'altra persona usa Herm Notes con **il tuo** ponte, condividete gli stessi limiti gratuiti. Per separarli:
- **Modo semplice:** l'altra persona crea **le sue** chiavi Mistral (e Groq) e le scrive in Herm Notes → Impostazioni → **Chiavi personali**. Il ponte allora usa **solo** le sue chiavi: i suoi limiti e il suo account, separati dai tuoi. Le chiavi restano nel suo dispositivo e il ponte non le salva.
- **Modo del tutto separato:** l'altra persona ripete questa guida con il suo account Cloudflare e le sue chiavi.

In entrambi i casi materiali e appunti di ciascuno restano nel proprio dispositivo: nessuno vede quelli degli altri.

## Facoltativo: l'AI di Cloudflare come ultima riserva
Si può aggiungere la variabile `USE_CLOUDFLARE_AI` = `1` e il collegamento **Workers AI** con nome `AI`. **Attenzione:** consuma gli stessi minuti gratuiti che Loadscribe usa per trascrivere. Per questo è spenta.

## Facoltativo: cambiare modello
Variabili (tipo *Text*): `MISTRAL_MODEL` (predefinito `mistral-medium-latest`, riserva `mistral-small-latest`), `GROQ_MODEL` (predefinito `openai/gpt-oss-120b`, riserva `llama-3.3-70b-versatile`), `MISTRAL_VISION_MODEL` (per leggere foto e scritte a mano).

## Se qualcosa non va
| Messaggio | Cosa fare |
|---|---|
| «Chiave non valida» | La chiave in Herm Notes e il segreto `HERMNOTES_KEY` devono essere identici. Ricopiala e premi **Deploy**. |
| «Manca il segreto HERMNOTES_KEY» | Ripeti il punto 4. |
| «manca la chiave di Mistral» | Aggiungi il segreto `MISTRAL_API_KEY` (punto 4). |
| «Limite gratuito raggiunto per ora» | Herm Notes aspetta e riprende da solo. Con Groq configurato succede molto meno. |
| Altro | Impostazioni → **Registro errori** → **Copia**, e manda il testo a chi ti aiuta. |

Le voci dei pannelli di Cloudflare, Mistral e Groq possono cambiare un po' nome nel tempo; i passaggi restano gli stessi.
