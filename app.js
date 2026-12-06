'use strict';
/* =====================================================================
   Manga PWA - app.js
   Sezioni: 1 Utilità | 2 Database (IndexedDB) | 3 API MangaDex |
            4 Libreria | 5 Dettaglio & download | 6 Sfoglia & import |
            7 Reader | 8 Avvio
   ===================================================================== */

/* ---------- 1. UTILITÀ ---------- */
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
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 2400); };
const numOf = c => parseFloat(c.num) || 0;
const sortCh = a => a.sort((x, y) => numOf(x) - numOf(y));
const pad = n => String(n).padStart(4, '0');

/* ---------- 2. DATABASE (IndexedDB) ----------
   manga:    {id,title,cover(Blob),coverUrl,status,lang,lastRead}
   chapters: {id,mangaId,num,title,pages,read,page,dl,local}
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

/* ---------- 3. API MANGADEX ---------- */
const API = 'https://api.mangadex.org';
const MD = {
  async search(q, lang) {
    const u = new URL(API + '/manga');
    u.searchParams.set('title', q); u.searchParams.set('limit', 24);
    u.searchParams.set('order[relevance]', 'desc');
    u.searchParams.append('includes[]', 'cover_art');
    u.searchParams.append('availableTranslatedLanguage[]', lang);
    ['safe', 'suggestive'].forEach(r => u.searchParams.append('contentRating[]', r));
    const j = await (await fetch(u)).json();
    if (j.result === 'error') throw new Error('API');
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
      const j = await (await fetch(u)).json();
      if (j.result === 'error') throw new Error('API');
      for (const d of j.data) {
        const a = d.attributes, k = a.chapter || d.id;
        if (!a.pages || a.externalUrl || seen.has(k)) continue;
        seen.add(k); out.push({ id: d.id, num: a.chapter || '0', title: a.title || '', pages: a.pages });
      }
      if (off + 500 >= j.total) break;
    }
    return out;
  },
  // URL delle pagine. dataSaver = qualità ridotta (meno spazio); usa c.data per l'originale
  async pages(id) {
    const j = await (await fetch(`${API}/at-home/server/${id}`)).json();
    if (!j.chapter) throw new Error('capitolo non disponibile');
    return j.chapter.dataSaver.map(f => `${j.baseUrl}/data-saver/${j.chapter.hash}/${f}`);
  },
};

