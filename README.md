# 🌫️ Herm Notes

App **gratuita** per studiare qualsiasi materiale: **riassunti, schemi con mappa concettuale, evidenziatore, domande e quiz, approfondimenti, grafici e correzione degli errori**. Funziona su **Android, iPhone, tablet e computer**, in verticale e in orizzontale. Niente abbonamenti, niente server da pagare: l'app sta su GitHub Pages, l'AI gratuita è Groq e i tuoi materiali restano **nel tuo dispositivo**.

Lavora insieme a **[Loadscribe](../loadscribe/)**: trascrivi una lezione o un video con Loadscribe, tocca **Studia** e la trascrizione arriva in Herm Notes con minutaggi e segni [?].

## Cosa fa
- **Legge tutto, dalla prima all'ultima pagina:** il materiale viene diviso in blocchi e ogni blocco viene elaborato. Se chiudi l'app a metà, alla ripresa riparte dalle parti già fatte.
- **Materiali:** PDF (anche scansionati, con OCR), Word (.docx), PowerPoint (.pptx), OpenDocument (.odt/.odp), ePub, Excel e CSV, foto degli appunti, pagine web, testo incollato, trascrizioni di Loadscribe (JSON, SRT, VTT, TXT/MD con minutaggi, ZIP).
- **Funzioni:**
  - 📝 **Riassunto** in 4 livelli di dettaglio: Essenziale, Standard, Dettagliato, Completo (per esame).
  - 🧠 **Schema e mappa:** schema gerarchico, tabelle di confronto e **mappa concettuale** disegnata.
  - 🖍️ **Evidenzia:** il testo **non viene riscritto**. Frasi chiave, definizioni, parole chiave e collegamenti logici vengono evidenziati; lette in fila, le frasi evidenziate seguono il filo logico. Sui PDF vedi le evidenziazioni sulla pagina originale e puoi scaricare **il tuo PDF evidenziato**.
  - ❓ **Domande e quiz:** scelta multipla, vero/falso, aperte, flashcard, su tutto il materiale o su un solo tema; modalità *Allenati* ed export per Anki.
  - 🔎 **Approfondisci un tema** cercato in tutto il materiale.
  - 📊 **Grafici** solo con dati reali (tabelle e numeri presenti nel testo).
  - ✍️ **Correggi errori:** ortografia, grammatica, sintassi, punteggiatura e logica. Riscrive il testo con le correzioni evidenziate oppure le segnala soltanto, con una tabella che spiega ogni errore.
  - 🗂️ **Dividi per argomenti** e crea le schede in automatico; 🏷️ **Trova i temi**.
- **Livelli di studio:** primaria, media, superiore, università, magistrale/professionale.
- **Organizzazione:** materie e schede per argomento; l'AI può scegliere la materia da sola.
- **Modifica ed esporta:** editor con pulsanti per evidenziare, grassetto e titoli; export in **Word, PDF, HTML, Markdown, Anki**.
- **Funziona offline** per leggere, modificare ed esportare. Internet serve per l'AI e per scaricare i link.

## Come si attiva
Segui **GUIDA.md**: pubblicazione su GitHub Pages, installazione e creazione del ponte AI (dettagli in **CLOUDFLARE.md**).

## Privacy
- Materiali, appunti e risultati restano nel dispositivo (archivio del browser). Fai ogni tanto **Impostazioni → Salva una copia di sicurezza**.
- All'AI (Groq; facoltativi Mistral o un server AI tuo) vengono inviati solo i pezzi di testo da elaborare, attraverso il **tuo** ponte, che non salva nulla. Groq non addestra i modelli con i tuoi testi e con **Zero Data Retention** non li conserva.
- Il passaggio da Loadscribe avviene nel dispositivo: la trascrizione viaggia nella parte dell'indirizzo dopo il `#`, che non viene inviata a nessun server.

## File
| File | A cosa serve |
|---|---|
| `index.html`, `style.css` | interfaccia (tema nebbia, adattabile a ogni schermo) |
| `app.js` | logica dell'app |
| `ai.js` | funzioni di studio e collegamento al ponte |
| `extract.js` | lettura di PDF, Office, ePub, fogli, immagini (OCR), pagine web |
| `pdfview.js` | PDF originale con le evidenziazioni |
| `md.js` | testo formattato e creazione dei file Word |
| `visuals.js` | mappe concettuali e grafici |
| `lscompat.js` | compatibilità con Loadscribe |
| `store.js`, `zip.js` | archivio nel dispositivo e file ZIP |
| `sw.js`, `manifest.webmanifest`, `icon*` | installazione e funzionamento offline |
| `cloudflare-worker.js`, `CLOUDFLARE.md` | ponte AI e guida |
| `wrangler.jsonc` | aggiornamento automatico del ponte da GitHub |

Licenza MIT.
