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

## 4. Aggiornare l'app (versione 2)
1. Sostituisci `index.html`, `app.js`, `sw.js` e `manifest.json` nel repository.
2. Il service worker serve prima la copia in cache: apri l'app due volte (o chiudila dal selettore app e riaprila) per vedere la versione nuova. Se resta quella vecchia, elimina l'icona dalla Home e aggiungila di nuovo. Prima fai un backup da Impostazioni → Esporta backup.

## 5. Proxy CORS (solo se serve)
Se ricerca o download falliscono con "Failed to fetch", crea un Worker gratuito su Cloudflare (dash.cloudflare.com → Workers & Pages → Create → Hello World), incolla questo codice e fai Deploy:

```js
export default {
  async fetch(req) {
    const u = new URL(req.url).searchParams.get('url');
    if (!u || !/^https:\/\/([\w-]+\.)*mangadex\.(org|network)\//.test(u))
      return new Response('non consentito', { status: 400 });
    const r = await fetch(u, { headers: { 'User-Agent': 'manga-pwa' } });
    const h = new Headers(r.headers);
    h.set('Access-Control-Allow-Origin', '*');
    return new Response(r.body, { status: r.status, headers: h });
  }
};
```
Poi in app: Impostazioni → Proxy CORS → `https://NOME.TUOACCOUNT.workers.dev/?url={url}` → Prova connessione.

## 6. Ripristinare un vecchio backup
1. Apri l'app che userai ogni giorno (l'icona sulla Home): Safari e l'app installata hanno archivi separati, quindi il ripristino va fatto lì.
2. Impostazioni → **Ripristina** → scegli il file `manga-backup-AAAA-MM-GG.json` (da File, iCloud Drive o dove l'hai salvato).
3. Conferma: libreria, nomi, raccolte, ordine, copertine personalizzate, progresso, tema, sfondo e icona tornano com'erano. I dati attuali non vengono cancellati: vengono uniti.
4. I capitoli non sono scaricati: apri la serie e usa "Scarica non scaricati". I capitoli importati da Foto/File non stanno nel backup e vanno reimportati.