/* ---------- 4. LIBRERIA ---------- */
const coverUrls = [];
const coverOf = m => {
  if (m.cover) { const u = URL.createObjectURL(m.cover); coverUrls.push(u); return u; }
  return m.coverUrl || '';
};
function go(v) {
  ['lib', 'browse'].forEach(x => { $('#v-' + x).classList.toggle('hidden', x !== v); $('#t-' + x).classList.toggle('on', x === v); });
  $('#v-detail').classList.add('hidden');
  if (v === 'lib') renderLib();
}
async function renderLib() {
  coverUrls.splice(0).forEach(URL.revokeObjectURL);
  const [ms, chs] = await Promise.all([DB.all('manga'), DB.all('chapters')]);
  const q = $('#q').value.trim().toLowerCase(), g = $('#grid');
  g.replaceChildren();
  ms.filter(m => m.title.toLowerCase().includes(q)).sort((a, b) => (b.lastRead || 0) - (a.lastRead || 0)).forEach(m => {
    const cs = chs.filter(c => c.mangaId === m.id);
    const unread = cs.filter(c => !c.read).length, dl = cs.filter(c => c.dl).length;
    g.append(h('div', { class: 'card', onclick: () => openDetail(m.id) },
      h('div', { class: 'cov', style: `background-image:url(${coverOf(m)})` },
        unread ? h('span', { class: 'b b1' }, unread) : null,
        dl ? h('span', { class: 'b b2' }, '⬇' + dl) : null),
      h('div', { class: 't' }, m.title)));
  });
  $('#empty').hidden = ms.length > 0;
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
  // "Riprendi" porta al primo capitolo non letto (con la sua pagina salvata)
  const next = cs.find(c => !c.read), tgt = next || cs[0];
  const rb = $('#resume');
  rb.textContent = !tgt ? 'Nessun capitolo' : next ? `Riprendi cap. ${tgt.num}${tgt.page ? ' · p.' + (tgt.page + 1) : ''}` : 'Rileggi dall\'inizio';
  rb.onclick = () => tgt && openReader(cur, tgt.id);
  $('#chs').replaceChildren(...cs.map(c => h('div', { class: 'row' + (c.read ? ' rd' : '') },
    h('div', { class: 'ri', onclick: () => openReader(cur, c.id) }, h('b', {}, 'Cap. ' + c.num), c.title ? ' ' + c.title : '',
      c.page && !c.read ? ` · p.${c.page + 1}` : ''),
    h('button', { onclick: async () => { c.read = !c.read; c.page = 0; await DB.put('chapters', c); renderDetail(); } }, c.read ? '✓' : '○'),
    c.local ? h('span', { class: 'mut' }, 'Locale')
      : h('button', { id: 'd' + c.id, onclick: () => c.dl ? rmDl(c) : dlChapter(c) }, c.dl ? 'Scaricato' : '⬇'))));
}
// Scarica le pagine di un capitolo in IndexedDB (3 alla volta)
async function dlChapter(c, quiet) {
  const btn = document.getElementById('d' + c.id);
  try {
    const urls = await MD.pages(c.id); let n = 0;
    for (let i = 0; i < urls.length; i += 3)
      await Promise.all(urls.slice(i, i + 3).map(async (u, j) => {
        const r = await fetch(u); if (!r.ok) throw new Error(r.status);
        await DB.put('pages', { key: c.id + ':' + pad(i + j), chapterId: c.id, n: i + j, blob: await r.blob() });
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
      h('span', { class: 'add' }, 'Aggiungi'))));
  } catch (e) { box.textContent = 'Errore di rete: ' + e.message; }
}
async function addManga(r) {
  const lang = $('#lang').value;
  if (!await DB.get('manga', r.id)) {
    toast('Aggiungo…');
    try {
      const cs = await MD.chapters(r.id, lang);
      if (!cs.length) return toast('Nessun capitolo scaricabile in questa lingua');
      let cover = null; try { cover = await (await fetch(r.cover)).blob(); } catch { /* resta coverUrl */ }
      await DB.put('manga', { id: r.id, title: r.title, cover, coverUrl: r.cover, status: 'In lettura', lang, lastRead: Date.now() });
      for (const c of cs) await DB.put('chapters', { ...c, mangaId: r.id, read: false, page: 0, dl: false });
    } catch (e) { return toast('Errore: ' + e.message); }
  }
  go('lib'); openDetail(r.id);
}
// Import di immagini locali (da Foto/File): diventano un capitolo già "scaricato"
async function importLocal(files) {
  files = [...files].filter(f => f.type.startsWith('image/'))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  if (!files.length) return toast('Nessuna immagine selezionata');
  const title = (prompt('Titolo della serie?') || '').trim(); if (!title) return;
  const num = prompt('Numero del capitolo?', '1') || '1';
  const mid = 'local-' + title.toLowerCase().replace(/\W+/g, '-');
  if (!await DB.get('manga', mid)) await DB.put('manga', { id: mid, title, cover: files[0], status: 'In lettura', lastRead: Date.now() });
  const cid = 'loc-' + Date.now();
  for (let i = 0; i < files.length; i++) await DB.put('pages', { key: cid + ':' + pad(i), chapterId: cid, n: i, blob: files[i] });
  await DB.put('chapters', { id: cid, mangaId: mid, num, title: '', pages: files.length, read: false, page: 0, dl: true, local: true });
  toast('Importato'); go('lib'); openDetail(mid);
}

