# ☁️ Ponte AI di Herm Notes (Cloudflare)

Herm Notes funziona tutta nel tuo dispositivo. Per riassunti, schemi, quiz ed evidenziazioni usa un'intelligenza artificiale gratuita, raggiunta attraverso un **ponte**: un piccolo programma che crei una volta sola sul tuo account Cloudflare gratuito.

- **Groq** (gratis, senza carta di credito): basta da solo per **tutto**, compresa la lettura di foto e appunti scritti a mano. Il ponte usa a turno tre modelli, ognuno con i suoi limiti gratuiti giornalieri, e salta subito quelli già al limite.
- **Più veloce:** il ponte chiede all'AI solo la risposta finale, senza il «ragionamento» interno, così le risposte arrivano prima e consumano meno dei limiti gratuiti.
- **Privacy:** Groq non usa i tuoi testi per addestrare i modelli. Per non lasciare traccia nemmeno nei suoi registri, attiva **Zero Data Retention** (punto 1). Se vuoi che i testi non escano mai dai tuoi computer, puoi collegare un **server AI tuo** (vedi in fondo).
- **Mistral** (facoltativo): non è più gratuito, serve il pagamento a consumo. Se lo attivi resta solo di riserva dopo Groq.
- Il ponte **non salva nulla** e **non consuma i minuti di trascrizione di Loadscribe**, anche se sta sullo stesso account Cloudflare.
- È protetto da una chiave segreta: solo chi la conosce può usarlo.

Ci vogliono circa 15 minuti. Dal telefono usa Chrome con **⋮ → Sito desktop** attivo.

---

## 1. Chiave gratuita di Groq (consigliata: basta da sola)
1. Vai su **console.groq.com** e accedi (Google, GitHub o email). Non serve la carta.
2. Apri **API Keys** → **Create API Key** e **copia la chiave**: viene mostrata una volta sola.
3. **Privacy (consigliato):** apri **Settings → Data Controls** e attiva **Zero Data Retention**: Groq non conserva le richieste.

## 1b. Chiave gratuita di OpenRouter (consigliata insieme a Groq)
OpenRouter dà accesso a vari modelli AI gratuiti. Il suo limite riguarda il **numero di richieste** (50 al giorno, 20 al minuto; 1.000 al giorno se acquisti una volta almeno 10 $ di crediti), non la lunghezza dei testi. Il ponte usa prima Groq, che è veloce, e passa a OpenRouter quando Groq è al limite o quando un testo è troppo lungo per Groq.
1. Vai su **openrouter.ai** e crea un account. Non serve la carta.
2. Apri **Keys** (dal menu in alto a destra) → **Create Key**, dai un nome (es. `hermnotes`) e **copia la chiave**: viene mostrata una volta sola.
3. Lascia il limite di credito vuoto o a 0: i modelli gratuiti non consumano crediti.

