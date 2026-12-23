# 🧭 Attivare Herm Notes passo passo

Tempo totale: circa 30 minuti, una volta sola. Serve solo il telefono, ma col computer è più comodo.

## Parte A – Aggiorna Loadscribe (5 minuti)
1. Estrai `Loadscribe.zip`.
2. Su GitHub apri il repository **loadscribe** → **Add file → Upload files** → seleziona **tutti i 20 file** → **Commit changes**.
3. Dopo 1–2 minuti apri Loadscribe, chiudila del tutto e riaprila: nella schermata del risultato compare il pulsante **Studia**.

## Parte B – Pubblica Herm Notes (5 minuti)
4. Estrai `HermNotes.zip`.
5. Su GitHub crea un **nuovo repository pubblico** chiamato esattamente `hermnotes` (con lo stesso account di Loadscribe).
6. **Add file → Upload files** → seleziona **tutti i file** estratti → **Commit changes**. Sono tutti nella stessa cartella, quindi va bene anche dal telefono.
7. **Settings → Pages** → **Source: Deploy from a branch** → branch **main**, cartella **/ (root)** → **Save**.
8. Dopo 1–2 minuti l'app è su `https://TUONOME.github.io/hermnotes/`.

## Parte C – Installa l'app
9. **Android (Chrome):** apri l'indirizzo → **⋮ → Installa app**.
   **iPhone/iPad (Safari):** **Condividi → Aggiungi a schermata Home**.
   **Windows/Mac (Chrome o Edge):** icona **Installa** nella barra degli indirizzi.

## Parte D – Collega l'AI gratuita (15 minuti)
10. **Groq (gratis):** su **console.groq.com** → **API Keys → Create API Key** e copia la chiave.
    **OpenRouter (gratis, consigliato):** su **openrouter.ai** → **Keys → Create Key** e copia la chiave.
11. **Privacy:** su console.groq.com → **Settings → Data Controls** attiva **Zero Data Retention**. Mistral non serve più: Groq fa tutto, anche le foto.
12. **Cloudflare:** su **dash.cloudflare.com** → **Workers & Pages → Create → Create Worker → Hello World** → nome `hermnotes` → **Deploy** → **Edit code** → incolla tutto `cloudflare-worker.js` → **Deploy**.
13. In **Herm Notes → Impostazioni** premi **Genera chiave** e poi **Copia chiave**.
14. Sul Worker: **Settings → Variables and Secrets → Add** (tipo **Secret**):
    - `HERMNOTES_KEY` = la chiave copiata da Herm Notes
    - `GROQ_API_KEY` = la chiave di Groq
    - `OPENROUTER_API_KEY` = la chiave di OpenRouter
    - `ALLOWED_ORIGIN` (tipo *Text*, facoltativo) = `https://TUONOME.github.io`

    poi **Deploy**.
15. Copia l'indirizzo del Worker (`https://hermnotes.TUONOME.workers.dev`), incollalo in Herm Notes → Impostazioni → **Indirizzo del tuo ponte** e premi **Prova collegamento**: deve comparire **«Collegato ✓»**.

## Parte E – Prova
16. **Aggiungi → File**, carica un PDF, aprilo, scegli **Riassunto** e premi **Genera**.
17. In Loadscribe trascrivi un audio breve e premi **Studia**: si apre Herm Notes con la trascrizione pronta. Scegli la materia e premi **Aggiungi alla libreria**.

Se qualcosa non va: **Impostazioni → Registro errori → Copia** e manda il testo. Le soluzioni ai messaggi più comuni sono in **CLOUDFLARE.md**.
