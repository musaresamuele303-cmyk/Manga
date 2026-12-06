# Guida rapida: online gratis + Home dell'iPhone

Servono HTTPS e un indirizzo pubblico. Il modo più semplice è **GitHub Pages**.

## 1. Pubblica (GitHub Pages)
1. Crea un account su github.com e un nuovo repository pubblico (es. `manga`).
2. **Add file → Upload files** e carica tutti i file della cartella:
   `index.html`, `app.js`, `manifest.json`, `sw.js` e le tre icone `.png`.
3. **Settings → Pages**: Source = *Deploy from a branch*, branch `main`, cartella `/ (root)` → Save.
4. Dopo circa un minuto l'app è su `https://TUONOME.github.io/manga/`.

Alternativa senza account Git: trascina la cartella su **app.netlify.com/drop** o **Cloudflare Pages**.

## 2. Installa su iPhone
1. Apri l'indirizzo **in Safari** (non in altri browser).
2. Tocca **Condividi → Aggiungi alla schermata Home → Aggiungi**.
3. Apri l'app dall'icona sulla Home: parte a schermo intero.

## 3. Note importanti
- Apri l'app dall'icona Home: Safari e l'app installata hanno archivi dati separati.
- I download stanno nella memoria dell'app (IndexedDB). Non c'è backup: se elimini l'icona, i dati vanno persi.
- Per aggiornare l'app ricarica i file sul repository; l'iPhone li prende alla seconda apertura.
- Se il primo avvio offline non funziona, apri una volta l'app con la rete attiva.