## 2. Mistral (facoltativo, a consumo)
Su **admin.mistral.ai** → **Abbonamento**, nel piano *Gratuito* l'API funziona solo dopo aver attivato **API Pay-as-you-go**: si paga ciò che si usa e serve un metodo di pagamento. Se decidi di attivarlo, imposta subito un **limite di spesa** nella stessa pagina, poi crea la chiave in **Chiavi API**. Se non vuoi pagare nulla, salta questo punto e non inserire `MISTRAL_API_KEY`.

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
| `GROQ_API_KEY` | la chiave di Groq |
| `OPENROUTER_API_KEY` | la chiave di OpenRouter (facoltativa, consigliata) |
| `MISTRAL_API_KEY` | solo se hai attivato Mistral a pagamento (altrimenti **non** aggiungerlo, e se c'era **eliminalo**) |

Facoltativo, consigliato: aggiungi anche la variabile (tipo *Text*) `ALLOWED_ORIGIN` = `https://TUONOME.github.io`. Così il ponte risponde solo alla tua app.

3. Premi **Deploy** (o **Save**).

## 5. Collega Herm Notes
1. Copia l'indirizzo del Worker, tipo `https://hermnotes.TUONOME.workers.dev` (in **Domains & Routes** o vicino al titolo).
2. In Herm Notes → **Impostazioni** incollalo in **Indirizzo del tuo ponte**.
3. Premi **Prova collegamento**: deve comparire **«Collegato ✓»** con l'elenco dei servizi attivi e **«lettura foto attiva»**. Se compare l'avviso «versione precedente», rifai il punto 3.4 con il nuovo `cloudflare-worker.js`. Con solo Groq, l'app imposta da sola blocchi più piccoli e una richiesta alla volta, per stare nei limiti gratuiti.

### Quanto si può fare gratis con solo Groq
Ogni modello gratuito di Groq ha limiti al minuto e al giorno (per esempio 100 richieste e 200.000 token al giorno per modello; i valori aggiornati sono su console.groq.com → Settings → Limits). Con tre modelli a turno puoi elaborare ogni giorno qualche capitolo o un documento medio. Se arrivi al limite, Herm Notes aspetta e riprende da sola, e il giorno dopo continua dalle parti già fatte.

---

## Aggiornamento automatico del ponte (facoltativo, una volta sola)
Così non devi più copiare e incollare `cloudflare-worker.js`: ogni volta che lo carichi su GitHub, Cloudflare aggiorna il ponte da solo in circa un minuto.

1. Controlla che nel repository **hermnotes** ci siano `cloudflare-worker.js` e `wrangler.jsonc` (sono nello ZIP).
2. Se il tuo Worker **non** si chiama `hermnotes`, apri `wrangler.jsonc` su GitHub (matita ✏️) e cambia `"name"` con il nome esatto del Worker.
3. Su **dash.cloudflare.com** → **Workers & Pages** → il Worker `hermnotes` → **Settings** → **Builds** → **Connect**.
4. Scegli **GitHub**, autorizza Cloudflare (puoi dargli accesso **solo** al repository `hermnotes`), poi seleziona il repository e il branch **main**.
5. Lascia i valori proposti: cartella principale `/`, nessun comando di build, comando di deploy `npx wrangler deploy`. Se c'è **Build watch paths**, scrivi `cloudflare-worker.js` e `wrangler.jsonc`: così il ponte si ricostruisce solo quando cambiano questi file, non a ogni modifica dell'app.
6. Premi **Connect** (o **Save**). Il primo aggiornamento parte subito: lo vedi in **Deployments**.

Le chiavi segrete (`HERMNOTES_KEY`, `GROQ_API_KEY`…) e le variabili come `ALLOWED_ORIGIN` restano come sono: l'aggiornamento non le tocca. Se un aggiornamento fallisce, il ponte continua a funzionare con la versione precedente; in **Deployments** trovi il motivo.

## Più persone, limiti separati
Se un'altra persona usa Herm Notes con **il tuo** ponte, condividete gli stessi limiti gratuiti. Per separarli:
- **Modo semplice:** l'altra persona crea **le sue** chiavi Mistral (e Groq) e le scrive in Herm Notes → Impostazioni → **Chiavi personali**. Il ponte allora usa **solo** le sue chiavi: i suoi limiti e il suo account, separati dai tuoi. Le chiavi restano nel suo dispositivo e il ponte non le salva.
- **Modo del tutto separato:** l'altra persona ripete questa guida con il suo account Cloudflare e le sue chiavi.

In entrambi i casi materiali e appunti di ciascuno restano nel proprio dispositivo: nessuno vede quelli degli altri.

## Facoltativo: l'AI di Cloudflare come ultima riserva
Si può aggiungere la variabile `USE_CLOUDFLARE_AI` = `1` e il collegamento **Workers AI** con nome `AI`. **Attenzione:** consuma gli stessi minuti gratuiti che Loadscribe usa per trascrivere. Per questo è spenta.

## Facoltativo: cambiare modello
Variabili (tipo *Text*): `OPENROUTER_MODELS` (predefinito `openrouter/free`, che sceglie da solo un modello gratuito), `GROQ_MODELS` (elenco separato da virgole; predefinito `openai/gpt-oss-120b,qwen/qwen3.8-27b,openai/gpt-oss-20b`), `GROQ_VISION_MODEL` (per foto e scritte a mano; predefinito `qwen/qwen3.8-27b`), `MISTRAL_MODEL`, `MISTRAL_VISION_MODEL`. I nomi aggiornati dei modelli sono su console.groq.com → Docs → Models.

## Facoltativo: un server AI tuo (massima privacy)
Se hai un computer o un server sempre acceso con **Ollama**, **LM Studio** o **vLLM**, raggiungibile da internet con HTTPS (per esempio con *Cloudflare Tunnel*), il ponte può usarlo **prima** di Groq: i testi non passano da nessuna azienda di AI. Variabili:

| Nome | Esempio |
|---|---|
| `CUSTOM_AI_URL` | `https://ai.tuodominio.it/v1/chat/completions` |
| `CUSTOM_AI_MODEL` | `qwen3:14b` (anche più modelli separati da virgole) |
| `CUSTOM_AI_KEY` | (segreto) la chiave del tuo server, se ne ha una |
| `CUSTOM_AI_VISION` | `1` se il modello legge anche le immagini |

Se il tuo server è spento o non risponde, il ponte passa da solo a Groq. Su un telefono o un PC normale un modello locale è molto più lento di Groq: conviene solo con una buona scheda video.

## Se qualcosa non va
| Messaggio | Cosa fare |
|---|---|
| «Chiave non valida» | La chiave in Herm Notes e il segreto `HERMNOTES_KEY` devono essere identici. Ricopiala e premi **Deploy**. |
| «Manca il segreto HERMNOTES_KEY» | Ripeti il punto 4. |
| «You need a subscription to access this API» | Mistral non è più gratuito: elimina il segreto `MISTRAL_API_KEY` e usa solo Groq. |
| «Request too large» / «Richiesta troppo lunga» | Il ponte è vecchio: aggiorna `cloudflare-worker.js` (versione 3). Se succede ancora, in Impostazioni scegli blocchi **Piccoli**. |
| «Origine non autorizzata» | `ALLOWED_ORIGIN` deve essere esattamente l'indirizzo della tua app senza percorso, es. `https://TUONOME.github.io`. |
| «No endpoints found matching your data policy» (OpenRouter) | Su openrouter.ai apri **Settings → Privacy** e consenti l'uso dei modelli gratuiti: alcuni modelli gratuiti possono conservare i testi inviati. |
| «OpenRouter: richieste gratuite di oggi finite» | Hai usato le 50 richieste gratuite di oggi: Herm Notes continua con Groq, e il giorno dopo OpenRouter riparte. |
| «manca la chiave…» | Aggiungi almeno il segreto `GROQ_API_KEY` (punto 4). |
| «Limite gratuito raggiunto per ora» | Herm Notes aspetta e riprende da solo. Con Groq configurato succede molto meno. |
| Altro | Impostazioni → **Registro errori** → **Copia**, e manda il testo a chi ti aiuta. |

Le voci dei pannelli di Cloudflare, Mistral e Groq possono cambiare un po' nome nel tempo; i passaggi restano gli stessi.
