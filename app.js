'use strict';
/* =====================================================================
   Manga PWA - app.js (v2)
   Sezioni: 1 Utilità e impostazioni | 2 Database (IndexedDB) |
            3 Rete e API MangaDex (proxy, qualità) | 4 Libreria |
            5 Dettaglio & download | 6 Sfoglia & import |
            7 Impostazioni & backup | 8 Reader (verticale / singola / RTL) |
            9 Avvio
   ===================================================================== */

/* ---------- 1. UTILITÀ E IMPOSTAZIONI ---------- */
const $ = s => document.querySelector(s);
// Crea un elemento DOM: h('div', {class:'x', onclick:fn}, figli...)
const h = (t, a = {}, ...c) => {
  const e = document.createElement(t);
  for (const k in a) k.startsWith('on') ? e.addEventListener(k.slice(2), a[k])
    : k === 'class' ? e.className = a[k] : e.setAttribute(k, a[k]);
  e.append(...c.flat().filter(x => x != null && x !== false));
  return e;
};
const toast = m => { const t = $('#toast'); t.textContent = m; t.classList.add('on');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 2600); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const numOf = c => parseFloat(c.num) || 0;
const sortCh = a => a.sort((x, y) => numOf(x) - numOf(y));
const pad = n => String(n).padStart(4, '0');
const toDataURL = b => new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); });

// Impostazioni salvate in localStorage: quality = 'saver' | 'data', proxy = modello con {url}
const CFG = Object.assign({ quality: 'saver', proxy: '', theme: 'notte', acc: '', bgo: 70, sort: 'recent' }, JSON.parse(localStorage.getItem('cfg') || '{}'));
const saveCfg = () => localStorage.setItem('cfg', JSON.stringify(CFG));

/* ---------- 2. DATABASE (IndexedDB) ----------
   manga:    {id,title,cover(Blob),coverUrl,status,lang,lastRead}
   chapters: {id,mangaId,num,title,pages,read,page,off,dl,local}
   pages:    {key:'capId:0001',chapterId,n,blob}  <- immagini offline */