/* ---------- 7. READER ---------- */
const R = { mode: localStorage.getItem('mode') || 'v', urls: [], i: 0, lock: false }; // v = continuo, s = pagina singola
async function openReader(mid, cid) {
  const m = await DB.get('manga', mid), c = await DB.get('chapters', cid);
  Object.assign(R, { m, c, blobs: c.dl, list: sortCh(await DB.byIndex('chapters', 'byManga', mid)) });
  try {
    R.urls = c.dl ? (await DB.byIndex('pages', 'byChapter', cid)).sort((a, b) => a.n - b.n).map(p => URL.createObjectURL(p.blob))
      : await MD.pages(cid);
  } catch (e) { return toast('Capitolo non caricabile: ' + e.message); }
  R.i = c.read ? 0 : Math.min(c.page || 0, R.urls.length - 1); // ripresa dall'ultima pagina
  $('#reader').classList.remove('hidden', 'hide');
  drawReader();
}
function drawReader() {
  const s = $('#scroll'); s.replaceChildren(); s.className = R.mode;
  $('#rt').textContent = `Cap. ${R.c.num} · ${R.m.title}`;
  $('#mode').textContent = R.mode === 'v' ? 'Continuo' : 'Singola';
  $('#seek').max = R.urls.length - 1;
  R.obs?.disconnect();
  if (R.mode === 'v') {
    R.lock = true; // ignora l'observer finché non abbiamo posizionato lo scroll
    // la pagina "corrente" è quella che attraversa la linea al 40% dello schermo
    R.obs = new IntersectionObserver(es => es.forEach(e => e.isIntersecting && setPage(+e.target.dataset.i)),
      { root: s, rootMargin: '-40% 0px -59% 0px' });
    R.urls.forEach((u, i) => { const im = h('img', { src: u, 'data-i': i, loading: 'lazy', alt: '' }); s.append(im); R.obs.observe(im); });
    requestAnimationFrame(() => { s.children[R.i]?.scrollIntoView(); setTimeout(() => R.lock = false, 600); });
  } else s.append(h('img', { src: R.urls[R.i], alt: '' }));
  ui();
}
function ui() { $('#cnt').textContent = `${R.i + 1} / ${R.urls.length}`; $('#seek').value = R.i; }
function setPage(i) { if (R.lock || i === R.i) return; R.i = i; ui(); save(); }
// Pagina singola: salta a i
function goPage(i) {
  if (i < 0 || i >= R.urls.length) return toast(i < 0 ? 'Inizio capitolo' : 'Fine capitolo');
  R.i = i; $('#scroll img').src = R.urls[i]; ui(); save();
}
// Salvataggio automatico di pagina/capitolo letto (con piccolo ritardo)
function save() { clearTimeout(R.t); R.t = setTimeout(persist, 400); }
async function persist() {
  if (!R.c) return;
  R.c.page = R.i; if (R.i >= R.urls.length - 1) R.c.read = true;
  R.m.lastRead = Date.now();
  await DB.put('chapters', R.c); await DB.put('manga', R.m);
}
async function closeReader() {
  clearTimeout(R.t); await persist();
  R.obs?.disconnect(); if (R.blobs) R.urls.forEach(URL.revokeObjectURL);
  $('#reader').classList.add('hidden'); $('#scroll').replaceChildren();
  renderLib(); if (!$('#v-detail').classList.contains('hidden')) renderDetail();
}
async function stepCh(d) {
  const n = R.list[R.list.findIndex(x => x.id === R.c.id) + d];
  if (!n) return toast(d > 0 ? 'Ultimo capitolo' : 'Primo capitolo');
  const mid = R.m.id; await closeReader(); openReader(mid, n.id);
}

/* ---------- 8. AVVIO ---------- */
(async () => {
  await DB.open();
  navigator.storage?.persist?.(); // chiede a iOS di non svuotare i dati
  $('#t-lib').onclick = () => go('lib'); $('#t-browse').onclick = () => go('browse');
  $('#q').oninput = renderLib;
  $('#go').onclick = doSearch; $('#bq').onkeydown = e => e.key === 'Enter' && doSearch();
  $('#imp').onclick = () => $('#file').click();
  $('#file').onchange = e => { importLocal(e.target.files); e.target.value = ''; };
  $('#back').onclick = () => { $('#v-detail').classList.add('hidden'); renderLib(); };
  $('#dstatus').onchange = async e => { const m = await DB.get('manga', cur); m.status = e.target.value; await DB.put('manga', m); };
  $('#dlall').onclick = dlAll; $('#rm').onclick = rmManga;
  $('#rx').onclick = closeReader; $('#prev').onclick = () => stepCh(-1); $('#next').onclick = () => stepCh(1);
  $('#mode').onclick = () => { R.mode = R.mode === 'v' ? 's' : 'v'; localStorage.setItem('mode', R.mode); drawReader(); };
  $('#seek').oninput = e => { // slider pagine
    const i = +e.target.value;
    if (R.mode === 's') return goPage(i);
    R.i = i; ui(); $('#scroll').children[i]?.scrollIntoView(); save();
  };
  // Tocco: al centro mostra/nasconde le barre; in pagina singola i lati cambiano pagina
  $('#scroll').onclick = e => {
    if (R.mode === 's') { const x = e.clientX / innerWidth; if (x < .3) return goPage(R.i - 1); if (x > .7) return goPage(R.i + 1); }
    $('#reader').classList.toggle('hide');
  };
  renderLib();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
})();