const DB = (() => {
  let db;
  const open = () => new Promise((res, rej) => {
    const r = indexedDB.open('manga-pwa', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('manga', { keyPath: 'id' });
      d.createObjectStore('chapters', { keyPath: 'id' }).createIndex('byManga', 'mangaId');
      d.createObjectStore('pages', { keyPath: 'key' }).createIndex('byChapter', 'chapterId');
    };
    r.onsuccess = () => { db = r.result; res(); };
    r.onerror = () => rej(r.error);
  });
  const run = (s, mode, fn) => new Promise((res, rej) => {
    const r = fn(db.transaction(s, mode).objectStore(s));
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  return {
    open,
    get: (s, k) => run(s, 'readonly', o => o.get(k)),
    all: s => run(s, 'readonly', o => o.getAll()),
    put: (s, v) => run(s, 'readwrite', o => o.put(v)),
    del: (s, k) => run(s, 'readwrite', o => o.delete(k)),
    byIndex: (s, i, k) => run(s, 'readonly', o => o.index(i).getAll(k)),
    // Elimina tutte le pagine scaricate di un capitolo
    async purge(cid) {
      const keys = await run('pages', 'readonly', o => o.index('byChapter').getAllKeys(cid));
      for (const k of keys) await this.del('pages', k);
    },
  };
})();

/* ---------- 3. RETE E API MANGADEX ---------- */
const API = 'https://api.mangadex.org';
let viaProxyOnly = false; // diventa true quando la richiesta diretta fallisce e il proxy funziona
const proxied = u => CFG.proxy.replace('{url}', encodeURIComponent(u));
// fetch con 3 tentativi. Prima prova diretta; se fallisce (CORS/rete) e c'è un proxy, riprova tramite proxy.
async function mdFetch(url) {
  let err;
  for (let t = 0; t < 3; t++) {
    const targets = !CFG.proxy ? [url] : viaProxyOnly ? [proxied(url)] : [url, proxied(url)];
    for (const u of targets) {
      try {
        const r = await fetch(u);
        if (r.status === 429) { err = new Error('troppe richieste, riprovo'); await sleep(1200 * (t + 1)); continue; }
        if (r.ok) { if (u !== url) viaProxyOnly = true; return r; }
        err = new Error('HTTP ' + r.status);
      } catch (e) { err = e; }
    }
    await sleep(400 * (t + 1));
  }
  throw new Error(err.message + (CFG.proxy ? '' : ' (se è un blocco CORS imposta un proxy in Impostazioni)'));
}
const jget = async u => { const j = await (await mdFetch(String(u))).json(); if (j.result === 'error') throw new Error('risposta API non valida'); return j; };

const MD = {
  async search(q, lang) {
    const u = new URL(API + '/manga');
    u.searchParams.set('title', q); u.searchParams.set('limit', 24);
    u.searchParams.set('order[relevance]', 'desc');
    u.searchParams.append('includes[]', 'cover_art');
    u.searchParams.append('availableTranslatedLanguage[]', lang);
    ['safe', 'suggestive'].forEach(r => u.searchParams.append('contentRating[]', r));
    const j = await jget(u);
    return j.data.map(d => {
      const f = d.relationships.find(r => r.type === 'cover_art')?.attributes?.fileName;
      return { id: d.id, status: d.attributes.status,
        title: d.attributes.title.en || Object.values(d.attributes.title)[0],
        cover: f ? `https://uploads.mangadex.org/covers/${d.id}/${f}.256.jpg` : '' };
    });
  },
  // Elenco capitoli nella lingua scelta (una sola versione per numero)
  async chapters(id, lang) {
    const out = [], seen = new Set();
    for (let off = 0; ; off += 500) {
      const u = new URL(`${API}/manga/${id}/feed`);
      u.searchParams.set('limit', 500); u.searchParams.set('offset', off);
      u.searchParams.set('order[chapter]', 'asc');
      u.searchParams.append('translatedLanguage[]', lang);
      ['safe', 'suggestive', 'erotica'].forEach(r => u.searchParams.append('contentRating[]', r));
      const j = await jget(u);
      for (const d of j.data) {
        const a = d.attributes, k = a.chapter || d.id;
        if (!a.pages || a.externalUrl || seen.has(k)) continue;
        seen.add(k); out.push({ id: d.id, num: a.chapter || '0', title: a.title || '', pages: a.pages });
      }
      if (off + 500 >= j.total) break;
    }
    return out;
  },
  // URL delle pagine. quality: 'saver' (ridotta, data-saver) oppure 'data' (originale)
  async pages(id, quality = CFG.quality) {
    const j = await jget(`${API}/at-home/server/${id}`), c = j.chapter;
    if (!c) throw new Error('capitolo non disponibile');
    const orig = quality === 'data';
    return (orig ? c.data : c.dataSaver).map(f => `${j.baseUrl}/${orig ? 'data' : 'data-saver'}/${c.hash}/${f}`);
  },
};

/* ---------- 4. LIBRERIA ---------- */
const coverUrls = [];
const coverOf = m => {
  if (m.cover) { const u = URL.createObjectURL(m.cover); coverUrls.push(u); return u; }
  return m.coverUrl || '';
};
// Stati di lettura e colore dell'etichetta sulla copertina
const STC = { 'Da leggere': '#5cc8ff', 'In lettura': '#8f86ff', 'In pausa': '#f0b45a', 'Completato': '#5fd08a', 'Wishlist': '#ff7ab6' };
const VIEWS = ['lib', 'browse', 'set'];
function go(v) {
  VIEWS.forEach(x => { $('#v-' + x).classList.toggle('hidden', x !== v); $('#t-' + x).classList.toggle('on', x === v); });
  $('#v-detail').classList.add('hidden');
  if (v === 'lib') renderLib();
  if (v === 'set') renderSet();
}
const byPos = (a, b) => (a.pos ?? 1e9) - (b.pos ?? 1e9) || a.title.localeCompare(b.title);
const SORTS = { recent: (a, b) => (b.lastRead || 0) - (a.lastRead || 0), title: (a, b) => a.title.localeCompare(b.title), manual: byPos };
let catFilter = '', reorder = false; // raccolta selezionata e modalità riordino
async function renderLib() {
  coverUrls.splice(0).forEach(URL.revokeObjectURL);
  const [ms, chs] = await Promise.all([DB.all('manga'), DB.all('chapters')]);
  const q = $('#q').value.trim().toLowerCase(), g = $('#grid');
  const cats = [...new Set(ms.map(m => m.cat).filter(Boolean))].sort();
  if (catFilter && !cats.includes(catFilter)) catFilter = '';
  $('#chips').hidden = !cats.length;
  $('#chips').replaceChildren(...['', ...cats].map(c => h('button', { class: catFilter === c ? 'on' : '', onclick: () => { catFilter = c; renderLib(); } }, c || 'Tutti')));
  const ro = reorder && CFG.sort === 'manual';
  $('#sort').value = CFG.sort; $('#reord').textContent = ro ? 'Fatto' : 'Riordina'; $('#reord').className = ro ? 'p' : '';
  const shown = ms.filter(m => m.title.toLowerCase().includes(q) && (!catFilter || m.cat === catFilter)).sort(SORTS[CFG.sort] || SORTS.recent);
  g.replaceChildren();
  shown.forEach(m => {
    const cs = chs.filter(c => c.mangaId === m.id);
    const unread = cs.filter(c => !c.read).length, dl = cs.filter(c => c.dl).length;
    g.append(h('div', { class: 'card', onclick: () => openDetail(m.id) },
      h('div', { class: 'cov', style: `background-image:url(${coverOf(m)})` },
        unread ? h('span', { class: 'b b1' }, unread) : null,
        dl ? h('span', { class: 'b b2' }, '⬇' + dl) : null,
        ro ? h('div', { class: 'mvb' }, h('button', { onclick: e => { e.stopPropagation(); moveManga(m.id, -1, shown); } }, '◀'),
          h('button', { onclick: e => { e.stopPropagation(); moveManga(m.id, 1, shown); } }, '▶')) : null,
        h('span', { class: 'st', style: 'background:' + (STC[m.status] || '#8a8aa0') }, m.status || '')),
      h('div', { class: 't' }, m.title)));
  });
  $('#empty').hidden = ms.length > 0;
}
// Sposta una serie di una posizione nell'ordine manuale (anche dentro una raccolta)
async function moveManga(id, d, shown) {
  const all = (await DB.all('manga')).sort(byPos); all.forEach((m, i) => m.pos = i);
  const ids = shown.map(m => m.id), k = ids.indexOf(id), j = k + d;
  if (j < 0 || j >= ids.length) return;
  const a = all.find(m => m.id === ids[k]), b = all.find(m => m.id === ids[j]);
  [a.pos, b.pos] = [b.pos, a.pos];
  for (const m of all) await DB.put('manga', m);
  renderLib();
}

/* ---------- 5. DETTAGLIO & DOWNLOAD ---------- */
let cur = null; // id del manga aperto
async function openDetail(id) { cur = id; $('#v-detail').classList.remove('hidden'); await renderDetail(); }
async function renderDetail() {
  const m = await DB.get('manga', cur);
  if (!m) return;
  const cs = sortCh(await DB.byIndex('chapters', 'byManga', cur));
  $('#dcov').style.backgroundImage = `url(${coverOf(m)})`;
  $('#dtitle').textContent = m.title;
  $('#dstatus').value = m.status;
  $('#dadd').hidden = !m.id.startsWith('local-');
  $('#etitle').value = m.title; $('#ecat').value = m.cat || '';
  $('#cats').replaceChildren(...[...new Set((await DB.all('manga')).map(x => x.cat).filter(Boolean))].map(c => h('option', { value: c })));
  // "Riprendi" porta al primo capitolo non letto (con la sua pagina salvata)
  const next = cs.find(c => !c.read), tgt = next || cs[0];
  const rb = $('#resume');
  rb.textContent = !tgt ? 'Nessun capitolo' : next ? `Riprendi cap. ${tgt.num}${tgt.page ? ' · p.' + (tgt.page + 1) : ''}` : 'Rileggi dall\'inizio';
  rb.onclick = () => tgt && openReader(cur, tgt.id);
  $('#chs').replaceChildren(...cs.map(c => h('div', { class: 'row' + (c.read ? ' rd' : '') },
    h('div', { class: 'ri', onclick: () => openReader(cur, c.id) }, h('b', {}, 'Cap. ' + c.num), c.title ? ' ' + c.title : '',
      c.page && !c.read ? ` · p.${c.page + 1}` : ''),
    h('button', { onclick: async () => { c.read = !c.read; c.page = 0; c.off = 0; await DB.put('chapters', c); renderDetail(); } }, c.read ? '✓' : '○'),
    c.local ? h('span', { class: 'mut' }, 'Locale')
      : h('button', { id: 'd' + c.id, onclick: () => c.dl ? rmDl(c) : dlChapter(c) }, c.dl ? 'Scaricato' : '⬇'))));
}
// Scarica le pagine di un capitolo in IndexedDB (3 alla volta, con la qualità scelta)
async function dlChapter(c, quiet) {
  const btn = document.getElementById('d' + c.id);
  try {
    const urls = await MD.pages(c.id); let n = 0;
    for (let i = 0; i < urls.length; i += 3)
      await Promise.all(urls.slice(i, i + 3).map(async (u, j) => {
        const blob = await (await mdFetch(u)).blob();
        await DB.put('pages', { key: c.id + ':' + pad(i + j), chapterId: c.id, n: i + j, blob });
        if (btn) btn.textContent = ++n + '/' + urls.length;
      }));
    c.dl = true; c.pages = urls.length; await DB.put('chapters', c);
  } catch (e) { toast('Download fallito: ' + e.message); await DB.purge(c.id); }
  if (!quiet) renderDetail();
}
async function rmDl(c) {
  if (!confirm('Rimuovere il download del cap. ' + c.num + '?')) return;
  await DB.purge(c.id); c.dl = false; await DB.put('chapters', c); renderDetail();
}
async function dlAll() {
  const cs = (await DB.byIndex('chapters', 'byManga', cur)).filter(c => !c.dl && !c.local);
  if (!cs.length) return toast('Tutto già scaricato');
  if (!confirm(`Scaricare ${cs.length} capitoli?`)) return;
  for (const c of sortCh(cs)) { toast('Scarico cap. ' + c.num); await dlChapter(c, true); }
  toast('Download completato'); renderDetail();
}
async function rmManga() {
  if (!confirm('Eliminare la serie e i download?')) return;
  for (const c of await DB.byIndex('chapters', 'byManga', cur)) { await DB.purge(c.id); await DB.del('chapters', c.id); }
  await DB.del('manga', cur); go('lib');
}

/* ---------- 6. SFOGLIA & IMPORT ---------- */
async function doSearch() {
  const q = $('#bq').value.trim(), box = $('#res');
  if (!q) return;
  box.textContent = 'Ricerca…';
  try {
    const rs = await MD.search(q, $('#lang').value);
    if (!rs.length) return box.textContent = 'Nessun risultato in questa lingua.';
    box.replaceChildren(...rs.map(r => h('div', { class: 'res', onclick: () => addManga(r) },
      h('img', { src: r.cover, alt: '' }), h('div', {}, h('b', {}, r.title), h('small', {}, r.status)),
      h('span', { class: 'add' }, 'Aggiungi'),
      h('span', { class: 'add', onclick: e => { e.stopPropagation(); addManga(r, 'Wishlist', false); } }, '♡'))));
  } catch (e) { box.textContent = 'Errore di rete: ' + e.message; }
}
async function addManga(r, status = 'Da leggere', open = true) {
  const lang = $('#lang').value;
  const isNew = !await DB.get('manga', r.id);
  if (isNew) {
    toast('Aggiungo…');
    try {
      const cs = await MD.chapters(r.id, lang);
      if (!cs.length) return toast('Nessun capitolo scaricabile in questa lingua');
      let cover = null; try { cover = await (await mdFetch(r.cover)).blob(); } catch { /* resta coverUrl */ }
      await DB.put('manga', { id: r.id, title: r.title, cover, coverUrl: r.cover, status, lang, lastRead: Date.now() });
      for (const c of cs) await DB.put('chapters', { ...c, mangaId: r.id, read: false, page: 0, off: 0, dl: false });
    } catch (e) { return toast('Errore: ' + e.message); }
  }
  if (open) { go('lib'); openDetail(r.id); } else toast(isNew ? 'Aggiunta alla Wishlist' : 'Già in libreria');
}
// Import di immagini locali (da Foto/File). iOS non permette di scegliere una cartella intera:
// si selezionano le immagini. Il foglio "Importa capitoli" resta aperto, così si importano
// più capitoli nella stessa serie senza creare una scheda per ognuno.
const nextNum = async mid => {
  const cs = mid === 'new' ? [] : await DB.byIndex('chapters', 'byManga', mid);
  return cs.length ? Math.floor(Math.max(...cs.map(numOf))) + 1 : 1;
};
async function openImport(mid) { await fillImport(mid); $('#ilog').textContent = ''; $('#v-imp').classList.remove('hidden'); }
// Riempie l'elenco delle serie locali e propone il prossimo numero di capitolo
async function fillImport(sel) {
  const ms = (await DB.all('manga')).filter(m => m.id.startsWith('local-')).sort((a, b) => (b.lastRead || 0) - (a.lastRead || 0));
  $('#isr').replaceChildren(h('option', { value: 'new' }, '＋ Nuova serie'), ...ms.map(m => h('option', { value: m.id }, m.title)));
  $('#isr').value = ms.some(m => m.id === sel) ? sel : ms.length ? ms[0].id : 'new';
  await syncImport();
}
async function syncImport() {
  const mid = $('#isr').value;
  $('#ititle').hidden = mid !== 'new';
  $('#inum').value = await nextNum(mid);
}
async function importLocal(files) {
  files = [...files].filter(f => f.type.startsWith('image/'))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  if (!files.length) return toast('Nessuna immagine selezionata');
  let mid = $('#isr').value;
  if (mid === 'new') {
    const t = $('#ititle').value.trim();
    if (!t) return toast('Scrivi il titolo della nuova serie');
    mid = 'local-' + t.toLowerCase().replace(/\W+/g, '-');
    if (!await DB.get('manga', mid)) await DB.put('manga', { id: mid, title: t, cover: files[0], status: 'Da leggere', lastRead: Date.now() });
  }
  const pp = parseInt($('#ipp').value) || files.length;              // pagine per capitolo
  const start = parseFloat($('#inum').value.replace(',', '.')) || 1; // primo numero di capitolo
  const existing = await DB.byIndex('chapters', 'byManga', mid), done = [];
  for (let k = 0; k * pp < files.length; k++) {
    const num = String(start + k), part = files.slice(k * pp, (k + 1) * pp), dup = existing.find(c => c.num === num);
    if (dup) {
      if (!confirm(`Il cap. ${num} esiste già. Sostituirlo?`)) continue;
      await DB.purge(dup.id); await DB.del('chapters', dup.id);
    }
    const cid = 'loc-' + Date.now() + '-' + k;
    for (let i = 0; i < part.length; i++) await DB.put('pages', { key: cid + ':' + pad(i), chapterId: cid, n: i, blob: part[i] });
    await DB.put('chapters', { id: cid, mangaId: mid, num, title: '', pages: part.length, read: false, page: 0, off: 0, dl: true, local: true });
    done.push(`Cap. ${num} importato (${part.length} pagine)`);
  }
  if (!done.length) return;
  const m = await DB.get('manga', mid); m.lastRead = Date.now(); await DB.put('manga', m);
  const log = $('#ilog').textContent; $('#ipp').value = '';
  await fillImport(mid); // aggiorna la serie selezionata e il numero successivo
  $('#ilog').textContent = (log ? log + '\n' : '') + done.join('\n');
  toast(done.length > 1 ? done.length + ' capitoli importati' : done[0]);
}

/* ---------- 7. IMPOSTAZIONI & BACKUP ---------- */
async function renderSet() {
  $('#cq').value = CFG.quality; $('#px').value = CFG.proxy;
  $('#cth').value = CFG.theme; $('#cacc').value = CFG.acc || THEMES[CFG.theme].acc; $('#bgo').value = CFG.bgo;
  try { const e = await navigator.storage.estimate();
    $('#usage').textContent = `Spazio usato: ${(e.usage / 1048576).toFixed(0)} MB su ${(e.quota / 1048576).toFixed(0)} MB disponibili`; } catch { $('#usage').textContent = ''; }
}
async function testConn() {
  viaProxyOnly = false; toast('Provo la connessione…');
  try { await (await mdFetch(API + '/ping')).text(); toast(viaProxyOnly ? 'MangaDex raggiungibile tramite proxy' : 'MangaDex raggiungibile (diretto)'); }
  catch (e) { toast('Non raggiungibile: ' + e.message); }
}
// Esporta libreria, copertine e progresso (non le pagine scaricate né i capitoli locali)
async function exportBackup() {
  const [ms, cs] = await Promise.all([DB.all('manga'), DB.all('chapters')]);
  const keep = cs.filter(c => !c.local), ids = new Set(keep.map(c => c.mangaId));
  const manga = await Promise.all(ms.filter(m => ids.has(m.id)).map(async m => ({ ...m, cover: m.cover ? await toDataURL(m.cover) : null })));
  const data = { app: 'manga-pwa', v: 1, date: new Date().toISOString(), cfg: CFG, bg: localStorage.getItem('bgimg'), icon: localStorage.getItem('icon'), manga, chapters: keep.map(c => ({ ...c, dl: false })) };
  const f = new File([JSON.stringify(data)], `manga-backup-${data.date.slice(0, 10)}.json`, { type: 'application/json' });
  // Su iPhone il foglio di condivisione permette di salvare in File / iCloud
  if (navigator.canShare?.({ files: [f] })) {
    try { await navigator.share({ files: [f] }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = h('a', { href: URL.createObjectURL(f), download: f.name }); document.body.append(a); a.click(); a.remove();
}
// Ripristino: unisce il backup ai dati esistenti, mantenendo i download già presenti
async function importBackup(file) {
  try {
    const d = JSON.parse(await file.text());
    if (d.app !== 'manga-pwa' || !Array.isArray(d.manga)) throw new Error('file non valido');
    if (!confirm(`Ripristinare ${d.manga.length} serie e ${d.chapters.length} capitoli? I dati esistenti vengono uniti.`)) return;
    for (const m of d.manga) {
      const old = await DB.get('manga', m.id);
      m.cover = m.cover ? await (await fetch(m.cover)).blob() : old?.cover || null;
      await DB.put('manga', { ...old, ...m });
    }
    for (const c of d.chapters) {
      const old = await DB.get('chapters', c.id);
      await DB.put('chapters', old ? { ...old, read: c.read, page: c.page, off: c.off || 0 } : c);
    }
    Object.assign(CFG, d.cfg || {}); saveCfg();
    try { d.bg && localStorage.setItem('bgimg', d.bg); d.icon && localStorage.setItem('icon', d.icon); } catch { /* spazio esaurito */ }
    applyTheme(); applyIcon();
    toast('Backup ripristinato'); go('lib');
  } catch (e) { toast('Ripristino fallito: ' + e.message); }
}

/* ---------- 7b. PERSONALIZZAZIONE ---------- */
// Ridimensiona un'immagine scelta dall'utente. o.square: ritaglio quadrato max×max (icone)
function shrink(file, max, o = {}) {
  return new Promise((res, rej) => {
    const im = new Image(), u = URL.createObjectURL(file);
    im.onerror = () => rej(new Error('immagine non leggibile'));
    im.onload = () => {
      URL.revokeObjectURL(u);
      const c = document.createElement('canvas'), x = c.getContext('2d');
      if (o.square) { const q = Math.min(im.width, im.height); c.width = c.height = max;
        x.drawImage(im, (im.width - q) / 2, (im.height - q) / 2, q, q, 0, 0, max, max); }
      else { const k = Math.min(1, max / Math.max(im.width, im.height)); c.width = im.width * k; c.height = im.height * k; x.drawImage(im, 0, 0, c.width, c.height); }
      c.toBlob(b => b ? res(b) : rej(new Error('conversione fallita')), o.type || 'image/jpeg', o.q || .82);
    };
    im.src = u;
  });
}
const THEMES = {
  notte:      { bg: '#0b0b0f', surf: '#15151d', line: '#262633', acc: '#8f86ff' },
  mezzanotte: { bg: '#070b14', surf: '#0f1624', line: '#1d2940', acc: '#5cc8ff' },
  foresta:    { bg: '#08100d', surf: '#111b17', line: '#1f2e28', acc: '#5fd08a' },
  viola:      { bg: '#0e0a14', surf: '#1a1424', line: '#2c2340', acc: '#c58bff' },
  grafite:    { bg: '#111111', surf: '#1b1b1b', line: '#2c2c2c', acc: '#f0b45a' },
  amoled:     { bg: '#000000', surf: '#0a0a0a', line: '#1c1c1c', acc: '#8f86ff' },
};
// Applica tema, accento e sfondo (l'immagine sta in localStorage, già ridimensionata)
function applyTheme() {
  const t = THEMES[CFG.theme] || THEMES.notte, st = document.documentElement.style;
  st.setProperty('--bg', t.bg); st.setProperty('--surf', t.surf); st.setProperty('--line', t.line); st.setProperty('--acc', CFG.acc || t.acc);
  const img = localStorage.getItem('bgimg'), n = parseInt(t.bg.slice(1), 16), ov = `rgba(${n >> 16},${n >> 8 & 255},${n & 255},${CFG.bgo / 100})`;
  img ? st.setProperty('--page', `linear-gradient(${ov},${ov}),url(${img}) center/cover no-repeat`) : st.removeProperty('--page');
  document.querySelector('meta[name=theme-color]').content = t.bg;
}
const applyIcon = () => { document.querySelector('link[rel=apple-touch-icon]').href = localStorage.getItem('icon') || 'apple-touch-icon.png'; };
async function pickImage(file, max, key, o) {
  if (!file) return;
  try { localStorage.setItem(key, await toDataURL(await shrink(file, max, o))); applyTheme(); applyIcon(); return true; }
  catch (e) { toast('Impossibile usare l\'immagine: ' + e.message); }
}
// Modifica della serie aperta nel dettaglio (nome, raccolta, copertina)
async function editMeta(fn) { const m = await DB.get('manga', cur); fn(m); await DB.put('manga', m); renderDetail(); }

/* ---------- 8. READER ----------
   Modalità: 'v' continuo verticale | 's' pagina singola | 'r' pagina singola da destra a sinistra */
const MODES = { v: 'Continuo', s: 'Singola', r: 'RTL' };
const R = { mode: MODES[localStorage.getItem('mode')] ? localStorage.getItem('mode') : 'v', urls: [], i: 0, off: 0, lock: false };
async function openReader(mid, cid) {
  const m = await DB.get('manga', mid), c = await DB.get('chapters', cid);
  Object.assign(R, { m, c, blobs: c.dl, list: sortCh(await DB.byIndex('chapters', 'byManga', mid)) });
  try {
    R.urls = c.dl ? (await DB.byIndex('pages', 'byChapter', cid)).sort((a, b) => a.n - b.n).map(p => URL.createObjectURL(p.blob))
      : await MD.pages(cid);
  } catch (e) { return toast('Capitolo non caricabile: ' + e.message); }
  // Ripresa: pagina + posizione dentro la pagina (se il capitolo non è già finito)
  R.i = c.read ? 0 : Math.min(c.page || 0, R.urls.length - 1);
  R.off = c.read ? 0 : c.off || 0;
  $('#reader').classList.remove('hidden', 'hide');
  drawReader();
}
async function drawReader() {
  const s = $('#scroll'); s.replaceChildren(); s.className = R.mode; s.onscroll = null;
  $('#rt').textContent = `Cap. ${R.c.num} · ${R.m.title}`;
  $('#mode').textContent = MODES[R.mode];
  const sk = $('#seek'); sk.max = R.urls.length - 1; sk.style.direction = R.mode === 'r' ? 'rtl' : 'ltr';
  ui();
  if (R.mode === 'v') return drawVertical(s);
  R.off = 0; s.append(h('img', { src: R.urls[R.i], alt: '' })); preload();
}
// Verticale: le pagine sopra quella da riprendere vengono caricate per prime, così le altezze
// sono note e lo scroll cade esattamente dove avevi lasciato, anche nei capitoli lunghi.
async function drawVertical(s) {
  R.lock = true;
  const ims = R.urls.map((u, i) => {
    const im = h('img', { 'data-i': i, alt: '', loading: i <= R.i + 2 ? 'eager' : 'lazy' });
    im.onload = () => im.style.minHeight = 0;
    im.src = u; s.append(im); return im;
  });
  await Promise.race([Promise.all(ims.slice(0, R.i + 1).map(im => im.decode().catch(() => {}))), sleep(6000)]);
  await new Promise(requestAnimationFrame);
  const t = ims[R.i];
  s.scrollTop = t.offsetTop + R.off * t.offsetHeight;
  setTimeout(() => { R.lock = false; s.onscroll = () => { if (!R.lock) { cancelAnimationFrame(R.raf); R.raf = requestAnimationFrame(trackScroll); } }; }, 400);
}
// Calcola pagina corrente (quella sulla linea al 40% dello schermo) e frazione già scorsa
function trackScroll() {
  const s = $('#scroll'), ims = s.children, y = s.scrollTop + s.clientHeight * .4;
  let lo = 0, hi = ims.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (ims[mid].offsetTop <= y) lo = mid; else hi = mid - 1; }
  const im = ims[lo];
  R.i = lo; R.off = Math.max(0, Math.min(1, (s.scrollTop - im.offsetTop) / (im.offsetHeight || 1)));
  ui(); save();
}
function ui() { $('#cnt').textContent = `${R.i + 1} / ${R.urls.length}`; $('#seek').value = R.i; }
const preload = () => { for (const k of [1, 2]) if (R.urls[R.i + k]) new Image().src = R.urls[R.i + k]; };
// Pagina singola / RTL: vai alla pagina i
function goPage(i) {
  if (i < 0 || i >= R.urls.length) return toast(i < 0 ? 'Inizio capitolo' : 'Fine capitolo');
  R.i = i; R.off = 0; $('#scroll img').src = R.urls[i]; ui(); preload(); save();
}
// Salvataggio automatico di pagina e posizione (con piccolo ritardo)
function save() { clearTimeout(R.t); R.t = setTimeout(persist, 400); }
async function persist() {
  if (!R.c || $('#reader').classList.contains('hidden')) return;
  R.c.page = R.i; R.c.off = R.off || 0;
  if (R.i >= R.urls.length - 1) R.c.read = true;
  R.m.lastRead = Date.now();
  if (R.m.status === 'Da leggere' || R.m.status === 'Wishlist') R.m.status = 'In lettura'; // primo avvio della lettura
  await DB.put('chapters', R.c); await DB.put('manga', R.m);
}
async function closeReader() {
  clearTimeout(R.t); await persist();
  R.blobs && R.urls.forEach(URL.revokeObjectURL);
  $('#reader').classList.add('hidden'); $('#scroll').replaceChildren();
  renderLib(); if (!$('#v-detail').classList.contains('hidden')) renderDetail();
}
async function stepCh(d) {
  const n = R.list[R.list.findIndex(x => x.id === R.c.id) + d];
  if (!n) return toast(d > 0 ? 'Ultimo capitolo' : 'Primo capitolo');
  const mid = R.m.id; await closeReader(); openReader(mid, n.id);
}

/* ---------- 9. AVVIO ---------- */
(async () => {
  await DB.open();
  applyTheme(); applyIcon();
  navigator.storage?.persist?.(); // chiede a iOS di non svuotare i dati
  $('#t-lib').onclick = () => go('lib'); $('#t-browse').onclick = () => go('browse'); $('#t-set').onclick = () => go('set');
  $('#q').oninput = renderLib;
  $('#go').onclick = doSearch; $('#bq').onkeydown = e => e.key === 'Enter' && doSearch();
  $('#imp').onclick = () => openImport();
  $('#dadd').onclick = () => openImport(cur);
  $('#isr').onchange = syncImport; $('#ipick').onclick = () => $('#file').click();
  $('#ix').onclick = () => { const mid = $('#isr').value; $('#v-imp').classList.add('hidden'); go('lib'); if (mid !== 'new') openDetail(mid); };
  $('#file').onchange = e => { importLocal(e.target.files); e.target.value = ''; };
  // Impostazioni e backup
  $('#cq').onchange = e => { CFG.quality = e.target.value; saveCfg(); };
  $('#px').onchange = e => { CFG.proxy = e.target.value.trim(); viaProxyOnly = false; saveCfg(); };
  $('#ptest').onclick = testConn; $('#bexp').onclick = exportBackup;
  $('#bimp').onclick = () => $('#bfile').click();
  $('#bfile').onchange = e => { e.target.files[0] && importBackup(e.target.files[0]); e.target.value = ''; };
  // Aspetto
  $('#cth').onchange = e => { CFG.theme = e.target.value; CFG.acc = ''; saveCfg(); applyTheme(); renderSet(); };
  $('#cacc').oninput = e => { CFG.acc = e.target.value; saveCfg(); applyTheme(); };
  $('#bgo').oninput = e => { CFG.bgo = +e.target.value; saveCfg(); applyTheme(); };
  $('#bgp').onclick = () => $('#bgfile').click();
  $('#bgfile').onchange = async e => { await pickImage(e.target.files[0], 1200, 'bgimg', { q: .7 }); e.target.value = ''; };
  $('#bgr').onclick = () => { localStorage.removeItem('bgimg'); applyTheme(); };
  $('#icp').onclick = () => $('#icfile').click();
  $('#icfile').onchange = async e => {
    if (await pickImage(e.target.files[0], 180, 'icon', { square: true, type: 'image/png' }))
      toast(navigator.standalone ? 'Per cambiare l\'icona della Home apri l\'app da Safari e riaggiungila' : 'Icona pronta: ora aggiungi l\'app alla Home da Safari');
    e.target.value = '';
  };
  $('#icr').onclick = () => { localStorage.removeItem('icon'); applyIcon(); };
  // Libreria: ordinamento e riordino manuale
  $('#sort').onchange = e => { CFG.sort = e.target.value; if (CFG.sort !== 'manual') reorder = false; saveCfg(); renderLib(); };
  $('#reord').onclick = () => { if (CFG.sort !== 'manual') { CFG.sort = 'manual'; saveCfg(); reorder = true; } else reorder = !reorder; renderLib(); };
  // Dettaglio: personalizza serie
  $('#etitle').onchange = e => e.target.value.trim() ? editMeta(m => m.title = e.target.value.trim()) : renderDetail();
  $('#ecat').onchange = e => editMeta(m => { const v = e.target.value.trim(); v ? m.cat = v : delete m.cat; });
  $('#ecov').onclick = () => $('#covfile').click();
  $('#covfile').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try { const b = await shrink(f, 600); await editMeta(m => m.cover = b); toast('Copertina aggiornata'); } catch (x) { toast(x.message); }
  };
  $('#ecovr').onclick = async () => {
    const m = await DB.get('manga', cur);
    if (!m.coverUrl) return toast('Nessuna copertina originale da ripristinare');
    try { m.cover = await (await mdFetch(m.coverUrl)).blob(); } catch { m.cover = null; } // senza rete usa l'indirizzo online
    await DB.put('manga', m); renderDetail(); toast('Copertina originale ripristinata');
  };
  // Dettaglio
  $('#back').onclick = () => { $('#v-detail').classList.add('hidden'); renderLib(); };
  $('#dstatus').onchange = async e => { const m = await DB.get('manga', cur); m.status = e.target.value; await DB.put('manga', m); };
  $('#dlall').onclick = dlAll; $('#rm').onclick = rmManga;
  // Reader
  $('#rx').onclick = closeReader; $('#prev').onclick = () => stepCh(-1); $('#next').onclick = () => stepCh(1);
  $('#mode').onclick = () => { const k = Object.keys(MODES); R.mode = k[(k.indexOf(R.mode) + 1) % k.length];
    localStorage.setItem('mode', R.mode); drawReader(); };
  $('#seek').oninput = e => { // slider pagine
    const i = +e.target.value;
    if (R.mode !== 'v') return goPage(i);
    R.i = i; R.off = 0; ui(); $('#scroll').children[i]?.scrollIntoView(); save();
  };
  // Tocco: al centro mostra/nasconde le barre; nelle modalità a pagina i lati cambiano pagina
  // (in RTL il lato sinistro va avanti). Lo swipe orizzontale fa lo stesso.
  const dir = () => R.mode === 'r' ? -1 : 1;
  $('#scroll').onclick = e => {
    if (R.mode !== 'v') { const x = e.clientX / innerWidth; if (x < .3) return goPage(R.i - dir()); if (x > .7) return goPage(R.i + dir()); }
    $('#reader').classList.toggle('hide');
  };
  let tx, ty;
  $('#scroll').addEventListener('touchstart', e => { tx = e.touches[0].clientX; ty = e.touches[0].clientY; }, { passive: true });
  $('#scroll').addEventListener('touchend', e => {
    if (R.mode === 'v') return;
    const dx = e.changedTouches[0].clientX - tx, dy = e.changedTouches[0].clientY - ty;
    if (Math.abs(dx) > 60 && Math.abs(dy) < 50) goPage(R.i + (dx < 0 ? 1 : -1) * dir());
  }, { passive: true });
  // iOS può chiudere l'app senza preavviso: salva appena va in background
  document.addEventListener('visibilitychange', () => document.hidden && persist());
  addEventListener('pagehide', persist);
  renderLib();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
})();
