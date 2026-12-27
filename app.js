/* ============================================================================
   ADS Rilievi — motore applicativo (Fasi 1-2, foreste regionali della Basilicata)
   PWA offline-first per il rilievo delle aree di saggio permanenti; derivata da NRL Rilievi 1.7
   ========================================================================== */
'use strict';

/* ============================== 1. DATABASE ============================== */
const DB = (() => {
  const NOME = 'ads-rilievi-fasi12', VER = 1;
  let db = null;
  function apri() {
    return new Promise((res, rej) => {
      if (db) return res(db);
      const rq = indexedDB.open(NOME, VER);
      rq.onupgradeneeded = e => {
        const d = e.target.result;
        if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
        if (!d.objectStoreNames.contains('plots')) d.createObjectStore('plots', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('schede')) {
          const s = d.createObjectStore('schede', { keyPath: 'id' });
          s.createIndex('plotId', 'plotId');
        }
        if (!d.objectStoreNames.contains('foto')) {
          const f = d.createObjectStore('foto', { keyPath: 'id' });
          f.createIndex('plotId', 'plotId');
        }
      };
      rq.onsuccess = e => { db = e.target.result; res(db); };
      rq.onerror = e => rej(e.target.error);
    });
  }
  const tx = async (store, mode, fn) => {
    const d = await apri();
    return new Promise((res, rej) => {
      const t = d.transaction(store, mode), s = t.objectStore(store);
      let rq; try { rq = fn(s); } catch (e) { return rej(e); }
      t.oncomplete = () => res(rq && typeof rq === 'object' && 'result' in rq ? rq.result : undefined);
      t.onerror = () => rej(t.error);
    });
  };
  return {
    get: (store, k) => tx(store, 'readonly', s => s.get(k)),
    all: (store) => tx(store, 'readonly', s => s.getAll()),
    byIndex: (store, idx, val) => tx(store, 'readonly', s => s.index(idx).getAll(val)),
    put: (store, v, k) => tx(store, 'readwrite', s => s.put(v, k)),
    del: (store, k) => tx(store, 'readwrite', s => s.delete(k)),
    clear: (store) => tx(store, 'readwrite', s => s.clear())
  };
})();

/* ========================= 2. CONFIGURAZIONE DI FABBRICA =================
   L'indirizzo di sincronizzazione è già impostato nell'app: il rilevatore non
   deve inserirlo a mano, gli basta accedere e iniziare a rilevare.
   Resta modificabile da Impostazioni (per campagne o fogli diversi) e viene
   riproposto automaticamente se il campo viene lasciato vuoto. */
const SYNC_URL_PREDEFINITO = (window.ADS_CONFIG && window.ADS_CONFIG.syncUrl) || '';   // indirizzo del servizio Google: sta in config.js
/* v1.5 — ruoli. Il codice amministratore (conosciuto solo dal responsabile) promuove un'utenza locale ad amministratore:
   senza codice le utenze create sui telefoni sono "rilevatore" (schede e sincronizzazione, niente impostazioni, coefficienti,
   utenti, backup o cancellazioni). Qui c'è solo l'impronta SHA-256 del codice, non il codice. */
const ADMIN_SALT = 'ads-admin-2026-12';
const ADMIN_HASH = 'ea441fc1bb21d8a0e8e0c26ec444ad551e1ee3426ecfac6a0e4b47868dd2b262';
const isAdmin = () => !!(S.utente && S.utente.ruolo === 'admin');

const CONFIG_PREDEFINITA = {
  syncUrl: SYNC_URL_PREDEFINITO,
  progetto: (window.ADS_CONFIG && window.ADS_CONFIG.progetto) || 'Fasi 1-2 foreste regionali Basilicata',
  autoSync: true,
  syncFoto: true,
  tokenArchivio: ''      // v1.6: token di lettura del foglio per l'Archivio di progetto (lo inserisce l'amministratore)
};

/* ============================== 2b. STATO =============================== */
const S = {
  utente: null, utenti: [], coeff: { ...COEFF_DEFAULT }, config: {}, ultimi: {}, meta: null, coeffPersonalizzati: false,
  plots: [], plot: null, schede: {}, vista: 'login', dirty: false,
  pianificati: [], pianificatiAgg: null, ultimaPos: null, adsRichiesta: null, mostraPianificati: true, codiceManuale: false,
  archivio: null, archFiltro: { q: '', ril: '', strato: '', stato: '' },   // v1.6: archivio di progetto (dati di tutti i rilevatori, solo amministratore)
  mie: null, mieSel: {}, mieFoto: false, mieErr: '', mieCarica: false, codiceSquadra: '', fotoRemote: 0   // v1.7: le mie aree sul foglio
};
/* File dei punti di campionamento pianificati (stessa cartella dell'app, generato dal progetto QGIS) */
const FILE_PIANIFICATI = 'punti_pianificati.geojson';
window.COEFF = S.coeff;

const uid = (p = '') => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const oggi = () => new Date().toISOString().slice(0, 10);
const adesso = () => new Date().toISOString();
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function sha256(txt) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(txt));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/* ============================== 3. AVVIO ================================ */
async function avvio() {
  S.utenti = (await DB.get('kv', 'utenti')) || [];
  S.config = Object.assign({}, CONFIG_PREDEFINITA, (await DB.get('kv', 'config')) || {});
  if (!S.config.syncUrl) S.config.syncUrl = SYNC_URL_PREDEFINITO;   // vale anche per i dispositivi già installati
  const c = await DB.get('kv', 'coeff'); if (c) { Object.assign(S.coeff, c); S.coeffPersonalizzati = true; }
  const specieOv = await DB.get('kv', 'specieOverride');
  if (specieOv) Object.entries(specieOv).forEach(([k, v]) => { if (SPECIE_MAP[k]) Object.assign(SPECIE_MAP[k], v); });
  const sess = sessionStorage.getItem('ads_utente');
  if (sess && S.utenti.find(u => u.u === sess)) S.utente = S.utenti.find(u => u.u === sess);
  await caricaPlots();
  S.pianificati = (await DB.get('kv', 'pianificati')) || [];
  S.pianificatiAgg = (await DB.get('kv', 'pianificatiAgg')) || null;
  S.ultimi = (await DB.get('kv', 'ultimi')) || {};                   // ultimi valori inseriti (squadra, operatori, strumento…)
  S.meta = (await DB.get('kv', 'meta')) || null; applicaMeta(S.meta);   // specie, squadre e parametri del GeoPackage
  S.archivio = (await DB.get('kv', 'archivio')) || null;
  S.codiceSquadra = (await DB.get('kv', 'codiceSquadra')) || '';
  if (!S.config.baseV17) await migraBaseV17();   // v1.7: versione del foglio da cui parte ogni area già sincronizzata
  // apertura diretta di un'area di saggio da QField (…/?ads=GM-LEC-01)
  try {
    const qs = new URLSearchParams(location.search);
    const richiesta = qs.get('ads') || (location.hash.startsWith('#ads=') ? decodeURIComponent(location.hash.slice(5)) : null);
    if (richiesta) { S.adsRichiesta = richiesta.trim(); history.replaceState(null, '', location.pathname); }
  } catch (e) {}
  render();
  aggiornaPianificati(true);
  window.addEventListener('online', aggiornaStatoRete);
  window.addEventListener('offline', aggiornaStatoRete);
  aggiornaStatoRete();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready)
    .then(reg => { if (navigator.onLine && reg.active) reg.active.postMessage('ripristina-cache'); }).catch(() => {});   // se un'altra app del sito avesse svuotato la cache
  // i rilievi non ancora inviati stanno nella memoria del browser: si chiede al telefono di non liberarla da solo quando lo spazio è poco
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); } catch (e) {}
}

async function caricaPlots() {
  S.plots = (await DB.all('plots')) || [];
  S.plots.sort((a, b) => (b.modificato || '').localeCompare(a.modificato || ''));
}

function aggiornaStatoRete() {
  const el = document.getElementById('rete');
  if (!el) return;
  const on = navigator.onLine;
  el.className = 'rete ' + (on ? 'on' : 'off');
  el.textContent = on ? '● online' : '● offline';
  if (on && S.config.autoSync && S.config.syncUrl && S.utente) setTimeout(() => sincronizza(true), 1500);
}

/* ============================== 4. ROUTER =============================== */
function vai(vista, param) { S.vista = vista; S.param = param; window.scrollTo(0, 0); render(); }

function render() {
  const app = document.getElementById('app');
  if (S.vista !== 'scheda') tySveglia(false);   // lo schermo resta acceso solo durante il cavallettamento
  if (!S.utente) return app.innerHTML = S.utenti.length ? vistaLogin() : vistaPrimoAvvio(), bind();
  if (S.adsRichiesta) { const c = S.adsRichiesta; S.adsRichiesta = null; setTimeout(() => apriAdsCodice(c), 0); }
  let html = '';
  switch (S.vista) {
    case 'plot': html = vistaPlot(); break;
    case 'scheda': html = vistaScheda(); break;
    case 'impostazioni': html = isAdmin() ? vistaImpostazioni() : vistaHome(); break;
    case 'riepilogo': html = vistaRiepilogoProgetto(); break;
    case 'archivio': html = isAdmin() ? vistaArchivio() : vistaHome(); break;
    case 'mie': html = vistaMie(); break;
    default: html = vistaHome();
  }
  app.innerHTML = intestazione() + html;
  bind();
}

/* ============================== 5. VISTE ================================ */
function intestazione() {
  const pend = S.plots.filter(p => !p.sync).length;
  return `<header class="top">
    <div class="top-l"><span class="logo">ADS</span><div><div class="tit">Rilievi aree di saggio</div>
      <div class="sub">Foreste regionali Basilicata — Fasi 1-2</div></div></div>
    <div class="top-r">
      <span id="rete" class="rete">●</span>
      <button class="ico" data-a="sync" title="Sincronizza">⟳${pend ? `<b>${pend}</b>` : ''}</button>
      ${isAdmin() ? '<button class="ico" data-a="archivio" title="Archivio di progetto: i dati di tutti i rilevatori">📋</button><button class="ico" data-a="impostazioni" title="Impostazioni">⚙</button>' : '<button class="ico" data-a="diventa-admin" title="Codice amministratore">🔑</button>'}
      <button class="ico" data-a="logout" title="Esci">⏻</button>
    </div></header>`;
}

function vistaPrimoAvvio() {
  return `<div class="wrap login">
    <div class="card">
      <h1>ADS Rilievi</h1>
      <p class="muted">Primo avvio: crea la tua utenza di rilevatore. Le utenze restano su questo dispositivo e permettono l'accesso anche senza connessione.
        Il responsabile del progetto inserisce anche il codice amministratore (facoltativo) per avere le impostazioni.</p>
      <label>Nome e cognome<input id="i-nome" placeholder="Mario Rossi"></label>
      <label>Nome utente<input id="i-user" autocapitalize="none" placeholder="mrossi"></label>
      <label>Password<input id="i-pwd" type="password" placeholder="almeno 6 caratteri"></label>
      <label>Conferma password<input id="i-pwd2" type="password"></label>
      <label>Codice amministratore (solo per il responsabile)<input id="i-admin" type="password" autocomplete="off" placeholder="lascia vuoto se sei un rilevatore"></label>
      <button class="primario" data-a="crea-admin">Crea utenza e inizia</button>
      <p class="err" id="err"></p>
    </div></div>`;
}

function vistaLogin() {
  return `<div class="wrap login">
    <div class="card">
      <h1>ADS Rilievi</h1>
      <p class="muted">Rilievo delle aree di saggio permanenti — foreste regionali della Basilicata (Fasi 1-2)</p>
      <label>Nome utente<input id="i-user" autocapitalize="none" autocomplete="username"></label>
      <label>Password<input id="i-pwd" type="password" autocomplete="current-password"></label>
      <button class="primario" data-a="login">Accedi</button>
      <p class="err" id="err"></p>
    </div></div>`;
}

function vistaHome() {
  const q = (S.filtro || '').toLowerCase();
  const lista = S.plots.filter(p => !q || (p.codice + ' ' + (p.data.foresta || '') + ' ' + (p.data.particella || '')).toLowerCase().includes(q));
  return `<div class="wrap">
    <div class="barra">
      <input id="cerca" class="cerca" placeholder="Cerca per codice, foresta, particella…" value="${esc(S.filtro || '')}">
      <button class="primario" data-a="nuovo-plot">+ Nuova area di saggio</button>
    </div>
    <div class="stats">
      <div class="stat"><b>${S.plots.length}</b><span>aree di saggio</span></div>
      <div class="stat"><b>${S.plots.filter(p => p.stato === 'completata').length}</b><span>completate</span></div>
      <div class="stat"><b>${S.plots.filter(p => !p.sync).length}</b><span>da sincronizzare</span></div>
      <div class="stat clic" data-a="riepilogo"><b>↗</b><span>riepilogo dei rilievi</span></div>
    </div>
    ${S.plots.some(p => p.superata) ? `<div class="nota err">⚠ Sul foglio c'è una versione più recente di ${esc(S.plots.filter(p => p.superata).map(p => p.codice).join(', '))}, arrivata da un altro telefono: apri l'area e premi <b>↻ Ricarica dal foglio</b>.</div>` : ''}
    <div class="mie-link"><button class="link" data-a="mie">☁ Le mie aree sul foglio Google: recupera quelle fatte con altri telefoni</button></div>
    ${sezionePianificati(q)}
    ${lista.length ? lista.map(cardPlot).join('') : `<div class="vuoto">Nessuna area di saggio.<br>Premi <b>+ Nuova area di saggio</b> per iniziare il rilievo${S.pianificati.length ? ', oppure scegli un punto pianificato qui sopra' : ''}.</div>`}
  </div>`;
}

/* ---------- punti di campionamento pianificati (progetto QGIS / QField) ---------- */
function pianificatiDaRilevare() {
  const fatti = new Set(S.plots.map(p => (p.codice || '').toUpperCase()));
  return S.pianificati.filter(f => !fatti.has((f.ads_id || '').toUpperCase()));
}
function distanzaM(lat1, lon1, lat2, lon2) {
  const R = 6371000, r = Math.PI / 180, dLat = (lat2 - lat1) * r, dLon = (lon2 - lon1) * r;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
function fmtDist(m) { return m == null ? '' : (m < 1000 ? Math.round(m) + ' m' : (m / 1000).toFixed(1) + ' km'); }
function etichettePiano(f) {
  const out = [];
  if (f.tipo_scheda === 'QAQC') out.push('<span class="badge warn">ricontrollo QA/QC</span>');
  if (f.tipo_punto === 'RISERVA') out.push('<span class="badge">riserva</span>');
  if (f.riferim === 'S') out.push('<span class="badge ok">riferimento TLS</span>');
  if (+f.carote > 0) out.push('<span class="badge ok2">carote</span>');
  return out.join(' ');
}
function sezionePianificati(q) {
  if (!S.pianificati.length) return '';
  let lista = pianificatiDaRilevare().filter(f => !q || `${f.ads_id} ${f.foresta || ''} ${f.particella || ''} ${f.strato || ''} ${f.tipologia_forestale || ''}`.toLowerCase().includes(q));
  if (S.ultimaPos) lista.forEach(f => f._d = distanzaM(S.ultimaPos.lat, S.ultimaPos.lon, f.lat_pian, f.lon_pian));
  const qc = f => f.tipo_scheda === 'QAQC' ? 1 : 0;   // i ricontrolli QA/QC in fondo: li fa una squadra diversa
  lista.sort((a, b) => qc(a) - qc(b) || (S.ultimaPos ? (a._d - b._d) : String(a.ads_id).localeCompare(String(b.ads_id))));
  const tot = pianificatiDaRilevare().length;
  const mostra = S.mostraPianificati ? lista.slice(0, 40) : [];
  return `<div class="card pian">
    <div class="plot-h"><div><b>Punti pianificati da rilevare: ${tot} / ${S.pianificati.length}</b>
      <div class="muted small">${S.pianificatiAgg ? 'aggiornati il ' + new Date(S.pianificatiAgg).toLocaleDateString('it-IT') : 'elenco locale'}${S.ultimaPos ? ' · ordinati per distanza dalla tua posizione' : ''}</div></div>
      <div class="azioni" style="margin:0"><button data-a="pos-pian" title="ordina per distanza">📡 Vicini</button><button data-a="toggle-pian">${S.mostraPianificati ? 'Nascondi' : 'Mostra'}</button></div></div>
    ${mostra.map(f => `<div class="pian-riga">
      <div><b>${esc(f.ads_id)}</b> ${etichettePiano(f)}
        <div class="muted small">${esc(f.foresta || '')}${f.particella ? ' · part. ' + esc(f.particella) : ''}${f.strato ? ' · ' + esc(f.strato) : ''}${f._d != null ? ' · <b>' + fmtDist(f._d) + '</b>' : ''}</div></div>
      <div class="pian-az"><a class="btn-link" href="geo:${f.lat_pian},${f.lon_pian}?q=${f.lat_pian},${f.lon_pian}(${encodeURIComponent(f.ads_id)})">🧭</a><button class="primario" data-a="crea-da-pian" data-id="${esc(f.ads_id)}">Apri</button></div>
    </div>`).join('')}
    ${S.mostraPianificati && lista.length > 40 ? `<div class="muted small">… altri ${lista.length - 40}: usa la ricerca o 📡 Vicini.</div>` : ''}
  </div>`;
}
async function aggiornaPianificati(silenzioso) {
  if (!navigator.onLine) { if (!silenzioso) avviso('Nessuna connessione: resta l\'elenco locale.'); return; }
  try {
    const r = await fetch(FILE_PIANIFICATI + '?v=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const n = await importaPianificati(await r.json(), 'server');
    if (!silenzioso) avviso(`Elenco aggiornato: ${n} punti pianificati.`);
  } catch (e) { if (!silenzioso) avviso('Elenco non disponibile: ' + e.message); }
}
async function importaPianificati(gj, origine) {
  const feats = (gj && gj.features) || [];
  const out = feats.map(f => {
    const p = f.properties || {}; const c = (f.geometry && f.geometry.coordinates) || [];
    return { ...p, ads_id: p.ads_id || p.codice, lat_pian: p.lat_pian != null ? +p.lat_pian : +c[1], lon_pian: p.lon_pian != null ? +p.lon_pian : +c[0] };
  }).filter(f => f.ads_id && isFinite(f.lat_pian) && isFinite(f.lon_pian));
  if (!out.length) throw new Error('nessun punto valido nel file');
  if (gj.meta) { S.meta = gj.meta; await DB.put('kv', S.meta, 'meta'); applicaMeta(S.meta); }   // specie, squadre e parametri del GeoPackage
  S.pianificati = out; S.pianificatiAgg = adesso();
  await DB.put('kv', S.pianificati, 'pianificati'); await DB.put('kv', S.pianificatiAgg, 'pianificatiAgg');
  const n = await agganciaEsistenti(); if (n) { await caricaPlots(); }
  if (S.vista === 'home' || S.vista === 'impostazioni') render();
  return out.length;
}
function posizionePianificati() {
  if (!navigator.geolocation) return avviso('Geolocalizzazione non disponibile.');
  avviso('Rilevo la posizione…');
  navigator.geolocation.getCurrentPosition(pos => { S.ultimaPos = { lat: pos.coords.latitude, lon: pos.coords.longitude, ts: Date.now() }; render(); },
    e => avviso('GPS non disponibile: ' + e.message), { enableHighAccuracy: true, timeout: 20000, maximumAge: 30000 });
}
function modaleCollega() {
  const p = S.plot; if (!p) return;
  const g = p.data && p.data.gps;
  if (g && g.lat && !S.ultimaPos) S.ultimaPos = { lat: g.lat, lon: g.lon, ts: Date.now() };
  modale(`Collega ${esc(p.codice || '')} a un punto pianificato`,
    `<p class="muted small">Il codice dell'area di saggio diventa quello del punto scelto; i campi vuoti dell'anagrafica vengono precompilati dal piano. Le schede già compilate restano.</p>
     <label>Punto pianificato<select id="sel-collega">${opzioniCodice(p, '').replace('<option value="__manuale__">Altro codice (inserimento manuale)…</option>', '')}</select></label>
     <div class="azioni"><button class="primario" data-a="conferma-collega">Collega</button></div>`);
}
async function confermaCollega() {
  const sel = document.getElementById('sel-collega'); const cod = sel ? sel.value : '';
  const q = pianificatoPerCodice(cod);
  if (!q) return avviso('Scegli un punto pianificato.');
  if (plotPerCodice(cod, S.plot.id)) return avviso('Codice già usato da un\'altra area di saggio.');
  await collegaPianificato(S.plot, q, true);
  document.querySelectorAll('.modale').forEach(m => m.remove());
  await caricaPlots(); S.plot = S.plots.find(x => x.id === S.plot.id) || S.plot;
  avviso(`Area di saggio collegata al punto ${q.ads_id}.`); vai('plot');
}
/* apre (o crea dal piano) l'area di saggio con un dato codice: usato dal link QField …/?ads=CODICE */
async function apriAdsCodice(codice) {
  const cod = String(codice || '').trim(); if (!cod) return;
  const p = S.plots.find(x => (x.codice || '').toUpperCase() === cod.toUpperCase());
  if (p) return apriPlot(p.id);
  const pian = S.pianificati.find(f => String(f.ads_id).toUpperCase() === cod.toUpperCase());
  if (!pian && !confirm(`L'area di saggio ${cod} non è tra i punti pianificati. Crearla comunque?`)) return;
  return nuovoPlot(cod, pian || null);
}
function pianificatoPerCodice(cod) {
  const c = String(cod || '').trim().toUpperCase();
  return c ? S.pianificati.find(f => String(f.ads_id).toUpperCase() === c) || null : null;
}
function plotPerCodice(cod, escludiId) {
  const c = String(cod || '').trim().toUpperCase();
  return c ? S.plots.find(p => p.id !== escludiId && (p.codice || '').toUpperCase() === c) || null : null;
}
/* dati di contesto del GeoPackage (sezione "meta" del file dei punti): specie, squadre, parametri */
function applicaMeta(meta) {
  if (!meta) return;
  try {
    aggiornaSpecie(meta.specie);
    aggiornaSquadre(meta.squadre);
    const par = meta.parametri || {};
    const num = (k, d) => { const x = parseFloat(par[k]); return isFinite(x) ? x : d; };
    if (!S.coeffPersonalizzati) {   // valgono i parametri della piattaforma finché l'amministratore non li cambia sul telefono
      S.coeff.sogliaCavallettamento = num('SOGLIA_CAVALLETTAMENTO_CM', S.coeff.sogliaCavallettamento);
      S.coeff.raggioDefault = num('RAGGIO_ADS_M', S.coeff.raggioDefault);
      S.coeff.tolleranzaCentro = num('TOLLERANZA_CENTRO_M', S.coeff.tolleranzaCentro);
      S.coeff.raggioSubplot = num('RAGGIO_SUBPLOT_RINN_M', S.coeff.raggioSubplot);
    }
  } catch (e) {}
}
const CAMPI_DAL_PIANO = ['foresta', 'particella', 'tipo_scheda'];   // seguono sempre il punto pianificato scelto
function datiDaPianificato(pian) {
  return { progetto: S.config.progetto || pian.progetto || '', foresta: pian.foresta || '', particella: pian.particella || '',
    tipo_scheda: pian.tipo_scheda || 'RILIEVO', ads_raggio: +pian.raggio_m || S.coeff.raggioDefault,
    governo: pian.governo || '', specie_prev: (Array.isArray(pian.specie_attese) ? pian.specie_attese : [])[0] || '' };
}
function riferimentoPianificato(pian) {
  return { ads_id: pian.ads_id, lat_pian: +pian.lat_pian, lon_pian: +pian.lon_pian, x_pian: pian.x_pian, y_pian: pian.y_pian,
    strato: pian.strato || '', cl_provv: pian.cl_provv || '', tipologia_forestale: pian.tipologia_forestale || '', ruolo: pian.ruolo || '',
    foresta: pian.foresta || '', particella: pian.particella || '', tipo_punto: pian.tipo_punto || '',
    riferim: pian.riferim || 'N', tls: pian.tls || 'N', carote: +pian.carote || 0, qaqc: pian.qaqc || 'N',
    tipo_scheda: pian.tipo_scheda || 'RILIEVO', ads_base: pian.ads_base || pian.ads_id, protocollo: pian.protocollo || '',
    specie_attese: Array.isArray(pian.specie_attese) ? pian.specie_attese : [] };
}
/* collega un'area di saggio (plot) a un punto pianificato: codice, riferimento e precompilazione dei campi vuoti */
async function collegaPianificato(p, pian, salva) {
  p.codice = pian.ads_id;
  p.pianificato = riferimentoPianificato(pian);
  p.data = p.data || {};
  p.data.codice = pian.ads_id;
  const def = datiDaPianificato(pian);
  Object.keys(def).forEach(k => { if (p.data[k] === undefined || p.data[k] === '' || p.data[k] === null || p.data[k] === false) p.data[k] = def[k]; });
  CAMPI_DAL_PIANO.forEach(k => { p.data[k] = def[k]; });
  p.modificato = adesso(); p.sync = false;
  if (salva) {
    await DB.put('plots', p);
    const sch = (await DB.byIndex('schede', 'plotId', p.id)).find(s => s.schedaId === 'anagrafica');
    if (sch) { sch.data = { ...(sch.data || {}), ...p.data }; sch.modificato = adesso(); sch.sync = false; await DB.put('schede', sch); if (S.plot && S.plot.id === p.id) S.schede['anagrafica'] = sch; }
  }
}
/* dopo un aggiornamento del piano: aggancia le ADS gia' create il cui codice coincide con un punto pianificato */
async function agganciaEsistenti() {
  let n = 0;
  for (const p of S.plots) {
    if (p.pianificato) continue;
    const q = pianificatoPerCodice(p.codice);
    if (q) { await collegaPianificato(p, q, true); n++; }
  }
  return n;
}
/* stato del legame codice <-> piano, usato nell'anagrafica e nelle card */
function statoCodice(p, codice) {
  const cod = String(codice || p.codice || '').trim();
  if (!cod) return { cls: 'warn', txt: 'codice mancante' };
  const doppio = plotPerCodice(cod, p.id);
  if (doppio) return { cls: 'err', txt: `codice già usato da un'altra area di saggio` };
  const q = pianificatoPerCodice(cod);
  if (q) return { cls: 'ok', txt: `collegata al punto pianificato ${q.ads_id} · ${q.tipologia_forestale || ''}${q.foresta ? ' · ' + q.foresta : ''}` };
  if (S.pianificati.length) return { cls: 'warn', txt: 'codice non presente nel piano di campionamento (ADS fuori piano)' };
  return { cls: '', txt: '' };
}
function opzioniCodice(p, corrente) {
  const usati = new Set(S.plots.filter(x => x.id !== p.id).map(x => (x.codice || '').toUpperCase()));
  const lista = S.pianificati.filter(f => !usati.has(String(f.ads_id).toUpperCase()));
  if (S.ultimaPos) lista.forEach(f => f._d = distanzaM(S.ultimaPos.lat, S.ultimaPos.lon, f.lat_pian, f.lon_pian));
  lista.sort((a, b) => S.ultimaPos ? (a._d - b._d) : String(a.ads_id).localeCompare(String(b.ads_id)));
  const cur = String(corrente || '').trim();
  const opts = lista.map(f => `<option value="${esc(f.ads_id)}" ${f.ads_id === cur ? 'selected' : ''}>${esc(f.ads_id)} — ${esc(f.tipologia_forestale || '')}${f.foresta ? ' (' + esc(f.foresta) + ')' : ''}${f._d != null ? ' · ' + fmtDist(f._d) : ''}</option>`);
  const inPiano = !!pianificatoPerCodice(cur);
  return `<option value="">— scegli il punto pianificato —</option>${cur && !inPiano ? `<option value="${esc(cur)}" selected>${esc(cur)} (codice fuori piano)</option>` : ''}${opts.join('')}<option value="__manuale__">Altro codice (inserimento manuale)…</option>`;
}
async function selezionaCodice(v) {
  if (v === '__manuale__') { S.codiceManuale = true; return ridisegna(); }
  const p = S.plot; if (!p) return;
  const q = pianificatoPerCodice(v);
  const d = datiCorrenti();
  d.codice = v;
  if (q) {
    p.pianificato = riferimentoPianificato(q);
    const def = datiDaPianificato(q);
    Object.keys(def).forEach(k => { if (d[k] === undefined || d[k] === '' || d[k] === null || d[k] === false) d[k] = def[k]; });
    CAMPI_DAL_PIANO.forEach(k => { d[k] = def[k]; });
  } else if (v) {
    p.pianificato = null;
  }
  setVal('codice', v);
  ridisegna();
}

function badgePiano(p) {
  if (!S.pianificati.length) return '';
  const st = statoCodice(p);
  if (st.cls === 'ok') return `<span class="badge ok" title="${esc(st.txt)}">piano ✓</span>`;
  if (st.cls === 'err') return `<span class="badge err" title="${esc(st.txt)}">codice doppio</span>`;
  return `<span class="badge warn" title="${esc(st.txt)}">fuori piano</span>`;
}
function infoPianificato(p) {
  const q = p.pianificato; if (!q) return S.pianificati.length ? `<div class="muted small">⚠ non collegata a un punto pianificato</div>` : '';
  const g = p.data && p.data.gps;
  const d = g && g.lat ? distanzaM(g.lat, g.lon, q.lat_pian, q.lon_pian) : null;
  return `<div class="muted small">📍 pianificato ${q.lat_pian.toFixed(5)}, ${q.lon_pian.toFixed(5)}${q.strato ? ' · ' + esc(q.strato) : ''}${q.riferim === 'S' ? ' · <b>area di riferimento: protocollo completo e TLS</b>' : ''}${+q.carote > 0 ? ' · <b>carote previste: ' + (+q.carote) + '</b>' : ''}${d != null ? ` · centro rilevato a <b class="${d > (S.coeff.tolleranzaCentro || 10) ? 'warn-t' : 'ok-t'}">${fmtDist(d)}</b> dal punto` : ''}
    <a class="btn-link" href="geo:${q.lat_pian},${q.lon_pian}?q=${q.lat_pian},${q.lon_pian}(${encodeURIComponent(p.codice || '')})">🧭 naviga</a></div>`;
}
function cardPlot(p) {
  const rich = p.schedeRichieste || schedeRichieste(p).length, fatte = Math.min(rich, p.schedeFatte || 0);
  return `<div class="card plot" data-a="apri-plot" data-id="${p.id}">
    <div class="plot-h">
      <div><div class="plot-cod">${esc(p.codice || 'senza codice')}</div>
      <div class="muted">${esc(p.data.foresta || '—')}${p.data.particella ? ' · part. ' + esc(p.data.particella) : ''} · ${esc(p.data.data || '')}</div>${infoPianificato(p)}</div>
      <div class="badges">
        ${badgePiano(p)}
        ${p.superata ? '<span class="badge err" title="sul foglio Google c\'è una versione più recente: apri l\'area e ricaricala">superata ↻</span>' : `<span class="badge ${p.sync ? 'ok' : 'warn'}">${p.sync ? 'sincronizzata' : 'locale'}</span>`}
        ${p.supervisione ? `<span class="badge" title="area di un altro rilevatore scaricata per la correzione">di ${esc(p.nomeRilevatore || p.utente || '')}</span>` : ''}
        ${p.congelata ? '<span class="badge err" title="bloccata dal responsabile: le modifiche non vengono registrate sul foglio">bloccata</span>' : ''}
        ${eQaqc(p) ? '<span class="badge warn">QA/QC</span>' : ''}<span class="badge">${fatte}/${rich} schede</span>
      </div>
    </div>
    <div class="prog"><i style="width:${rich ? fatte / rich * 100 : 0}%"></i></div>
  </div>`;
}

function vistaPlot() {
  const p = S.plot; if (!p) return vistaHome();
  const rich = schedeRichieste(p);
  const righe = schedeVisibili(p).map(sc => {
    const dati = S.schede[sc.id];
    const stato = dati && dati.stato ? dati.stato : 'vuota';
    const cls = { vuota: '', bozza: 'warn', completata: 'ok', validata: 'ok2' }[stato];
    let val = '';
    if (dati && sc.calcolo) { try { const r = calcolaScheda(sc, dati); val = r.valore + ' ' + (r.unita || ''); } catch (e) { val = ''; } }
    return `<div class="card scheda-riga" data-a="apri-scheda" data-id="${sc.id}" style="border-left-color:${sc.colore}">
      <div class="sr-ico">${sc.icona}</div>
      <div class="sr-txt"><div class="sr-cod">${sc.cod}</div><div class="sr-nome">${esc(sc.nome)}</div>
      <div class="muted small">${esc(sc.sub)}</div></div>
      <div class="sr-dx">${val ? `<div class="valore">${esc(val)}</div>` : ''}<span class="badge ${cls}">${stato}</span>${sc.id !== 'anagrafica' && !rich.includes(sc.id) ? '<span class="badge">facoltativa</span>' : ''}</div>
    </div>`;
  }).join('');
  return `<div class="wrap">
    <button class="link" data-a="home">← Tutte le aree di saggio</button>
    <div class="card testata">
      <h2>${esc(p.codice || 'Nuova area di saggio')}</h2>
      <div class="muted">${esc(p.data.foresta || 'area fuori piano')}${p.data.particella ? ' · part. ' + esc(p.data.particella) : ''}${p.pianificato && p.pianificato.strato ? ' · ' + esc(p.pianificato.strato) : ''} · ${esc(p.data.data || '')}${eQaqc(p) ? ' · <b>ricontrollo QA/QC</b>' : ''}</div>
      ${infoPianificato(p)}
      ${p.superata ? `<div class="nota err">⚠ Sul foglio Google c'è una versione più recente di quest'area, arrivata da un altro telefono${p.superataSchede && p.superataSchede.length ? ` (non registrate: ${esc(p.superataSchede.join(', '))})` : ''}. Premi <b>↻ Ricarica dal foglio</b> e ripeti le ultime modifiche.</div>` : ''}
      ${p.congelata ? '<div class="nota err">Area bloccata dal responsabile del progetto: le modifiche fatte qui non vengono registrate sul foglio.</div>' : ''}
      ${p.supervisione ? `<div class="nota">Area di <b>${esc(p.nomeRilevatore || p.utente)}</b> scaricata per la correzione: le schede restano intestate al rilevatore e tu risulti come revisore.</div>` : ''}
      <div class="azioni">
        <button data-a="apri-scheda" data-id="anagrafica">Scheda dell'area</button>
        ${S.pianificati.length ? `<button data-a="collega-pian">${p.pianificato ? 'Cambia punto pianificato' : '🔗 Collega a punto pianificato'}</button>` : ''}
        <button data-a="riepilogo-plot">Riepilogo dell'area</button>
        <button data-a="esporta-plot">Esporta</button>
        <button data-a="ricarica-area" title="sostituisce la copia di questo telefono con quella del foglio Google">↻ Ricarica dal foglio</button>
        ${S.fotoRemote ? `<button data-a="foto-area" title="le foto di quest'area sono sul foglio: scaricale per vederle qui">☁ Scarica le foto (${S.fotoRemote})</button>` : ''}
        ${(isAdmin() || eMia(p)) ? '<button class="pericolo" data-a="elimina-plot">Elimina</button>' : ''}
      </div>
    </div>
    ${righe}
  </div>`;
}

function vistaScheda() {
  const sc = SCHEDE_MAP[S.param]; if (!sc) return vistaPlot();
  const dati = S.schede[sc.id] || { data: {}, stato: 'bozza' };
  const d = applicaDefault(sc.id, dati.data || {});
  const sezioni = sc.sezioni.map((sez, i) => {
    if (sez.showIfS && !visibile(sez.showIfS, d)) return '';
    return `<div class="card sez"><h3>${esc(sez.t)}</h3>${sez.f.map(f => campo(f, d, sc)).join('')}</div>`;
  }).join('');
  const calc = sc.calcolo ? boxCalcolo(sc, dati) : '';
  return `<div class="wrap scheda-form">
    <button class="link" data-a="apri-plot" data-id="${S.plot.id}">← ${esc(S.plot.codice || 'Area di saggio')}</button>
    <div class="card intestazione-scheda" style="border-top-color:${sc.colore}">
      <div class="is-ico">${sc.icona}</div>
      <div><div class="sr-cod">${sc.cod}</div><h2>${esc(sc.nome)}</h2><div class="muted small">${esc(sc.sub)}</div></div>
    </div>
    ${sc.risultatoInFondo ? '' : calc}
    ${sezioni}
    ${sc.risultatoInFondo ? calc : ''}
    <div class="card sez"><h3>Validazione</h3>
      ${campo({ k: '_note', l: 'Note del rilevatore', t: 'textarea' }, d, sc)}
      ${campo({ k: '_stato', l: 'Stato della scheda', t: 'sel', def: 'bozza', o: [
        { v: 'bozza', l: 'Bozza — rilievo in corso' },
        { v: 'completata', l: 'Completata — dati definitivi' },
        { v: 'validata', l: 'Validata — controllata dal responsabile' }] }, d, sc)}
      ${sc.id === 'anagrafica' ? campo({ k: '_firma', l: 'Firma del caposquadra (facoltativa)', t: 'sign' }, d, sc) : ''}
      <div class="muted small">Rilevatore: ${esc(S.utente.nome)} (${esc(S.utente.u)}) — ultimo salvataggio: ${dati.modificato ? new Date(dati.modificato).toLocaleString('it-IT') : 'mai'}</div>
    </div>
    <div class="fondo due"><button data-a="salva-scheda">Salva e torna</button><button class="primario" data-a="completa-scheda">✓ Completata</button></div>
  </div>`;
}

function boxCalcolo(sc, dati) {
  let r; try { r = calcolaScheda(sc, dati); } catch (e) { return `<div class="card calc err">Errore di calcolo: ${esc(e.message)}</div>`; }
  return `<div class="card calc" style="border-color:${sc.colore}">
    <div class="calc-top"><span>Risultato della scheda</span>
      <b style="color:${sc.colore}">${esc(r.valore)} <small>${esc(r.unita || '')}</small></b></div>
    <table class="dett">${r.dettagli.map(x => `<tr><td>${esc(x.l)}</td><td>${esc(x.v)}</td></tr>`).join('')}</table>
  </div>`;
}

/* ---------- renderer dei campi ---------- */
function visibile(cond, d) {
  if (!cond) return true;
  const v = d[cond.k];
  if (Array.isArray(cond.v)) return cond.v.includes(v);
  if (cond.v === true) return !!v;
  if (cond.v === false) return true;
  return v === cond.v;
}
const opz = f => typeof f.o === 'function' ? f.o() : (f.o || []);

function campo(f, d, sc) {
  if (f.showIf && !visibile(f.showIf, d)) return '';
  const v = d[f.k] !== undefined ? d[f.k] : (f.def !== undefined ? f.def : '');
  const req = f.req ? '<i class="req">*</i>' : '';
  const help = f.help ? `<div class="help">${esc(f.help)}</div>` : '';
  const lab = t => `<label class="campo" data-k="${f.k}"><span class="lab">${esc(f.l)}${req}${f.u ? ` <em>(${esc(f.u)})</em>` : ''}</span>${t}${help}</label>`;
  switch (f.t) {
    case 'info': return `<div class="nota">${esc(f.l)}</div>`;
    case 'text': {
      if (f.k === 'codice' && sc && sc.id === 'anagrafica' && S.plot) {
        const st = statoCodice(S.plot, v);
        const stato = st.txt ? `<div class="help stato-cod ${st.cls}">${st.cls === 'ok' ? '✓' : '⚠'} ${esc(st.txt)}</div>` : '';
        if (S.pianificati.length && !S.codiceManuale) {
          return lab(`<select data-codice="1">${opzioniCodice(S.plot, v)}</select>${stato}`);
        }
        const torna = S.pianificati.length ? `<button type="button" class="link" data-a="codice-piano">↩ scegli dal piano di campionamento</button>` : '';
        return lab(`<input data-f="${f.k}" value="${esc(v)}" placeholder="Es. LAG-05">${stato}${torna}`);
      }
      return lab(`<input data-f="${f.k}" value="${esc(v)}">`);
    }
    case 'textarea': return lab(`<textarea data-f="${f.k}" rows="3">${esc(v)}</textarea>`);
    case 'num': return lab(`<input data-f="${f.k}" type="number" inputmode="decimal" step="${f.dec === 0 ? 1 : Math.pow(10, -(f.dec ?? 2))}" ${f.min !== undefined ? `min="${f.min}"` : ''} ${f.max !== undefined ? `max="${f.max}"` : ''} value="${esc(v)}">`);
    case 'date': return lab(`<input data-f="${f.k}" type="date" value="${esc(v || (f.k === 'data' ? oggi() : ''))}">`);
    case 'time': return lab(`<input data-f="${f.k}" type="time" value="${esc(v)}">`);
    case 'check': return `<label class="campo check"><input data-f="${f.k}" type="checkbox" ${v ? 'checked' : ''}><span>${esc(f.l)}</span>${help}</label>`;
    case 'sel': return lab(`<select data-f="${f.k}"><option value="">— seleziona —</option>${opz(f).map(o => `<option value="${esc(o.v)}" ${String(v) === String(o.v) ? 'selected' : ''}>${esc(o.l)}</option>`).join('')}</select>`);
    case 'multi': {
      const sel = Array.isArray(v) ? v : [];
      return lab(`<div class="chips">${opz(f).map(o => `<button type="button" class="chip ${sel.includes(o.v) ? 'on' : ''}" data-multi="${f.k}" data-v="${esc(o.v)}">${esc(o.l)}</button>`).join('')}</div>`);
    }
    case 'calc': return `<div class="campo calcolo"><span class="lab">${esc(f.l)}${f.u ? ` <em>(${esc(f.u)})</em>` : ''}</span><output data-calc="${f.k}">${esc(f.fn(d))}</output></div>`;
    case 'gps': {
      const g = v || {};
      return `<div class="campo gps"><span class="lab">${esc(f.l)}${req}</span>
        <div class="gps-box">
          <div class="gps-val">${g.lat ? `${g.lat.toFixed(6)}, ${g.lon.toFixed(6)}<br><small>quota ${g.alt != null ? Math.round(g.alt) + ' m' : 'n.d.'} · precisione ±${Math.round(g.acc || 0)} m · ${new Date(g.ts).toLocaleTimeString('it-IT')}</small>` : '<i>coordinate non rilevate</i>'}${S.plot && S.plot.pianificato ? `<br><small>punto pianificato ${S.plot.pianificato.lat_pian.toFixed(6)}, ${S.plot.pianificato.lon_pian.toFixed(6)}${g.lat ? ` · <b>scostamento ${fmtDist(distanzaM(g.lat, g.lon, S.plot.pianificato.lat_pian, S.plot.pianificato.lon_pian))}</b>` : ''}</small>` : ''}</div>
          <button type="button" data-gps="${f.k}">📡 Rileva</button>
        </div>${help}</div>`;
    }
    case 'photo': {
      const ids = Array.isArray(v) ? v : (v ? [v] : []);
      return `<div class="campo"><span class="lab">${esc(f.l)}</span>
        <div class="foto-griglia" data-foto-box="${f.k}">${ids.map(id => `<div class="foto"><img data-foto-id="${id}" alt=""><button type="button" class="x" data-delfoto="${f.k}|${id}">✕</button></div>`).join('')}
        <label class="foto-add">＋<input type="file" accept="image/*" capture="environment" data-photo="${f.k}" hidden></label></div>${help}</div>`;
    }
    case 'sign': {
      return `<div class="campo"><span class="lab">${esc(f.l)}</span>
        ${v && String(v).startsWith('data:') ? `<div class="firma-box"><img src="${v}" alt="firma"><button type="button" data-delfirma="${f.k}">Cancella</button></div>`
          : v ? `<div class="firma-box firma-remota"><span>✓ Firma registrata sul foglio (fatta su un altro telefono)</span><button type="button" data-delfirma="${f.k}">Firma di nuovo</button></div>`
            : `<div class="firma-box"><canvas data-sign="${f.k}" width="600" height="200"></canvas>
               <div class="firma-az"><button type="button" data-clearsign="${f.k}">Pulisci</button><button type="button" data-savesign="${f.k}">Conferma firma</button></div></div>`}</div>`;
    }
    case 'import': return `<button type="button" class="importa" data-import="${f.from}|${f.fromKey}|${f.toKey}">⇩ ${esc(f.l)}</button>`;
    case 'tally': return tallyHtml(f, d, sc);
    case 'table': return tabella(f, d, sc);
    default: return '';
  }
}

function tabella(f, d, sc) {
  const rows = Array.isArray(d[f.k]) ? d[f.k] : [];
  const totali = f.calcCols ? f.calcCols.map(cc => {
    const t = rows.reduce((a, r) => a + N((f.calc ? f.calc(r, d) : r)[cc.k]), 0);
    return `${cc.l}: <b>${R(t, 3)} ${cc.u || ''}</b>`;
  }).join(' · ') : '';
  return `<div class="campo tabella" data-tab="${f.k}">
    <span class="lab">${esc(f.l)} <em>(${rows.length} righe)</em></span>
    <div class="righe">${rows.map((r, i) => rigaTabella(f, r, i, d)).join('')}</div>
    <button type="button" class="agg" data-addrow="${f.k}">＋ Aggiungi ${esc(f.etichetta || 'elemento')}</button>
    ${totali ? `<div class="tot">${totali}</div>` : ''}
  </div>`;
}

function sintesiRiga(f, r) {
  return f.cols.slice(0, 3).map(c => {
    let v = r[c.k];
    if (c.t === 'sel') { const o = (typeof c.o === 'function' ? c.o() : c.o).find(x => String(x.v) === String(v)); v = o ? o.l.split(' —')[0] : v; }
    return v ? `<span>${esc(v)}${c.u ? ' ' + c.u : ''}</span>` : '';
  }).join('') || '<i>vuoto</i>';
}
function calcRiga(f, r, d) {
  if (!f.calcCols) return '';
  const calc = f.calc ? f.calc(r, d) : {};
  return f.calcCols.map(cc => R(calc[cc.k], 3) + ' ' + (cc.u || '')).join(' ');
}
function rigaTabella(f, r, i, d) {
  return `<div class="riga" data-i="${i}">
    <div class="riga-h" data-togglerow="${f.k}|${i}">
      <b>#${i + 1}</b><div class="riga-sint">${sintesiRiga(f, r)}</div>
      ${f.calcCols ? `<div class="riga-calc">${calcRiga(f, r, d)}</div>` : ''}
      <button type="button" class="x" data-delrow="${f.k}|${i}">✕</button>
    </div>
    <div class="riga-b ${S.rigaAperta === f.k + '|' + i ? 'aperta' : ''}">
      ${f.cols.map(c => `<label class="cella ${c.w ? 'w' + c.w : ''}"><span>${esc(c.l)}${c.u ? ` (${c.u})` : ''}</span>
        ${c.t === 'sel'
          ? `<select data-row="${f.k}|${i}|${c.k}"><option value="">—</option>${(typeof c.o === 'function' ? c.o() : c.o).map(o => `<option value="${esc(o.v)}" ${String(r[c.k]) === String(o.v) ? 'selected' : ''}>${esc(o.l)}</option>`).join('')}</select>`
          : c.t === 'num'
            ? `<input type="number" inputmode="decimal" step="${c.dec === 0 ? 1 : Math.pow(10, -(c.dec ?? 2))}" data-row="${f.k}|${i}|${c.k}" value="${esc(r[c.k] ?? '')}">`
            : `<input data-row="${f.k}|${i}|${c.k}" value="${esc(r[c.k] ?? '')}">`}
      </label>`).join('')}
    </div>
  </div>`;
}

/* ============================== 6. CALCOLI ============================== */
function calcolaScheda(sc, dati) {
  window.COEFF = S.coeff;
  return sc.calcolo(dati.data || {}, (S.plot && S.plot.data) || {});
}

/* ============================== 6a. CONTROLLI DI COMPLETEZZA =============
   Usati dal tasto "✓ Completata": blocco = la scheda non può essere chiusa; avvisi = si chiede conferma. */
function controlliScheda(schedaId, d) {
  const out = { blocco: '', avvisi: [] }, c = S.coeff;
  const nFoto = k => Array.isArray(d[k]) ? d[k].length : (d[k] ? 1 : 0);
  if (schedaId === 'anagrafica') {
    const haUtm = N(d.e_utm) > 0 && N(d.n_utm) > 0;
    if (!(d.gps && d.gps.lat) && !haUtm) out.avvisi.push('• La posizione del centro non è stata rilevata.');
    if (d.gps && d.gps.lat && !haUtm && !eQaqc(S.plot) && (d.gps.acc || 0) > 5) out.avvisi.push(`• Precisione del GPS ±${Math.round(d.gps.acc)} m: per il centro serve un ricevitore sub-metrico (RTK/PPK).`);
    if (!d.squadra) out.avvisi.push('• Squadra non indicata.');
  } else if (schedaId === 'b1_materializzazione') {
    if (!d.material) out.avvisi.push('• Tipo di picchetto non indicato.');
    if (!nFoto('foto_c')) out.avvisi.push('• Manca la foto del centro.');
    if ((d.riferimenti || []).filter(r => r && (r.desc || N(r.dist) > 0)).length < 2) out.avvisi.push('• Meno di due riferimenti nella monografia.');
  } else if (schedaId === 'b2_cavallettamento') {
    const st = statPiante(d, (S.plot && S.plot.data) || {});
    if (!st.n && !st.nMorte) out.blocco = 'Nessuna pianta registrata: il cavallettamento non può essere chiuso.';
    else if (!eQaqc(S.plot) && st.nCamp < c.nAltezzeMin) out.avvisi.push(`• Altezze campione: ${st.nCamp} su ${c.nAltezzeMin} richieste.`);
  } else if (schedaId === 'b2_necromassa') {
    if (!d.assenza && !(d.elementi || []).length) out.avvisi.push('• Nessun elemento inserito: se la necromassa manca spunta "Nessun elemento di necromassa".');
  } else if (schedaId === 'b2_rinnovazione') {
    if (!d.assenza && !(d.conteggi || []).length) out.avvisi.push('• Nessun conteggio inserito: se la rinnovazione manca spunta "Rinnovazione assente".');
  } else if (schedaId === 'b3_scansioni') {
    const sc = (d.scansioni || []).filter(r => r && r.tipo);
    if (!sc.length) out.blocco = 'Nessuna scansione annotata.';
    else {
      if (sc.some(r => r.tipo === 'MLS_SLAM' && r.anello === 'N')) out.avvisi.push('• Una scansione MLS-SLAM non ha l\'anello chiuso (richiesto dall\'Allegato, voce B.3).');
      const q = (S.plot && S.plot.pianificato) || {};
      if ((q.riferim === 'S' || q.tls === 'S') && !sc.some(r => r.tipo === 'TLS')) out.avvisi.push('• Area di riferimento: manca la scansione TLS.');
    }
  } else if (schedaId === 'b5_carote') {
    if (!(d.carote || []).filter(r => r && (r.sp || N(r.d) > 0)).length) out.blocco = 'Nessuna carota inserita.';
  }
  return out;
}

/* ============================== 6b. CAVALLETTAMENTO VELOCE ===============
   Campo di tipo "tally". Le piante sono righe { sp, d, h?, t?, n?, c? } nel dato della scheda:
   - pianta per pianta: specie con un tocco, diametro sul tastierino, Registra
     (t = tipo se diverso da "viva", h = altezza dell'albero campione);
   - per classi: griglia specie × classe di diametro, un tocco = una pianta in più
     (n = numero di piante, c = ampiezza della classe in cm, d = centro della classe).
   Le due modalità possono convivere nella stessa area (es. polloni per classi, matricine una per una). */
const TY = { plotId: null, sp: '', t: 'V', buf: '', hbuf: '', fase: 'd', modo: 'p', meno: false, lista: false, max: 0, mod: -1 };

function tyInit(d) {
  const id = S.plot ? S.plot.id : null;
  if (TY.plotId === id) return;
  const gov = (S.plot && S.plot.data && S.plot.data.governo) || '';
  Object.assign(TY, { plotId: id, sp: '', t: (gov === 'CEDUO_MATR' || gov === 'CEDUO_INV') ? 'P' : 'V', buf: '', hbuf: '', fase: 'd',
    modo: d.modo === 'c' ? 'c' : 'p', meno: false, lista: false, max: 0, mod: -1 });
}
/* specie sui tasti rapidi: quelle scelte a mano, poi le più frequenti nell'area, la specie prevalente e quelle attese dal piano */
function tySpecieRapide(d) {
  const out = [];
  const agg = c => { if (c && SPECIE_MAP[c] && !out.includes(c)) out.push(c); };
  (Array.isArray(d.specie_rapide) ? d.specie_rapide : []).forEach(agg);
  const conta = {};
  (d.piante || []).forEach(r => { conta[r.sp] = (conta[r.sp] || 0) + nPiante(r); });
  Object.keys(conta).sort((a, b) => conta[b] - conta[a]).forEach(agg);
  if (S.plot) {
    agg(S.plot.data && S.plot.data.specie_prev);
    ((S.plot.pianificato && S.plot.pianificato.specie_attese) || []).forEach(agg);
  }
  if (!out.length) ['CE', 'RO', 'FA'].forEach(agg);
  return out;
}
const tyAmpiezzaClasse = d => +d.classe_w || S.coeff.ampiezzaClasse || 5;
const tyPrimaClasse = w => { let c = w; while (c + w / 2 <= S.coeff.sogliaCavallettamento) c += w; return c; };

function tallyHtml(f, d, sc) {
  tyInit(d);
  const righe = Array.isArray(d[f.k]) ? d[f.k] : [];
  const rapide = tySpecieRapide(d);
  if (!rapide.includes(TY.sp)) TY.sp = rapide[0];
  const st = statPiante(d, (S.plot && S.plot.data) || {});
  const specie = rapide.map(c => `<button type="button" class="ty-sp ${TY.sp === c ? 'on' : ''}" data-ty="sp" data-v="${c}"><b>${c}</b><span>${esc(nomeSpecie(c))}</span></button>`).join('')
    + `<button type="button" class="ty-sp piu" data-ty="piu-specie"><b>＋</b><span>altra specie</span></button>`;
  const tipi = TIPI_PIANTA.map(t => `<button type="button" class="chip ${TY.t === t.v ? 'on' : ''}" data-ty="tipo" data-v="${t.v}">${t.l}</button>`).join('');
  return `<div class="campo tally" data-tally="${f.k}">
    <div class="ty-modi"><button type="button" class="${TY.modo !== 'c' ? 'on' : ''}" data-ty="modo" data-v="p">Pianta per pianta</button><button type="button" class="${TY.modo === 'c' ? 'on' : ''}" data-ty="modo" data-v="c">Piedilista per classi</button></div>
    <div class="ty-specie">${specie}</div>
    <div class="chips ty-tipi">${tipi}</div>
    ${TY.modo === 'c' ? tyGriglia(d, righe, rapide) : tyTastierino(righe)}
    <div class="ty-tot">Piante <b>${st.n + st.nMorte}</b>${st.nMorte ? ` (${st.nMorte} morte)` : ''} · G <b>${R(st.gHa, 1)}</b> m²/ha · altezze <b class="${st.nCamp >= S.coeff.nAltezzeMin ? 'ok-t' : 'warn-t'}">${st.nCamp}/${S.coeff.nAltezzeMin}</b></div>
    <button type="button" class="ty-lista-btn" data-ty="lista">${TY.lista ? '▾' : '▸'} Elenco delle piante registrate (${righe.length} ${righe.length === 1 ? 'riga' : 'righe'})</button>
    ${TY.lista ? tyLista(righe) : ''}
  </div>`;
}

function tyEtichetta(r, i) {
  return `#${i + 1} ${esc(r.sp || '?')} <b>${esc(String(r.d).replace('.', ','))}</b>${r.h ? ' · h ' + esc(String(r.h).replace('.', ',')) : ''}${r.t && r.t !== 'V' ? ' · ' + r.t : ''}`;
}
function tyTastierino(righe) {
  const tasti = ['7', '8', '9', '4', '5', '6', '1', '2', '3', ',', '0', '⌫'];
  const ultime = righe.map((r, i) => ({ r, i })).filter(x => !x.r.c).slice(-6).reverse();
  const inH = TY.fase === 'h';
  return `<div class="ty-display">
      <button type="button" class="ty-campo ${inH ? '' : 'att'}" data-ty="fase" data-v="d"><span>Diametro</span><b>${esc(TY.buf || '–')}</b><em>cm</em></button>
      <button type="button" class="ty-campo ${inH ? 'att' : ''}" data-ty="fase" data-v="h"><span>Altezza campione</span><b>${esc(TY.hbuf || '–')}</b><em>m</em></button>
    </div>
    <div class="ty-tasti">${tasti.map(t => `<button type="button" data-ty="tasto" data-v="${t}">${t}</button>`).join('')}</div>
    <div class="ty-az">
      <button type="button" class="ty-undo" data-ty="annulla" ${ultime.length ? '' : 'disabled'}>↶ Annulla ultima</button>
      <button type="button" class="primario ty-ok" data-ty="registra">＋ Registra</button>
    </div>
    <div class="ty-ultime">${ultime.map((x, k) => `<button type="button" class="ty-u ${k === 0 ? 'nuova' : ''}" data-ty="modifica" data-v="${x.i}">${tyEtichetta(x.r, x.i)}</button>`).join('')
      || '<span class="muted small">Scegli la specie, scrivi il diametro e premi Registra. Per l\'altezza tocca il riquadro Altezza prima di registrare.</span>'}</div>`;
}

function tyGriglia(d, righe, rapide) {
  const w = tyAmpiezzaClasse(d), c0 = tyPrimaClasse(w);
  const altre = righe.filter(r => r.c && +r.c !== w).length;
  const conta = {}; let maxUsata = 0;
  righe.forEach(r => {
    if (!r.c || +r.c !== w || (r.t || 'V') !== TY.t) return;
    conta[r.sp + '|' + (+r.d)] = (conta[r.sp + '|' + (+r.d)] || 0) + nPiante(r);
    if (+r.d > maxUsata) maxUsata = +r.d;
  });
  const nRighe = Math.min(60, Math.ceil(60 / w));
  const ultima = Math.max(c0 + (nRighe - 1) * w, maxUsata, TY.max || 0);
  TY.max = ultima;
  const fmt = x => String(Math.round(x * 10) / 10).replace('.', ',');
  let corpo = '';
  for (let c = c0; c <= ultima + 1e-9; c += w) {
    corpo += `<tr><th title="${fmt(c - w / 2)}–${fmt(c + w / 2)} cm">${fmt(c)}</th>${rapide.map(sp => {
      const n = conta[sp + '|' + c] || 0;
      return `<td><button type="button" class="ty-c ${n ? 'pieno' : ''} ${sp === TY.sp ? 'col' : ''}" data-ty="cella" data-v="${sp}|${c}">${n || ''}</button></td>`;
    }).join('')}</tr>`;
  }
  const tipo = (TIPI_PIANTA_MAP[TY.t] || {}).l || '';
  return `<div class="ty-gr-info muted small">Un tocco nella casella = una pianta in più (${esc(tipo.toLowerCase())}). La prima classe parte dalla soglia di ${fmt(S.coeff.sogliaCavallettamento)} cm.${altre ? ' Ci sono ' + altre + ' righe contate con un\'altra ampiezza di classe: restano nell\'elenco.' : ''}</div>
    <div class="ty-gr-az">
      <button type="button" class="${TY.meno ? 'on' : ''}" data-ty="meno">${TY.meno ? '− Tolgo una pianta (attivo)' : '− Togli una pianta'}</button>
      <label>Classi di <select data-ty-w>${[1, 2, 5].map(x => `<option value="${x}" ${x === w ? 'selected' : ''}>${x} cm</option>`).join('')}</select></label>
    </div>
    <div class="ty-gr-box"><table class="ty-gr"><thead><tr><th>cm</th>${rapide.map(sp => `<th class="${sp === TY.sp ? 'col' : ''}" title="${esc(nomeSpecie(sp))}">${sp}</th>`).join('')}</tr></thead><tbody>${corpo}</tbody></table></div>
    <button type="button" class="agg" data-ty="piu-classi">＋ Classi più grandi</button>`;
}

function tyLista(righe) {
  if (!righe.length) return '<div class="ty-lista muted small">Nessuna pianta registrata.</div>';
  const out = [];
  for (let i = righe.length - 1; i >= 0; i--) {
    const r = righe[i];
    out.push(`<button type="button" class="ty-r" data-ty="modifica" data-v="${i}"><b>#${i + 1}</b><span>${esc(nomeSpecie(r.sp))}</span><span>${esc(String(r.d).replace('.', ','))} cm${r.c ? ' × ' + nPiante(r) : ''}</span><span>${r.h ? 'h ' + esc(String(r.h).replace('.', ',')) + ' m' : ''}</span><span>${esc((TIPI_PIANTA_MAP[r.t || 'V'] || {}).l || '')}${r.c ? ' · classe' : ''}</span></button>`);
  }
  return `<div class="ty-lista"><div class="muted small">Dalla più recente. Tocca una riga per correggerla o eliminarla.</div>${out.join('')}</div>`;
}

function tallyBind(root) {
  root.querySelectorAll('[data-ty]').forEach(el => el.onclick = ev => { ev.preventDefault(); ev.stopPropagation(); tyAzione(el.dataset.ty, el.dataset.v); });
  const w = root.querySelector('[data-ty-w]'); if (w) w.onchange = () => tyCambiaAmpiezza(+w.value);
  tySveglia(true);
}
/* durante il cavallettamento lo schermo non si spegne fra una pianta e l'altra (dove il telefono lo consente) */
let tyBlocco = null;
async function tySveglia(acceso) {
  try {
    if (acceso && !tyBlocco && navigator.wakeLock) {
      tyBlocco = await navigator.wakeLock.request('screen');
      tyBlocco.addEventListener('release', () => { tyBlocco = null; });
    } else if (!acceso && tyBlocco) { const b = tyBlocco; tyBlocco = null; await b.release(); }
  } catch (e) { tyBlocco = null; }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && document.querySelector('[data-tally]')) tySveglia(true); });
function tyRidisegna() {
  const box = document.querySelector('[data-tally]'); if (!box) return;
  const f = trovaCampo(box.dataset.tally), y = window.scrollY;
  const tmp = document.createElement('div');
  tmp.innerHTML = tallyHtml(f, datiCorrenti(), SCHEDE_MAP[S.param]);
  const nuovo = tmp.firstElementChild;
  box.replaceWith(nuovo); tallyBind(nuovo); window.scrollTo(0, y);
}
function tySalva(arr) {
  setVal('piante', arr);
  tyRidisegna(); aggiornaCalcBox();
  if (navigator.vibrate) { try { navigator.vibrate(20); } catch (e) {} }
}
function tyAzione(a, v) {
  switch (a) {
    case 'modo': TY.modo = v; TY.meno = false; setVal('modo', v, true); return tyRidisegna();
    case 'sp': TY.sp = v; return tyRidisegna();
    case 'tipo': TY.t = v; return tyRidisegna();
    case 'fase': TY.fase = v; return tyRidisegna();
    case 'tasto': return tyTasto(v);
    case 'registra': return tyRegistra();
    case 'annulla': return tyAnnulla();
    case 'cella': { const [sp, c] = String(v).split('|'); return tyCella(sp, +c); }
    case 'meno': TY.meno = !TY.meno; return tyRidisegna();
    case 'piu-classi': TY.max = (TY.max || 0) + 4 * tyAmpiezzaClasse(datiCorrenti()); return tyRidisegna();
    case 'lista': TY.lista = !TY.lista; return tyRidisegna();
    case 'modifica': return tyModale(+v);
    case 'piu-specie': return tyScegliSpecie();
  }
}
/* il tastierino aggiorna solo il riquadro attivo (nessun ridisegno: resta pronto al tocco successivo) */
function tyTasto(v) {
  const k = TY.fase === 'h' ? 'hbuf' : 'buf';
  let s = TY[k];
  if (v === '⌫') s = s.slice(0, -1);
  else if (v === ',') { if (!s.includes(',')) s = (s || '0') + ','; }
  else if (s.replace(',', '').length < 4) s += v;
  TY[k] = s;
  const el = document.querySelector('.ty-campo.att b'); if (el) el.textContent = s || '–';
}
function tyRegistra() {
  const dd = N(TY.buf), hh = N(TY.hbuf), soglia = S.coeff.sogliaCavallettamento;
  if (!TY.sp) return avviso('Scegli la specie.');
  if (!dd) return avviso('Scrivi il diametro sul tastierino.');
  if (dd < soglia) return avviso(`Diametro sotto la soglia di cavallettamento (${String(soglia).replace('.', ',')} cm): pianta non registrata.`);
  if (dd > 250) return avviso('Diametro oltre 250 cm: controlla il valore.');
  if (TY.hbuf && (hh < 1.3 || hh > 60)) return avviso('Altezza fuori dai limiti (1,3-60 m): controlla il valore.');
  const r = { sp: TY.sp, d: dd };
  if (hh) r.h = hh;
  if (TY.t && TY.t !== 'V') r.t = TY.t;
  const d = datiCorrenti();
  TY.buf = ''; TY.hbuf = ''; TY.fase = 'd';
  tySalva([...(d.piante || []), r]);
  if (dd > 120) avviso(`Registrato un diametro di ${String(dd).replace('.', ',')} cm: se è un errore tocca la pianta qui sotto per correggerla.`);
}
function tyAnnulla() {
  const d = datiCorrenti(), arr = [...(d.piante || [])];
  let i = arr.length - 1;
  while (i >= 0 && arr[i].c) i--;
  if (i < 0) return;
  const r = arr[i]; arr.splice(i, 1);
  tySalva(arr); avviso(`Tolta la pianta #${i + 1}: ${r.sp} ${String(r.d).replace('.', ',')} cm.`);
}
function tyCella(sp, c) {
  const d = datiCorrenti(), w = tyAmpiezzaClasse(d), arr = [...(d.piante || [])];
  const i = arr.findIndex(r => r.c && +r.c === w && r.sp === sp && Math.abs(+r.d - c) < 1e-6 && (r.t || 'V') === TY.t);
  if (TY.meno) {
    if (i < 0) return;
    const n = nPiante(arr[i]) - 1;
    if (n <= 0) arr.splice(i, 1); else arr[i] = { ...arr[i], n };
  } else if (i >= 0) arr[i] = { ...arr[i], n: nPiante(arr[i]) + 1 };
  else { const r = { sp, d: c, n: 1, c: w }; if (TY.t !== 'V') r.t = TY.t; arr.push(r); }
  TY.sp = sp;
  tySalva(arr);
}
function tyCambiaAmpiezza(w) {
  const d = datiCorrenti();
  if ((d.piante || []).some(r => r.c && +r.c !== w)) {
    avviso('Ci sono già piante contate con un\'altra ampiezza di classe: toglile (o correggile dall\'elenco) prima di cambiare.');
    return tyRidisegna();
  }
  TY.max = 0; setVal('classe_w', w, true); tyRidisegna();
}

/* correzione di una pianta (o di una classe): si apre toccandola nell'elenco o fra le ultime registrate */
function tyModale(i) {
  const d = datiCorrenti(), r = (d.piante || [])[i]; if (!r) return;
  TY.mod = i;
  const sel = (id, opts, val) => `<select id="${id}">${opts.map(o => `<option value="${esc(o.v)}" ${String(val ?? '') === String(o.v) ? 'selected' : ''}>${esc(o.l)}</option>`).join('')}</select>`;
  const cs = [{ v: '', l: '—' }, { v: 'DOM', l: 'Dominante' }, { v: 'CODOM', l: 'Codominante' }, { v: 'INTERM', l: 'Intermedia' }, { v: 'DOMIN', l: 'Dominata' }];
  modale(r.c ? `Classe di diametro — riga #${i + 1}` : `Pianta #${i + 1}`, `
    <label>Specie${sel('tm-sp', SPECIE_OPZIONI, r.sp)}</label>
    <label>Tipo${sel('tm-t', TIPI_PIANTA, r.t || 'V')}</label>
    <label>Diametro${r.c ? ' (centro della classe)' : ''} <em>(cm)</em><input id="tm-d" type="number" inputmode="decimal" step="0.1" value="${esc(r.d)}"></label>
    ${r.c ? `<label>Numero di piante nella classe<input id="tm-n" type="number" inputmode="numeric" step="1" min="1" value="${nPiante(r)}"></label>`
      : `<label>Altezza dell'albero campione <em>(m)</em><input id="tm-h" type="number" inputmode="decimal" step="0.1" value="${esc(r.h ?? '')}"></label>
    <details class="ty-extra" ${(r.az !== undefined || r.ds !== undefined || r.cs || r.mt || r.nt) ? 'open' : ''}><summary>Altri dati (facoltativi: posizione, classe sociale, note)</summary>
      <label>Azimut dal centro <em>(°)</em><input id="tm-az" type="number" inputmode="numeric" step="1" value="${esc(r.az ?? '')}"></label>
      <label>Distanza dal centro <em>(m)</em><input id="tm-ds" type="number" inputmode="decimal" step="0.1" value="${esc(r.ds ?? '')}"></label>
      <label>Classe sociale${sel('tm-cs', cs, r.cs)}</label>
      <label class="campo check"><input id="tm-mt" type="checkbox" ${r.mt ? 'checked' : ''}><span>Da asportare (simulazione di intervento)</span></label>
      <label>Note<input id="tm-nt" value="${esc(r.nt ?? '')}"></label>
    </details>`}
    <div class="azioni"><button class="primario" data-a="ty-salva-riga">Salva</button><button class="pericolo" data-a="ty-del-riga">Elimina</button></div>`);
}
function tySalvaRiga(elimina) {
  const d = datiCorrenti(), arr = [...(d.piante || [])], i = TY.mod, r0 = arr[i];
  if (!r0) return;
  if (elimina) arr.splice(i, 1);
  else {
    const g = id => { const e = document.getElementById(id); return e ? e.value : ''; };
    const r = { sp: g('tm-sp'), d: N(g('tm-d')) };
    if (!r.sp || !r.d) return avviso('Specie e diametro sono obbligatori.');
    if (r.d < S.coeff.sogliaCavallettamento && !r0.c) return avviso('Diametro sotto la soglia di cavallettamento.');
    const t = g('tm-t'); if (t && t !== 'V') r.t = t;
    if (r0.c) { r.c = r0.c; r.n = Math.max(1, Math.round(N(g('tm-n')) || 1)); }
    else {
      const h = N(g('tm-h')); if (h) r.h = h;
      const az = g('tm-az'), ds = g('tm-ds'), cs = g('tm-cs'), nt = g('tm-nt').trim(), mt = document.getElementById('tm-mt');
      if (az !== '') r.az = N(az);
      if (ds !== '') r.ds = N(ds);
      if (cs) r.cs = cs;
      if (mt && mt.checked) r.mt = 1;
      if (nt) r.nt = nt;
    }
    arr[i] = r;
  }
  document.querySelectorAll('.modale').forEach(m => m.remove());
  TY.mod = -1;
  tySalva(arr);
}
function tyScegliSpecie() {
  const rapide = tySpecieRapide(datiCorrenti());
  modale('Aggiungi una specie ai tasti', `<div class="ty-pick">${SPECIE.map(s => `<button type="button" class="ty-sp ${rapide.includes(s.c) ? 'on' : ''}" data-a="ty-specie" data-id="${s.c}"><b>${s.c}</b><span>${esc(s.n)}</span></button>`).join('')}</div>`);
}
function tyAggiungiSpecie(c) {
  const d = datiCorrenti(), l = tySpecieRapide(d);
  if (!l.includes(c)) l.push(c);
  TY.sp = c;
  document.querySelectorAll('.modale').forEach(m => m.remove());
  setVal('specie_rapide', l, true);
  tyRidisegna();
}

/* ============================== 7. AZIONI =============================== */
function bind() {
  const app = document.getElementById('app');

  app.querySelectorAll('[data-a]').forEach(el => el.onclick = ev => {
    ev.stopPropagation(); azione(el.dataset.a, el.dataset.id, el);
  });
  const cerca = document.getElementById('cerca');
  if (cerca) cerca.oninput = e => { S.filtro = e.target.value; const y = window.scrollY; render(); window.scrollTo(0, y); const n = document.getElementById('cerca'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } };   // v1.6: la tastiera resta aperta mentre si cerca
  app.querySelectorAll('[data-archf]').forEach(el => {
    const k = el.dataset.archf;
    const h = () => { S.archFiltro[k] = el.value; const y = window.scrollY; render(); window.scrollTo(0, y); const n = document.querySelector(`[data-archf="${k}"]`); if (n && n.tagName === 'INPUT') { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } };
    if (el.tagName === 'INPUT') el.oninput = h; else el.onchange = h;
  });

  app.querySelectorAll('[data-f]').forEach(el => {
    const k = el.dataset.f;
    const h = () => { setVal(k, el.type === 'checkbox' ? el.checked : el.value); };
    el.onchange = h;
    if (el.tagName === 'INPUT' && el.type !== 'checkbox' || el.tagName === 'TEXTAREA')
      el.oninput = () => { setVal(k, el.value, true); aggiornaCalcBox(); };
  });
  app.querySelectorAll('[data-multi]').forEach(el => el.onclick = () => {
    const k = el.dataset.multi, v = el.dataset.v;
    const d = datiCorrenti(); const arr = Array.isArray(d[k]) ? [...d[k]] : [];
    const i = arr.indexOf(v); i >= 0 ? arr.splice(i, 1) : arr.push(v);
    setVal(k, arr); ridisegna();
  });
  app.querySelectorAll('[data-gps]').forEach(el => el.onclick = () => rilevaGps(el.dataset.gps, el));
  app.querySelectorAll('select[data-codice]').forEach(el => el.onchange = () => selezionaCodice(el.value));
  app.querySelectorAll('[data-photo]').forEach(el => el.onchange = e => aggiungiFoto(el.dataset.photo, e.target.files[0]));
  app.querySelectorAll('[data-delfoto]').forEach(el => el.onclick = () => {
    const [k, id] = el.dataset.delfoto.split('|');
    const d = datiCorrenti(); setVal(k, (d[k] || []).filter(x => x !== id)); DB.del('foto', id); ridisegna();
  });
  app.querySelectorAll('[data-foto-id]').forEach(async img => {
    const f = await DB.get('foto', img.dataset.fotoId);
    if (f && f.dati) { img.src = f.dati; return; }
    const box = img.closest('.foto'); if (!box) return;   // v1.7: foto rimasta sul foglio (area recuperata da un altro telefono)
    box.classList.add('remota'); img.remove();
    box.insertAdjacentHTML('afterbegin', `<span class="remota-t">☁<br>${f && !f.mancante ? 'sul foglio' + (f.n ? '<br>n. ' + esc(f.n) : '') : 'non trovata'}</span>`);
  });
  app.querySelectorAll('[data-miesel]').forEach(el => el.onchange = () => { S.mieSel[el.dataset.miesel] = el.checked; aggiornaContaMie(); });
  const mf = document.getElementById('mie-foto'); if (mf) mf.onchange = () => { S.mieFoto = mf.checked; };
  app.querySelectorAll('[data-addrow]').forEach(el => el.onclick = () => {
    const k = el.dataset.addrow, d = datiCorrenti();
    const f = trovaCampo(k); const nuova = {};
    f.cols.forEach(c => {
      if (c.def !== undefined) nuova[c.k] = c.def;
      const ult = c.ric ? S.ultimi[S.param + '.' + k + '.' + c.k] : undefined;   // ultimo valore usato (es. strumento)
      if (ult !== undefined && ult !== '') nuova[c.k] = ult;
    });
    const arr = [...(d[k] || []), nuova];
    S.rigaAperta = k + '|' + (arr.length - 1);
    setVal(k, arr); ridisegna();
  });
  app.querySelectorAll('[data-delrow]').forEach(el => el.onclick = ev => {
    ev.stopPropagation();
    const [k, i] = el.dataset.delrow.split('|'); const d = datiCorrenti();
    const arr = [...(d[k] || [])]; arr.splice(+i, 1); setVal(k, arr); ridisegna();
  });
  app.querySelectorAll('[data-togglerow]').forEach(el => el.onclick = () => {
    S.rigaAperta = S.rigaAperta === el.dataset.togglerow ? null : el.dataset.togglerow; ridisegna();
  });
  app.querySelectorAll('[data-row]').forEach(el => {
    const [k, i, c] = el.dataset.row.split('|');
    const scrivi = () => {
      const d = datiCorrenti(); const arr = [...(d[k] || [])];
      arr[+i] = { ...arr[+i], [c]: el.value }; setVal(k, arr, true);
      aggiornaRiga(k, +i); aggiornaCalcBox();
    };
    el.oninput = scrivi;
    el.onchange = scrivi;
  });
  app.querySelectorAll('[data-import]').forEach(el => el.onclick = () => {
    const [from, fk, tk] = el.dataset.import.split('|');
    const src = (S.schede[from] && S.schede[from].data && S.schede[from].data[fk]) || [];
    if (!src.length) return avviso('La scheda di origine non contiene ancora piante.');
    setVal(tk, JSON.parse(JSON.stringify(src)));
    avviso(src.length + ' piante importate dalla scheda del cavallettamento.'); ridisegna();
  });
  app.querySelectorAll('[data-sign]').forEach(cv => firmaInit(cv));
  app.querySelectorAll('[data-savesign]').forEach(el => el.onclick = () => {
    const cv = app.querySelector(`[data-sign="${el.dataset.savesign}"]`);
    if (!cv || !cv.dataset.tratti) return avviso('Traccia la firma nel riquadro prima di confermare.');
    setVal(el.dataset.savesign, cv.toDataURL('image/png')); ridisegna();
  });
  app.querySelectorAll('[data-clearsign]').forEach(el => el.onclick = () => {
    const cv = app.querySelector(`[data-sign="${el.dataset.clearsign}"]`);
    const c = cv.getContext('2d'); c.clearRect(0, 0, cv.width, cv.height); delete cv.dataset.tratti;
  });
  app.querySelectorAll('[data-delfirma]').forEach(el => el.onclick = () => { setVal(el.dataset.delfirma, ''); ridisegna(); });
  app.querySelectorAll('[data-tally]').forEach(tallyBind);
}

function trovaCampo(k) {
  const sc = SCHEDE_MAP[S.param];
  for (const sez of sc.sezioni) for (const f of sez.f) if (f.k === k) return f;
  return null;
}
function datiCorrenti() {
  const id = S.param;
  if (!S.schede[id]) S.schede[id] = { id: uid('s'), plotId: S.plot.id, schedaId: id, data: applicaDefault(id, {}), stato: 'bozza' };
  return S.schede[id].data;
}

/* precompila i valori predefiniti delle schede (metodo, soglie, raggio, data) */
function applicaDefault(schedaId, data) {
  const sc = SCHEDE_MAP[schedaId]; if (!sc) return data;
  const prima = !data._ric;   // gli ultimi valori usati si propongono una volta sola: un campo svuotato a mano resta vuoto
  sc.sezioni.forEach(sez => sez.f.forEach(f => {
    if (data[f.k] === undefined || data[f.k] === '') {
      const ult = (prima && f.ric) ? S.ultimi[schedaId + '.' + f.k] : undefined;
      if (ult !== undefined && ult !== '') data[f.k] = ult;
      else if (f.def !== undefined) data[f.k] = f.def;
      else if (f.t === 'date' && f.k === 'data') data[f.k] = oggi();
    }
  }));
  data._ric = 1;
  return data;
}
/* campi da cui dipende la visibilità di altri campi: al cambio la scheda va ridisegnata */
function chiaviCondizionali(schedaId) {
  const sc = SCHEDE_MAP[schedaId], out = new Set();
  if (sc) sc.sezioni.forEach(sez => { if (sez.showIfS) out.add(sez.showIfS.k); sez.f.forEach(f => { if (f.showIf) out.add(f.showIf.k); }); });
  return out;
}
/* stato dell'area: completata quando lo sono tutte le schede previste dal piano per quel punto */
function statoPlot(p, schede) {
  const rich = schedeRichieste(p);
  const fatta = id => { const x = schede[id]; return !!(x && (x.stato === 'completata' || x.stato === 'validata')); };
  p.schedeCompilate = Object.values(schede).filter(x => x.schedaId !== 'anagrafica' && x.stato && x.stato !== 'vuota').length;
  p.schedeRichieste = rich.length; p.schedeFatte = rich.filter(fatta).length;
  p.stato = rich.length && rich.every(fatta) ? 'completata' : 'in corso';
}
/* ricorda gli ultimi valori dei campi marcati "ric" (squadra, operatori, metodo GNSS, picchetto, strumento…) */
function ricordaValori(schedaId, data) {
  const sc = SCHEDE_MAP[schedaId]; if (!sc || !data) return;
  let cambiato = false;
  const segna = (k, v) => { if (v !== undefined && v !== '' && v !== null && S.ultimi[k] !== v) { S.ultimi[k] = v; cambiato = true; } };
  sc.sezioni.forEach(sez => sez.f.forEach(f => {
    if (f.ric) segna(schedaId + '.' + f.k, data[f.k]);
    if (f.t === 'table' && Array.isArray(data[f.k]) && data[f.k].length)
      f.cols.forEach(c => { if (c.ric) segna(schedaId + '.' + f.k + '.' + c.k, data[f.k][data[f.k].length - 1][c.k]); });
  }));
  if (cambiato) DB.put('kv', S.ultimi, 'ultimi');
}
let tSalva;
function setVal(k, v, differito) {
  const d = datiCorrenti(); d[k] = v;
  if (k === 'codice' && S.param === 'anagrafica' && S.plot) {
    const el = document.querySelector('.stato-cod'); const st = statoCodice(S.plot, v);
    if (el) { el.className = 'help stato-cod ' + st.cls; el.textContent = (st.cls === 'ok' ? '✓ ' : '⚠ ') + st.txt; }
  }
  S.schede[S.param].modificato = adesso();
  clearTimeout(tSalva);
  tSalva = setTimeout(() => salvaSchedaCorrente(), differito ? 700 : 100);
  aggiornaCampiCalcolati();
  if (!differito && chiaviCondizionali(S.param).has(k)) ridisegna();
}

/* ricalcola i campi di tipo "calc" (superficie dell'ADS, lunghezza dei transetti…) */
function aggiornaCampiCalcolati() {
  const sc = SCHEDE_MAP[S.param]; if (!sc) return;
  const d = datiCorrenti();
  document.querySelectorAll('[data-calc]').forEach(out => {
    for (const sez of sc.sezioni) for (const f of sez.f)
      if (f.k === out.dataset.calc && f.fn) out.textContent = f.fn(d);
  });
}
/* Aggiorna in posto la sintesi di una riga di tabella e i totali, senza
   ridisegnare il form: durante la digitazione il campo non deve perdere il fuoco. */
function aggiornaRiga(k, i) {
  const f = trovaCampo(k); if (!f) return;
  const d = datiCorrenti(); const r = (d[k] || [])[i]; if (!r) return;
  const box = document.querySelector(`[data-tab="${k}"] .riga[data-i="${i}"]`);
  if (box) {
    const s = box.querySelector('.riga-sint'); if (s) s.innerHTML = sintesiRiga(f, r);
    const c = box.querySelector('.riga-calc'); if (c) c.textContent = calcRiga(f, r, d);
  }
  const tot = document.querySelector(`[data-tab="${k}"] .tot`);
  if (tot && f.calcCols) tot.innerHTML = f.calcCols.map(cc => {
    const t = (d[k] || []).reduce((a, x) => a + N((f.calc ? f.calc(x, d) : x)[cc.k]), 0);
    return `${cc.l}: <b>${R(t, 3)} ${cc.u || ''}</b>`;
  }).join(' · ');
}

/* aggiorna solo il riquadro del valore dell'indicatore, senza ridisegnare il form
   (così il campo in cui si sta scrivendo non perde il fuoco) */
let tCalc;
function aggiornaCalcBox() {
  clearTimeout(tCalc);
  tCalc = setTimeout(() => {
    const sc = SCHEDE_MAP[S.param]; if (!sc || !sc.calcolo) return;
    const box = document.querySelector('.wrap > .calc'); if (!box) return;
    const tmp = document.createElement('div');
    tmp.innerHTML = boxCalcolo(sc, S.schede[S.param]);
    box.replaceWith(tmp.firstElementChild);
  }, 220);
}

function ridisegna() {
  const y = window.scrollY;
  const app = document.getElementById('app');
  app.innerHTML = intestazione() + vistaScheda();
  bind(); window.scrollTo(0, y); aggiornaStatoRete();
}

function rigaVuota(r) {
  return !r || typeof r !== 'object' || !Object.keys(r).some(k => r[k] !== '' && r[k] !== null && r[k] !== undefined && r[k] !== false);
}
async function salvaSchedaCorrente() {
  const s = S.schede[S.param]; if (!s) return;
  // righe vuote delle tabelle (aggiunte e non compilate) non vengono salvate
  Object.keys(s.data || {}).forEach(k => {
    const v = s.data[k];
    if (Array.isArray(v) && v.length && typeof v[0] === 'object' && v[0] !== null) s.data[k] = v.filter(r => !rigaVuota(r));
  });
  s.stato = s.data._stato || 'bozza';
  if (S.plot && S.plot.supervisione) { s.utente = s.utente || S.plot.utente; s.revisore = S.utente.u; S.plot.revisore = S.utente.u; }   // v1.7: correzione dell'amministratore
  else s.utente = S.utente.u;
  s.modificato = adesso(); s.sync = false;
  await DB.put('schede', s);
  if (S.param === 'anagrafica') {
    S.plot.codice = s.data.codice || S.plot.codice;
    S.plot.data = s.data;
    // riferimento al piano sempre allineato al codice (cambio codice = cambio punto; codice fuori piano = nessun riferimento)
    const q = pianificatoPerCodice(S.plot.codice);
    if (q) { S.plot.codice = q.ads_id; s.data.codice = q.ads_id; }   // stessa grafia del piano (es. gm-con-01 -> GM-CON-01)
    if (q && (!S.plot.pianificato || S.plot.pianificato.ads_id !== q.ads_id)) S.plot.pianificato = riferimentoPianificato(q);
    if (!q && S.plot.pianificato && S.pianificati.length) S.plot.pianificato = null;
  }
  S.plot.modificato = adesso(); S.plot.sync = false;
  statoPlot(S.plot, S.schede);
  ricordaValori(S.param, s.data);
  await DB.put('plots', S.plot);
}

async function azione(a, id, el) {
  switch (a) {
    case 'crea-admin': return creaAdmin();
    case 'login': return login();
    case 'logout': S.utente = null; sessionStorage.removeItem('ads_utente'); return render();
    case 'home': S.plot = null; return vai('home');
    case 'impostazioni': if (!isAdmin()) return avviso('Le impostazioni sono riservate all\'amministratore: usa il tasto 🔑 con il codice.'); return vai('impostazioni');
    case 'diventa-admin': return modale('Codice amministratore', `<p class="muted small">Inserisci il codice del responsabile del progetto per rendere amministratore l'utenza <b>${esc(S.utente.u)}</b> su questo dispositivo.</p>
      <label>Codice<input id="adm-code" type="password" autocomplete="off"></label><div class="azioni"><button class="primario" data-a="conferma-admin">Conferma</button></div><p class="err" id="adm-err"></p>`);
    case 'conferma-admin': return confermaAdmin();
    case 'riepilogo': return vai('riepilogo');
    case 'archivio': if (!isAdmin()) return avviso('L\'archivio di progetto è riservato all\'amministratore.'); return vai('archivio');
    case 'arch-agg': return aggiornaArchivio();
    case 'arch-apri': return modaleArchivioArea(id);
    case 'arch-csv': return esportaArchivioCsv();
    case 'arch-azzera-filtri': S.archFiltro = { q: '', ril: '', strato: '', stato: '' }; return render();
    case 'arch-scarica': return scaricaDaArchivio(id);
    case 'mie': return apriMie();
    case 'mie-agg': return aggiornaMie();
    case 'mie-codice': return salvaCodiceSquadra();
    case 'mie-scarica': return scaricaMieSelezionate();
    case 'mie-tutte': return selezionaMie(true);
    case 'mie-nessuna': return selezionaMie(false);
    case 'ricarica-area': return ricaricaArea(S.plot && S.plot.id);
    case 'foto-area': return scaricaFotoArea(S.plot && S.plot.id);
    case 'sync': return sincronizza(false);
    case 'nuovo-plot': return nuovoPlot();
    case 'crea-da-pian': return apriAdsCodice(id);
    case 'codice-piano': S.codiceManuale = false; return ridisegna();
    case 'collega-pian': return modaleCollega();
    case 'conferma-collega': return confermaCollega();
    case 'pos-pian': return posizionePianificati();
    case 'toggle-pian': S.mostraPianificati = !S.mostraPianificati; return render();
    case 'agg-pian': return aggiornaPianificati(false);
    case 'importa-pian': return document.getElementById('file-pian').click();
    case 'apri-plot': return apriPlot(id);
    case 'apri-scheda': return apriScheda(id);
    case 'salva-scheda': {
      if (S.param === 'anagrafica') {
        const cod = String((datiCorrenti().codice || '')).trim();
        if (!cod) return avviso('Inserisci il codice dell\'area di saggio.');
        if (plotPerCodice(cod, S.plot.id)) return avviso(`Il codice ${cod} è già usato da un'altra area di saggio: scegline un altro.`);
      }
      await salvaSchedaCorrente(); await caricaPlots(); return vai('plot');
    }
    case 'completa-scheda': {
      const d = datiCorrenti(), sc = SCHEDE_MAP[S.param];
      if (S.param === 'anagrafica') {
        const cod = String((d.codice || '')).trim();
        if (!cod) return avviso('Scegli il codice dell\'area di saggio.');
        if (plotPerCodice(cod, S.plot.id)) return avviso(`Il codice ${cod} è già usato da un'altra area di saggio: scegline un altro.`);
      }
      const dubbi = controlliScheda(S.param, d);
      if (dubbi.blocco) return avviso(dubbi.blocco);
      if (dubbi.avvisi.length && !confirm(dubbi.avvisi.join('\n') + '\n\nSegnare comunque la scheda ' + sc.cod + ' come completata?')) return;
      d._stato = 'completata'; S.schede[S.param].modificato = adesso();
      await salvaSchedaCorrente(); await caricaPlots(); return vai('plot');
    }
    case 'elimina-plot': return eliminaPlot();
    case 'riepilogo-plot': return mostraRiepilogoPlot();
    case 'esporta-plot': return esporta('json', S.plot.id);
    case 'exp-json': return esporta('json');
    case 'exp-csv': return esporta('csv');
    case 'exp-geojson': return esporta('geojson');
    case 'exp-dett': return esporta('dettaglio');
    case 'salva-config': return salvaConfig();
    case 'nuovo-utente': return nuovoUtente();
    case 'del-utente': return delUtente(id);
    case 'salva-coeff': return salvaCoeff();
    case 'test-sync': return testSync();
    case 'importa-backup': return document.getElementById('file-backup').click();
    case 'reset-app': return resetApp();
    case 'ty-salva-riga': return tySalvaRiga(false);
    case 'ty-del-riga': return tySalvaRiga(true);
    case 'ty-specie': return tyAggiungiSpecie(id);
  }
}

/* ---------- autenticazione ---------- */
async function creaAdmin() {
  const nome = val('i-nome'), u = val('i-user').trim().toLowerCase(), p = val('i-pwd'), p2 = val('i-pwd2');
  if (!nome || !u) return err('Inserisci nome e nome utente.');
  if (p.length < 6) return err('La password deve avere almeno 6 caratteri.');
  if (p !== p2) return err('Le due password non coincidono.');
  const codice = val('i-admin').trim();
  let ruolo = 'rilevatore';
  if (codice) {
    if (await sha256(ADMIN_SALT + codice) !== ADMIN_HASH) return err('Codice amministratore errato (lascia vuoto il campo se sei un rilevatore).');
    ruolo = 'admin';
  }
  const salt = uid('s'); const hash = await sha256(salt + p);
  S.utenti = [{ u, nome, salt, hash, ruolo, adminOk: ruolo === 'admin', creato: adesso() }];
  S.config.ruoliV15 = true; await DB.put('kv', S.config, 'config');
  await DB.put('kv', S.utenti, 'utenti');
  S.utente = S.utenti[0]; sessionStorage.setItem('ads_utente', u);
  vai('home');
}
async function confermaAdmin() {
  const codice = val('adm-code').trim();
  const e = document.getElementById('adm-err');
  if (!codice || await sha256(ADMIN_SALT + codice) !== ADMIN_HASH) { if (e) e.textContent = 'Codice errato.'; return; }
  S.utente.ruolo = 'admin'; S.utente.adminOk = true;
  await DB.put('kv', S.utenti, 'utenti');
  document.querySelectorAll('.modale').forEach(m => m.remove());
  avviso('Utenza ' + S.utente.u + ' promossa ad amministratore.'); render();
}
async function login() {
  const u = val('i-user').trim().toLowerCase(), p = val('i-pwd');
  const ut = S.utenti.find(x => x.u === u);
  if (!ut) return err('Utente non riconosciuto.');
  if (await sha256(ut.salt + p) !== ut.hash) return err('Password errata.');
  S.utente = ut; sessionStorage.setItem('ads_utente', u); vai('home');
}
const val = id => (document.getElementById(id) || {}).value || '';
const err = m => { const e = document.getElementById('err'); if (e) e.textContent = m; };
function avviso(m) {
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = m;
  document.body.appendChild(t); setTimeout(() => t.remove(), 3200);
}

/* ---------- aree di saggio ---------- */
async function nuovoPlot(codice, pian) {
  S.codiceManuale = false;
  const cod = codice || (S.pianificati.length ? '' : 'ADS-' + String(S.plots.length + 1).padStart(3, '0'));
  const data = { codice: cod, data: oggi(), ora_inizio: new Date().toTimeString().slice(0, 5), tipo_scheda: 'RILIEVO',
    ads_raggio: S.coeff.raggioDefault, progetto: S.config.progetto || '' };
  if (pian) Object.assign(data, datiDaPianificato(pian));   // foresta, particella, tipo di rilievo, raggio, governo e specie attesa dal piano
  const p = {
    id: uid('p'), codice: cod, data,
    pianificato: pian ? riferimentoPianificato(pian) : null,
    utente: S.utente.u, creato: adesso(), modificato: adesso(), sync: false, stato: 'in corso', schedeCompilate: 0
  };
  statoPlot(p, {});
  await DB.put('plots', p);
  await caricaPlots();
  S.plot = p; S.schede = {};
  const s = { id: uid('s'), plotId: p.id, schedaId: 'anagrafica', data: { ...p.data }, stato: 'bozza', utente: S.utente.u, modificato: adesso(), sync: false };
  S.schede['anagrafica'] = s; await DB.put('schede', s);
  vai('scheda', 'anagrafica');
}
async function apriPlot(id) {
  S.codiceManuale = false;
  S.plot = S.plots.find(p => p.id === id);
  const arr = await DB.byIndex('schede', 'plotId', id);
  S.schede = {}; arr.forEach(s => S.schede[s.schedaId] = s);
  S.fotoRemote = (await DB.byIndex('foto', 'plotId', id)).filter(f => f.remota && !f.dati && !f.mancante).length;   // v1.7
  vai('plot');
}
function apriScheda(id) {
  S.rigaAperta = null;
  if (S.schede[id]) applicaDefault(id, S.schede[id].data = S.schede[id].data || {});
  vai('scheda', id);
  const t = document.querySelector('[data-tally]');   // cavallettamento: specie e tastierino subito a portata di dito
  if (t) { const c = t.closest('.card') || t; window.scrollTo(0, c.getBoundingClientRect().top + window.scrollY - 62); }
}
async function eliminaPlot() {
  if (!isAdmin() && !eMia(S.plot)) return avviso('Puoi eliminare solo le aree di saggio create da te; per le altre serve l\'amministratore.');
  if (!confirm('Eliminare definitivamente l\'area di saggio ' + S.plot.codice + ' e tutte le sue schede? I dati già sincronizzati restano sul foglio Google.')) return;
  const arr = await DB.byIndex('schede', 'plotId', S.plot.id);
  for (const s of arr) await DB.del('schede', s.id);
  const fs = await DB.byIndex('foto', 'plotId', S.plot.id);
  for (const f of fs) await DB.del('foto', f.id);
  await DB.del('plots', S.plot.id);
  S.plot = null; await caricaPlots(); vai('home');
}

/* ---------- GPS, foto, firma ---------- */
function rilevaGps(k, btn) {
  if (!navigator.geolocation) return avviso('Geolocalizzazione non disponibile su questo dispositivo.');
  btn.textContent = '⏳ rilevo…'; btn.disabled = true;
  navigator.geolocation.getCurrentPosition(pos => {
    setVal(k, { lat: pos.coords.latitude, lon: pos.coords.longitude, alt: pos.coords.altitude, acc: pos.coords.accuracy, ts: Date.now() });
    const d = datiCorrenti();
    if (pos.coords.altitude != null && !d.quota) d.quota = Math.round(pos.coords.altitude);
    ridisegna();
  }, e => { btn.textContent = '📡 Rileva'; btn.disabled = false; avviso('GPS non disponibile: ' + e.message); },
    { enableHighAccuracy: true, timeout: 25000, maximumAge: 0 });
}

async function aggiungiFoto(k, file) {
  if (!file) return;
  const dataUrl = await ridimensiona(file, 1280, 0.72);
  const id = uid('f');
  await DB.put('foto', { id, plotId: S.plot.id, schedaId: S.param, campo: k, dati: dataUrl, ts: adesso(), sync: false });
  const d = datiCorrenti(); setVal(k, [...(d[k] || []), id]); ridisegna();
}
function ridimensiona(file, max, q) {
  return new Promise(res => {
    const img = new Image(), fr = new FileReader();
    fr.onload = () => { img.onload = () => {
      const sc = Math.min(1, max / Math.max(img.width, img.height));
      const cv = document.createElement('canvas');
      cv.width = img.width * sc; cv.height = img.height * sc;
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      res(cv.toDataURL('image/jpeg', q));
    }; img.src = fr.result; };
    fr.readAsDataURL(file);
  });
}

function firmaInit(cv) {
  const c = cv.getContext('2d'); c.lineWidth = 2.5; c.lineCap = 'round'; c.strokeStyle = '#0f172a';
  let giu = false;
  const pos = e => {
    const r = cv.getBoundingClientRect();
    const t = e.touches ? e.touches[0] : e;
    return [(t.clientX - r.left) * cv.width / r.width, (t.clientY - r.top) * cv.height / r.height];
  };
  const start = e => { e.preventDefault(); giu = true; c.beginPath(); c.moveTo(...pos(e)); cv.dataset.tratti = '1'; };
  const move = e => { if (!giu) return; e.preventDefault(); c.lineTo(...pos(e)); c.stroke(); };
  const end = () => giu = false;
  cv.onmousedown = start; cv.onmousemove = move; window.addEventListener('mouseup', end);
  cv.ontouchstart = start; cv.ontouchmove = move; cv.ontouchend = end;
}

/* ============================== 8. RIEPILOGHI =========================== */
function mostraRiepilogoPlot() {
  const righe = schedeVisibili(S.plot).filter(sc => sc.id !== 'anagrafica').map(sc => {
    const dati = S.schede[sc.id];
    if (!dati) return `<tr><td>${sc.cod}</td><td>${esc(sc.nome)}</td><td class="muted">non rilevato</td></tr>`;
    let r; try { r = calcolaScheda(sc, dati); } catch (e) { r = { valore: 'errore', unita: '' }; }
    return `<tr><td>${sc.cod}</td><td>${esc(sc.nome)}</td><td><b>${esc(r.valore)}</b> ${esc(r.unita || '')}</td></tr>`;
  }).join('');
  modale(`Riepilogo dell'area — ${esc(S.plot.codice)}`,
    `<table class="riep"><thead><tr><th>Cod.</th><th>Scheda</th><th>Valore</th></tr></thead><tbody>${righe}</tbody></table>
     <p class="muted small">Valori calcolati sul telefono per controllo immediato. Le elaborazioni ufficiali (curve, volumi, medie per macro-strato) sono nel cruscotto della piattaforma.</p>`);
}

function vistaRiepilogoProgetto() {
  return `<div class="wrap"><button class="link" data-a="home">← Aree di saggio</button>
    <div class="card"><h2>Riepilogo del progetto</h2>
      <p class="muted">Il riepilogo è calcolato su tutte le aree di saggio presenti sul dispositivo. Per l'elaborazione completa esporta i dati.</p>
      <div id="riep-box">Calcolo in corso…</div>
      <div class="azioni">
        <button data-a="exp-csv">Esporta CSV per area</button>
        <button data-a="exp-dett">Esporta CSV dettaglio</button>
        <button data-a="exp-geojson">Esporta GeoJSON</button>
        <button data-a="exp-json">Backup JSON completo</button>
      </div>
    </div></div>`;
}

async function calcolaRiepilogoProgetto() {
  const box = document.getElementById('riep-box'); if (!box) return;
  const tutte = await DB.all('schede');
  const perPlot = {};
  tutte.forEach(s => { (perPlot[s.plotId] = perPlot[s.plotId] || {})[s.schedaId] = s; });
  const acc = {}; let n = 0;
  const plotSalvato = S.plot, schedeSalvate = S.schede;
  for (const p of S.plots) {
    S.plot = p; S.schede = perPlot[p.id] || {};
    n++;
    SCHEDE_INDICATORI.forEach(sc => {
      const d = S.schede[sc.id]; if (!d) return;
      let r; try { r = calcolaScheda(sc, d); } catch (e) { return; }
      acc[sc.id] = acc[sc.id] || { n: 0, somma: 0, valori: [], testo: {} };
      const v = parseFloat(r.valore);
      if (isFinite(v)) { acc[sc.id].n++; acc[sc.id].somma += v; acc[sc.id].valori.push(v); }
      else { acc[sc.id].testo[r.valore] = (acc[sc.id].testo[r.valore] || 0) + 1; acc[sc.id].n++; }
    });
  }
  S.plot = plotSalvato; S.schede = schedeSalvate;
  box.innerHTML = `<table class="riep"><thead><tr><th>Cod.</th><th>Scheda</th><th>ADS</th><th>Media</th><th>Min-Max</th></tr></thead><tbody>` +
    SCHEDE_INDICATORI.map(sc => {
      const a = acc[sc.id];
      if (!a) return `<tr><td>${sc.cod}</td><td>${esc(sc.nome)}</td><td colspan="3" class="muted">nessun dato</td></tr>`;
      if (a.valori.length) {
        const media = a.somma / a.valori.length;
        return `<tr><td>${sc.cod}</td><td>${esc(sc.nome)}</td><td>${a.n}</td><td><b>${R(media, 2)}</b> ${esc(sc.unita || '')}</td><td>${R(Math.min(...a.valori), 2)} – ${R(Math.max(...a.valori), 2)}</td></tr>`;
      }
      const t = Object.entries(a.testo).map(([k, v]) => `${k}: ${v} (${R(v / a.n * 100, 0)}%)`).join('<br>');
      return `<tr><td>${sc.cod}</td><td>${esc(sc.nome)}</td><td>${a.n}</td><td colspan="2">${t}</td></tr>`;
    }).join('') + `</tbody></table><p class="muted small">Aree di saggio considerate: ${n}</p>`;
}

function modale(titolo, html) {
  const d = document.createElement('div'); d.className = 'modale';
  d.innerHTML = `<div class="modale-box"><div class="modale-h"><h3>${titolo}</h3><button class="x">✕</button></div><div class="modale-c">${html}</div></div>`;
  d.onclick = e => { if (e.target === d || e.target.className === 'x') { d.remove(); return; } const b = e.target.closest('[data-a]'); if (b) azione(b.dataset.a, b.dataset.id, b); };
  document.body.appendChild(d);
}

/* ============================== 9. IMPOSTAZIONI ========================= */
function vistaImpostazioni() {
  return `<div class="wrap"><button class="link" data-a="home">← Aree di saggio</button>
  <div class="card"><h2>Sincronizzazione</h2>
    <div class="nota">L'indirizzo del foglio di destinazione è già configurato nell'app: non serve modificarlo.
      Cambialo solo per inviare i dati a un altro foglio; svuotando il campo torna quello predefinito.</div>
    <label>URL dell'applicazione web Google Apps Script
      <input id="c-url" value="${esc(S.config.syncUrl || '')}" placeholder="https://script.google.com/macros/s/…/exec"></label>
    <label>Nome del progetto / campagna<input id="c-prog" value="${esc(S.config.progetto || '')}"></label>
    <label class="campo check"><input id="c-auto" type="checkbox" ${S.config.autoSync ? 'checked' : ''}><span>Sincronizza automaticamente quando torna la connessione</span></label>
    <label class="campo check"><input id="c-foto" type="checkbox" ${S.config.syncFoto ? 'checked' : ''}><span>Includi le fotografie nella sincronizzazione (necessario per le schede e i report; preferire il Wi-Fi)</span></label>
    <div class="azioni"><button class="primario" data-a="salva-config">Salva</button><button data-a="test-sync">Prova la connessione</button><button data-a="sync">Sincronizza ora</button></div>
    <div id="sync-log" class="log"></div>
  </div>
  <div class="card"><h2>Archivio di progetto (amministratore)</h2>
    <p class="muted small">L'archivio mostra in sola lettura le aree di saggio e le schede di <b>tutti i rilevatori</b>, scaricate dal foglio Google del progetto.
      Serve il token di lettura del foglio (lo stesso usato dal progetto QGIS): resta salvato solo su questo dispositivo.</p>
    <label>Token di lettura dell'archivio<input id="c-token" type="password" autocomplete="off" value="${esc(S.config.tokenArchivio || '')}" placeholder="token di lettura (vedi documentazione di progetto)"></label>
    <div class="azioni"><button class="primario" data-a="salva-config">Salva</button><button data-a="archivio">Apri l'archivio</button></div>
  </div>
  <div class="card"><h2>Utenti</h2>
    <p class="muted small">Le utenze sono locali al dispositivo e servono a identificare il rilevatore anche senza connessione. I rilevatori compilano e sincronizzano le schede ed
      eliminano solo le proprie aree di saggio; le impostazioni, i coefficienti, gli utenti e i backup sono dell'amministratore (utenza promossa con il codice del responsabile, tasto 🔑).</p>
    <table class="riep"><tbody>${S.utenti.map(u => `<tr><td><b>${esc(u.nome)}</b><br><span class="muted">${esc(u.u)} · ${esc(u.ruolo)}</span></td>
      <td style="text-align:right">${u.u !== S.utente.u ? `<button class="pericolo" data-a="del-utente" data-id="${esc(u.u)}">Elimina</button>` : '<span class="muted">in uso</span>'}</td></tr>`).join('')}</tbody></table>
    <h3>Nuovo utente</h3>
    <label>Nome e cognome<input id="u-nome"></label>
    <label>Nome utente<input id="u-user" autocapitalize="none"></label>
    <label>Password<input id="u-pwd" type="password"></label>
    <label>Ruolo<select id="u-ruolo"><option value="rilevatore">Rilevatore</option><option value="admin">Amministratore</option></select></label>
    <button data-a="nuovo-utente">Aggiungi utente</button>
  </div>
  <div class="card"><h2>Coefficienti di calcolo</h2>
    <p class="muted small">Valori usati dalle formule delle schede. Modificarli solo con riferimenti documentati.</p>
    ${[['sogliaCavallettamento', 'Soglia di cavallettamento', 'cm'], ['raggioDefault', 'Raggio predefinito dell\'area di saggio', 'm'],
       ['nAltezzeMin', 'Altezze campione richieste per area', ''], ['ampiezzaClasse', 'Ampiezza delle classi del piedilista', 'cm'],
       ['tolleranzaCentro', 'Scostamento ammesso dal punto pianificato', 'm'], ['raggioSubplot', 'Raggio dei sub-plot di rinnovazione', 'm'],
       ['fattoreFormaDefault', 'Fattore di forma per le specie senza valore proprio', ''], ['sogliaNecromassa', 'Diametro minimo della necromassa a terra', 'cm']]
      .map(([k, l, u]) => `<label>${l}${u ? ` <em>(${u})</em>` : ''}<input id="k-${k}" type="number" step="0.01" value="${S.coeff[k]}"></label>`).join('')}
    <button data-a="salva-coeff">Salva coefficienti</button>
  </div>
  <div class="card"><h2>Punti di campionamento pianificati (QGIS / QField)</h2>
    <p class="muted small">L'elenco delle aree di saggio pianificate arriva dal progetto QGIS (file <code>punti_pianificati.geojson</code> pubblicato con l'app) e si aggiorna da solo quando c'è rete.
      In alternativa si può importare a mano il GeoJSON esportato da QGIS. Da QField il campo "Apri la scheda nell'app ADS Rilievi" apre direttamente l'area di saggio con il suo codice.</p>
    <p><b>${S.pianificati.length}</b> punti pianificati${S.pianificatiAgg ? ' · aggiornati il ' + new Date(S.pianificatiAgg).toLocaleString('it-IT') : ''} · <b>${pianificatiDaRilevare().length}</b> ancora da rilevare</p>
    <div class="azioni"><button data-a="agg-pian">Aggiorna dal server</button><button data-a="importa-pian">Importa GeoJSON</button></div>
    <input type="file" id="file-pian" accept=".geojson,.json,application/geo+json,application/json" hidden>
  </div>
  <div class="card"><h2>Dati e backup</h2>
    <div class="azioni">
      <button data-a="exp-json">Esporta backup completo (JSON)</button>
      <button data-a="importa-backup">Importa backup</button>
      <button class="pericolo" data-a="reset-app">Cancella tutti i dati locali</button>
    </div>
    <input type="file" id="file-backup" accept=".json" hidden>
    <p class="muted small">ADS Rilievi versione 1.0.1 (27/12/2026), derivata da NRL Rilievi 1.7: stesse funzioni di sincronizzazione, recupero delle aree da altri telefoni, protezione contro le sovrascritture e archivio di progetto.</p>
  </div></div>`;
}

async function salvaConfig() {
  S.config.syncUrl = val('c-url').trim() || SYNC_URL_PREDEFINITO;
  S.config.progetto = val('c-prog').trim();
  S.config.autoSync = document.getElementById('c-auto').checked;
  S.config.syncFoto = document.getElementById('c-foto').checked;
  if (document.getElementById('c-token')) S.config.tokenArchivio = val('c-token').trim();
  await DB.put('kv', S.config, 'config'); avviso('Impostazioni salvate.');
}
async function nuovoUtente() {
  const nome = val('u-nome'), u = val('u-user').trim().toLowerCase(), p = val('u-pwd');
  if (!nome || !u || p.length < 6) return avviso('Compila i campi: la password deve avere almeno 6 caratteri.');
  if (S.utenti.find(x => x.u === u)) return avviso('Nome utente già presente.');
  const salt = uid('s');
  S.utenti.push({ u, nome, salt, hash: await sha256(salt + p), ruolo: val('u-ruolo'), adminOk: val('u-ruolo') === 'admin', creato: adesso() });
  await DB.put('kv', S.utenti, 'utenti'); avviso('Utente aggiunto.'); render();
}
async function delUtente(u) {
  if (!confirm('Eliminare l\'utente ' + u + '?')) return;
  S.utenti = S.utenti.filter(x => x.u !== u);
  await DB.put('kv', S.utenti, 'utenti'); render();
}
async function salvaCoeff() {
  Object.keys(S.coeff).forEach(k => { const e = document.getElementById('k-' + k); if (e) S.coeff[k] = parseFloat(e.value); });
  window.COEFF = S.coeff; S.coeffPersonalizzati = true; await DB.put('kv', S.coeff, 'coeff'); avviso('Coefficienti salvati.');
}
async function resetApp() {
  if (!confirm('Cancellare TUTTI i dati locali (aree di saggio, schede, foto, utenti)? Operazione irreversibile.')) return;
  if (!confirm('Confermi definitivamente?')) return;
  for (const s of ['plots', 'schede', 'foto', 'kv']) await DB.clear(s);
  sessionStorage.clear(); location.reload();
}


/* ============================== 9b. ARCHIVIO DI PROGETTO (v1.6) ========
   Vista in sola lettura, riservata all'amministratore, con le aree di saggio, le schede
   e le foto di TUTTI i rilevatori: i dati vengono scaricati dal foglio Google tramite
   l'esportazione JSON del servizio Apps Script (?formato=json&foglio=…&token=…), lo stesso
   canale che usa il progetto QGIS. L'ultimo scaricamento resta sul dispositivo (kv 'archivio'). */
const ARCH_FOGLI = ['Aree_di_saggio', 'Schede', 'Foto'];
const ARCH_COLONNE_PESANTI = { Schede: ['dati_json', 'dati_json_2', 'dati_json_3', 'dati_json_4', 'dettagli_calcolo'] };   // non servono alla vista: si scartano per alleggerire la memoria

async function scaricaFoglio(nome, token) {
  const url = S.config.syncUrl + '?formato=json&foglio=' + encodeURIComponent(nome) + '&token=' + encodeURIComponent(token) + '&_=' + Date.now();
  const r = await fetch(url, { method: 'GET', cache: 'no-store' });
  const txt = await r.text();
  let o; try { o = JSON.parse(txt); } catch (e) { throw new Error(txt.indexOf('token') >= 0 ? 'token di lettura non valido' : 'risposta non valida per ' + nome + ': ' + txt.slice(0, 80)); }
  if (!o.ok) throw new Error(o.errore || ('errore del servizio per ' + nome));
  const int = o.intestazioni || [], scarta = new Set(ARCH_COLONNE_PESANTI[nome] || []);
  return (o.righe || []).map(riga => { const ob = {}; int.forEach((k, i) => { if (k && !scarta.has(k)) ob[k] = riga[i]; }); return ob; })
    .filter(ob => Object.values(ob).some(v => v !== '' && v != null));
}

async function aggiornaArchivio() {
  if (!isAdmin()) return avviso('Funzione riservata all\'amministratore.');
  if (!navigator.onLine) return avviso('Nessuna connessione: resta l\'ultimo archivio scaricato.');
  const token = (S.config.tokenArchivio || '').trim();
  if (!token) return avviso('Inserisci il token di lettura in Impostazioni → Archivio di progetto.');
  avviso('Scarico l\'archivio dal foglio Google…');
  try {
    const [aree, schede, foto] = [await scaricaFoglio('Aree_di_saggio', token), await scaricaFoglio('Schede', token), await scaricaFoglio('Foto', token)];
    S.archivio = { scaricato: adesso(), aree, schede, foto };
    await DB.put('kv', S.archivio, 'archivio');
    avviso(`Archivio aggiornato: ${aree.length} aree di saggio, ${schede.length} schede, ${foto.length} foto.`);
    if (S.vista === 'archivio') render();
  } catch (e) { avviso('Archivio non scaricato: ' + e.message); }
}

/* indici di comodo sull'archivio scaricato */
function archIndici() {
  const A = S.archivio || { aree: [], schede: [], foto: [] };
  const schedePerArea = {}, fotoPerCodice = {}, perCodice = {};
  (A.schede || []).forEach(s => { (schedePerArea[s.id_area] = schedePerArea[s.id_area] || []).push(s); });
  (A.foto || []).forEach(f => { const c = String(f.codice || '').toUpperCase(); fotoPerCodice[c] = (fotoPerCodice[c] || 0) + 1; });
  (A.aree || []).forEach(a => { const c = String(a.codice || '').toUpperCase(); (perCodice[c] = perCodice[c] || []).push(a); });
  return { A, schedePerArea, fotoPerCodice, perCodice };
}
const archStrato = a => String(a.strato || (String(a.codice || '').match(/^[A-Z]{2}-[A-Z]{3}/) || [''])[0]);
const archCompletate = ss => ss.filter(s => s.stato === 'completata' || s.stato === 'validata').length;
const archData = v => { const s = String(v || ''); return s.length >= 10 ? s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4) : s; };
const archNum = v => { const n = parseFloat(String(v).replace(',', '.')); return isFinite(n) ? n : null; };

function vistaArchivio() {
  const back = `<button class="link" data-a="home">← Aree di saggio</button>`;
  if (!(S.config.tokenArchivio || '').trim()) return `<div class="wrap">${back}
    <div class="card"><h2>Archivio di progetto</h2>
      <p class="muted">Qui l'amministratore vede, in sola lettura, le aree di saggio e le schede di tutti i rilevatori registrate sul foglio Google del progetto.</p>
      <div class="nota">Per attivarlo inserisci il token di lettura del foglio in <b>Impostazioni → Archivio di progetto</b> (è lo stesso token che usa il progetto QGIS).</div>
      <div class="azioni"><button class="primario" data-a="impostazioni">Vai alle impostazioni</button></div></div></div>`;
  const { A, schedePerArea, fotoPerCodice, perCodice } = archIndici();
  if (!A.aree || !A.aree.length) return `<div class="wrap">${back}
    <div class="card"><h2>Archivio di progetto</h2>
      <p class="muted">Nessun dato ancora scaricato${A.scaricato ? ' (ultimo tentativo ' + new Date(A.scaricato).toLocaleString('it-IT') + ')' : ''}. Con la rete attiva premi <b>Aggiorna dal foglio</b>: vengono letti i fogli Aree_di_saggio, Schede e Foto.</p>
      <div class="azioni"><button class="primario" data-a="arch-agg">Aggiorna dal foglio</button></div></div></div>`;
  const F = S.archFiltro, q = (F.q || '').toLowerCase();
  const aree = A.aree.map(a => {
    const ss = schedePerArea[a.id] || [];
    const nComp = archCompletate(ss), nTot = ss.length;
    const cod = String(a.codice || '').toUpperCase();
    return { ...a, _cod: cod, _strato: archStrato(a), _ss: ss, _nComp: nComp, _nTot: nTot, _foto: fotoPerCodice[cod] || 0,
      _vuota: nTot <= 1 && !ss.some(s => s.scheda !== 'anagrafica'), _doppio: (perCodice[cod] || []).length > 1,
      _ril: String(a.nome_rilevatore || a.rilevatore || '—').trim() || '—', _stato: String(a.stato || '—').trim(), _scost: archNum(a.scostamento_m),
      _locale: S.plots.some(p => p.id === a.id) };
  });
  const rilevatori = [...new Set(aree.map(a => a._ril))].sort((x, y) => x.localeCompare(y));
  const strati = [...new Set(aree.map(a => a._strato).filter(Boolean))].sort();
  const stati = [...new Set(aree.map(a => a._stato))].sort();
  let lista = aree.filter(a => (!F.ril || a._ril === F.ril) && (!F.strato || a._strato === F.strato) && (!F.stato || a._stato === F.stato)
    && (!q || `${a.codice} ${a.foresta || ''} ${a.particella || ''} ${a._ril}`.toLowerCase().includes(q)));
  lista.sort((x, y) => String(x.codice).localeCompare(String(y.codice)));
  const completate = aree.filter(a => a._stato === 'completata').length, vuote = aree.filter(a => a._vuota).length, doppi = [...new Set(aree.filter(a => a._doppio).map(a => a._cod))];
  // pianificate non ancora nel foglio (per strato)
  const codiciArchivio = new Set(aree.filter(a => !a._vuota).map(a => a._cod));
  const mancanti = S.pianificati.filter(f => f.ruolo !== 'riserva' && f.ruolo !== 'opzionale' && !codiciArchivio.has(String(f.ads_id).toUpperCase()));
  const perStrato = {}; mancanti.forEach(f => { (perStrato[f.strato || '?'] = perStrato[f.strato || '?'] || []).push(String(f.ads_id).replace(/^[A-Z]{2}-[A-Z]{3}-/, '')); });
  const riepRil = rilevatori.map(r => { const mie = aree.filter(a => a._ril === r && !a._vuota); const ultima = mie.map(a => String(a.data || '')).sort().pop() || '';
    return `<tr><td>${esc(r)}</td><td>${mie.length}</td><td>${mie.filter(a => a._stato === 'completata').length}</td><td>${esc(archData(ultima))}</td></tr>`; }).join('');
  const righe = lista.map(a => `<tr class="arch-r" data-a="arch-apri" data-id="${esc(a.id)}">
      <td><b>${esc(a.codice || '—')}</b>${a._doppio ? ' <span class="badge err">doppio</span>' : ''}${a._vuota ? ' <span class="badge warn">vuota</span>' : ''}${a._locale ? ' <span class="badge">qui</span>' : ''}<div class="muted small">${esc(a._strato)}${a.foresta ? ' · ' + esc(a.foresta) : ''}</div></td>
      <td>${esc(a._ril)}<div class="muted small">${esc(archData(a.data))}</div></td>
      <td><span class="badge ${a._stato === 'completata' ? 'ok' : (a._stato === 'in corso' ? 'warn' : '')}">${esc(a._stato)}</span><div class="muted small">${a._nComp}/${a._nTot} schede · ${a._foto} foto</div></td>
      <td class="num">${a._scost != null ? Math.round(a._scost) : '—'}</td></tr>`).join('');
  return `<div class="wrap">${back}
    <div class="card"><div class="plot-h"><div><h2>Archivio di progetto</h2>
        <div class="muted small">Dati di tutti i rilevatori dal foglio Google · scaricati il ${new Date(A.scaricato).toLocaleString('it-IT')}</div></div>
      <div class="azioni" style="margin:0"><button class="primario" data-a="arch-agg">Aggiorna dal foglio</button><button data-a="arch-csv">CSV</button></div></div>
      <div class="stats">
        <div class="stat"><b>${aree.length - vuote}</b><span>aree nel foglio</span></div>
        <div class="stat"><b>${completate}</b><span>completate</span></div>
        <div class="stat"><b>${rilevatori.length}</b><span>rilevatori</span></div>
        <div class="stat"><b>${S.pianificati.length ? mancanti.length : '—'}</b><span>pianificate da fare</span></div>
      </div>
      ${doppi.length || vuote ? `<div class="nota">${doppi.length ? `Codici presenti più volte nel foglio: <b>${esc(doppi.join(', '))}</b>. ` : ''}${vuote ? `${vuote} ${vuote === 1 ? 'area vuota (sola anagrafica in bozza)' : 'aree vuote (sola anagrafica in bozza)'}: non contano come rilevate.` : ''}</div>` : ''}
    </div>
    ${S.pianificati.length ? `<div class="card"><h3>Pianificate non ancora nel foglio (${mancanti.length})</h3>
      ${Object.keys(perStrato).sort().map(st => `<div class="small"><b>${esc(st)}</b> (${perStrato[st].length}): ${esc(perStrato[st].sort().join(', '))}</div>`).join('') || '<div class="muted small">Tutte le aree pianificate principali hanno un rilievo nel foglio.</div>'}
      <div class="muted small" style="margin-top:6px">Riserve e punti opzionali non sono conteggiati. Confronto fatto sui codici del piano caricato in questo dispositivo (${S.pianificati.length} punti).</div></div>` : ''}
    <div class="card"><h3>Per rilevatore</h3>
      <table class="riep"><thead><tr><th>Rilevatore</th><th>ADS</th><th>Completate</th><th>Ultimo rilievo</th></tr></thead><tbody>${riepRil}</tbody></table></div>
    <div class="card">
      <div class="arch-filtri">
        <input data-archf="q" class="cerca" placeholder="Cerca codice, foresta, rilevatore…" value="${esc(F.q || '')}">
        <select data-archf="ril"><option value="">Tutti i rilevatori</option>${rilevatori.map(r => `<option ${F.ril === r ? 'selected' : ''}>${esc(r)}</option>`).join('')}</select>
        <select data-archf="strato"><option value="">Tutti gli strati</option>${strati.map(s => `<option ${F.strato === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>
        <select data-archf="stato"><option value="">Tutti gli stati</option>${stati.map(s => `<option ${F.stato === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>
      </div>
      <div class="muted small">${lista.length} aree${(F.q || F.ril || F.strato || F.stato) ? ` (filtrate su ${aree.length}) · <button class="link" data-a="arch-azzera-filtri">azzera filtri</button>` : ''} · tocca una riga per le schede</div>
      <div class="tab-scroll"><table class="riep arch"><thead><tr><th>Codice</th><th>Rilevatore</th><th>Stato e schede</th><th class="num">Scost. m</th></tr></thead><tbody>${righe || '<tr><td colspan="4" class="muted">Nessuna area con questi filtri.</td></tr>'}</tbody></table></div>
    </div>
    <p class="muted small">Sola lettura: le correzioni si fanno sul telefono che ha creato l'area (o sul foglio Google). "qui" = area presente anche su questo dispositivo; "Scost. m" = distanza in metri del centro rilevato dal punto pianificato (sui telefoni stretti è visibile aprendo l'area).</p>
  </div>`;
}

function modaleArchivioArea(id) {
  const { A, schedePerArea, fotoPerCodice } = archIndici();
  const a = (A.aree || []).find(x => x.id === id); if (!a) return;
  const ss = (schedePerArea[id] || []).slice().sort((x, y) => String(x.scheda).localeCompare(String(y.scheda)));
  const lat = archNum(a.lat), lon = archNum(a.lon);
  const righe = ss.map(s => { const def = SCHEDE_MAP[s.scheda]; const nome = def ? def.nome : (s.nome_scheda || s.scheda);
    const val = s.valore_indicatore !== '' && s.valore_indicatore != null ? `<b>${esc(s.valore_indicatore)}</b> ${esc(s.unita || '')}` : '<span class="muted">—</span>';
    return `<tr><td>${def ? esc(def.cod) : esc(s.scheda)}</td><td>${esc(nome)}<div class="muted small">${esc(s.rilevatore || '')}${s.modificato ? ' · ' + esc(archData(s.modificato)) : ''}</div></td><td><span class="badge ${s.stato === 'completata' || s.stato === 'validata' ? 'ok' : 'warn'}">${esc(s.stato || '')}</span></td><td>${val}</td></tr>`; }).join('');
  modale(`${esc(a.codice || 'senza codice')} — ${esc(a.nome_rilevatore || a.rilevatore || '')}`,
    `<div class="small">${esc(a.foresta || '')}${a.particella ? ' · ' + esc(a.particella) : ''} · ${esc(archData(a.data))} · stato <b>${esc(a.stato || '—')}</b>
      ${a.strato ? `<br>strato ${esc(a.strato)}${a.ruolo ? ' · ' + esc(a.ruolo) : ''}${a.ads_pianificata && a.ads_pianificata !== a.codice ? ' · pianificata come ' + esc(a.ads_pianificata) : ''}` : ''}
      ${lat != null && lon != null ? `<br>📍 ${lat.toFixed(5)}, ${lon.toFixed(5)}${a.precisione_m ? ' (±' + Math.round(archNum(a.precisione_m)) + ' m)' : ''}${archNum(a.scostamento_m) != null ? ' · ' + Math.round(archNum(a.scostamento_m)) + ' m dal punto pianificato' : ''} <a class="btn-link" href="geo:${lat},${lon}?q=${lat},${lon}(${encodeURIComponent(a.codice || '')})">🧭</a>` : '<br><span class="muted">senza posizione GPS nel foglio</span>'}
      <br><span class="muted">creata ${esc(archData(a.creato))} · modificata ${esc(archData(a.modificato))} · sincronizzata ${esc(archData(a.sincronizzato))} · foto nel foglio: ${fotoPerCodice[String(a.codice || '').toUpperCase()] || 0}</span></div>
     <div class="azioni"><button class="primario" data-a="arch-scarica" data-id="${esc(a.id)}">⬇ Scarica su questo telefono per correggerla</button></div>
     <table class="riep" style="margin-top:8px"><thead><tr><th>Cod.</th><th>Scheda</th><th>Stato</th><th>Valore</th></tr></thead><tbody>${righe || '<tr><td colspan="4" class="muted">Nessuna scheda nel foglio per questa area.</td></tr>'}</tbody></table>
     <p class="muted small">Dati del foglio Google al ${new Date(A.scaricato).toLocaleString('it-IT')}. Scaricandola su questo telefono puoi correggerla: resta intestata a ${esc(a.nome_rilevatore || a.rilevatore || 'chi l\'ha rilevata')} e tu risulti come revisore. Se nel frattempo il rilevatore la modifica dal suo telefono, il foglio tiene la versione arrivata per prima e chiede all'altro di ricaricarla.</p>`);
}

function esportaArchivioCsv() {
  const { A, schedePerArea, fotoPerCodice } = archIndici();
  if (!A.aree || !A.aree.length) return avviso('Nessun archivio da esportare.');
  const col = ['codice', 'strato', 'ruolo', 'ads_pianificata', 'nome_rilevatore', 'rilevatore', 'data', 'stato', 'schede_completate', 'schede_totali', 'foto', 'foresta', 'particella', 'lat', 'lon', 'precisione_m', 'scostamento_m', 'creato', 'modificato', 'sincronizzato', 'id'];
  const righe = A.aree.map(a => { const ss = schedePerArea[a.id] || []; const r = { ...a, strato: archStrato(a), schede_completate: archCompletate(ss), schede_totali: ss.length, foto: fotoPerCodice[String(a.codice || '').toUpperCase()] || 0 };
    return col.map(k => csvCell(r[k])).join(';'); });
  scarica(`archivio_progetto_${oggi()}.csv`, '﻿' + [col.map(csvCell).join(';'), ...righe].join('\n'), 'text/csv');
}

/* ============================== 9c. LE MIE AREE SUL FOGLIO (v1.7) =======
   Ogni rilevatore scarica dal foglio Google le aree di saggio registrate col proprio nome utente, anche se fatte con altri
   telefoni, per completarle o correggerle e risincronizzarle; l'amministratore può scaricare dall'archivio anche quelle degli
   altri (supervisione: le schede restano intestate al rilevatore, l'amministratore risulta come revisore). Il servizio
   Apps Script (v4.2) chiede il codice squadra (o il token di lettura dell'amministratore). Le foto restano sul foglio come
   segnaposto e si scaricano quando servono; la firma fatta su un altro telefono resta registrata sul foglio. */

/* aree già sincronizzate prima della 1.7: la versione sul foglio è quella inviata per ultima (stessa data di modifica) */
async function migraBaseV17() {
  for (const p of S.plots) if (p.sync && !p.base && p.modificato) { p.base = p.modificato; await DB.put('plots', p); }
  for (const s of await DB.all('schede')) if (s.sync && !s.base && s.modificato) { s.base = s.modificato; await DB.put('schede', s); }
  S.config.baseV17 = true; await DB.put('kv', S.config, 'config');
}
const normNome = s => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
/* area del rilevatore collegato: stesso nome utente, oppure (aree scaricate dal foglio) stesso nome e cognome */
const eMia = p => !p.utente || p.utente === S.utente.u || (!!p.nomeRilevatore && normNome(p.nomeRilevatore) === normNome(S.utente.nome));
const campiFoto = sc => sc ? sc.sezioni.flatMap(z => z.f).filter(f => f.t === 'photo').map(f => f.k) : [];
const sigleSchede = () => Object.fromEntries(SCHEDE.map(sc => [String(sc.cod).replace(/^NRL-/, ''), sc.id]));

function accessoServizio() {
  if (isAdmin() && (S.config.tokenArchivio || '').trim()) return { token: S.config.tokenArchivio.trim() };
  return S.codiceSquadra ? { chiave: S.codiceSquadra } : {};
}
async function chiamaServizio(param) {
  if (!navigator.onLine) throw new Error('nessuna connessione');
  const q = new URLSearchParams({ ...param, _: Date.now() });
  const r = await fetch(S.config.syncUrl + '?' + q.toString(), { method: 'GET', cache: 'no-store' });
  const txt = await r.text();
  let o; try { o = JSON.parse(txt); } catch (e) { throw new Error('risposta non valida dal servizio Google'); }
  if (o.servizio && o.versione && !o.aree && !o.base64)
    throw new Error(`il servizio Google del foglio è alla versione ${o.versione}: per questa funzione serve la 4.2 (avvisa il responsabile)`);
  if (!o.ok) { const e = new Error(o.messaggio || o.errore || 'errore del servizio'); e.codice = o.errore; throw e; }
  return o;
}

function apriMie() {
  vai('mie');
  const acc = accessoServizio();
  if (!S.mie && (acc.token || acc.chiave) && navigator.onLine) aggiornaMie();
}
async function aggiornaMie() {
  if (!navigator.onLine) return avviso('Nessuna connessione: per vedere le tue aree sul foglio serve la rete.');
  const acc = accessoServizio();
  if (!acc.token && !acc.chiave) { S.mieErr = 'codice'; return render(); }
  S.mieCarica = true; if (S.vista === 'mie') render();
  try {
    const o = await chiamaServizio({ azione: 'mie', utente: S.utente.u, nome: S.utente.nome, ...acc });
    S.mie = { scaricato: adesso(), aree: o.aree || [], schede: o.schede || [], foto: o.foto || [], congelate: (o.congelate || []).map(String) };
    S.mieErr = ''; S.mieSel = {};
    S.mie.aree.forEach(a => { S.mieSel[a.id] = statoLocaleArea(a).sel; });
  } catch (e) {
    if (e.codice === 'codice_squadra') { S.mieErr = 'codice'; avviso('Codice squadra errato o mancante.'); }
    else { S.mieErr = e.message; avviso('Elenco non scaricato: ' + e.message); }
  } finally { S.mieCarica = false; if (S.vista === 'mie') render(); }
}
async function salvaCodiceSquadra() {
  const c = val('mie-cod').trim().toLowerCase();
  if (!c) return avviso('Inserisci il codice squadra.');
  S.codiceSquadra = c; await DB.put('kv', c, 'codiceSquadra');
  S.mieErr = '';
  return aggiornaMie();
}

/* confronto tra l'area sul foglio e la copia di questo telefono */
function statoLocaleArea(a) {
  const loc = S.plots.find(p => String(p.id) === String(a.id));
  if (!loc) {
    const altra = S.plots.find(p => (p.codice || '').toUpperCase() === String(a.codice || '').toUpperCase());
    if (altra) return { k: 'occupato', sel: false, cls: 'err', txt: `Su questo telefono c'è un'altra area ${a.codice} (non sincronizzata con questa): eliminala o cambiale codice, poi scarica.` };
    return { k: 'nuova', sel: true, cls: 'ok', txt: 'Non è su questo telefono: verrà scaricata.' };
  }
  if (!loc.sync) return { k: 'locali', sel: false, cls: 'warn', txt: 'Su questo telefono ha modifiche non ancora inviate: sincronizza prima (se la selezioni le modifiche andranno perse).' };
  if (loc.superata) return { k: 'superata', sel: true, cls: 'warn', txt: 'La copia di questo telefono è superata dal foglio: verrà aggiornata.' };
  const tS = Date.parse(a.modificato) || 0, tL = Date.parse(loc.modificato) || 0;
  if ((loc.codice || '') !== (a.codice || '') || Math.abs(tS - tL) > 1000)
    return { k: 'aggiorna', sel: tS >= tL, cls: 'warn', txt: tS >= tL ? 'Sul foglio c\'è una versione più recente: verrà aggiornata.' : 'La copia di questo telefono è diversa da quella del foglio.' };
  return { k: 'uguale', sel: false, cls: '', txt: 'Già aggiornata su questo telefono.' };
}

function vistaMie() {
  const back = `<button class="link" data-a="home">← Aree di saggio</button>`;
  const acc = accessoServizio();
  const chiedeCodice = (!acc.token && !acc.chiave) || S.mieErr === 'codice';
  const intro = `<div class="card"><h2>Le mie aree sul foglio Google</h2>
    <p class="muted small">Qui trovi le aree di saggio registrate sul foglio con il tuo nome utente <b>${esc(S.utente.u)}</b> (${esc(S.utente.nome)}), anche se le hai fatte con un altro telefono.
      Scaricale qui per completarle o correggerle, poi sincronizza come sempre.</p>
    ${chiedeCodice ? `<div class="nota">Per il primo accesso serve il <b>codice squadra</b>: te lo dà il responsabile del progetto. Basta inserirlo una volta su questo telefono.</div>
      <label>Codice squadra<input id="mie-cod" autocomplete="off" autocapitalize="none" spellcheck="false" value="${esc(S.codiceSquadra || '')}" placeholder="codice comunicato dal responsabile"></label>
      <div class="azioni"><button class="primario" data-a="mie-codice">Conferma</button></div>`
    : `<div class="azioni"><button class="primario" data-a="mie-agg" ${S.mieCarica ? 'disabled' : ''}>${S.mieCarica ? 'Scarico l\'elenco dal foglio…' : (S.mie ? 'Aggiorna l\'elenco' : 'Scarica l\'elenco dal foglio')}</button></div>
       ${S.mie ? `<div class="muted small">Elenco del ${new Date(S.mie.scaricato).toLocaleString('it-IT')}</div>` : ''}
       ${S.mieErr && S.mieErr !== 'codice' ? `<p class="err">${esc(S.mieErr)}</p>` : ''}`}
  </div>`;
  if (chiedeCodice || !S.mie) return `<div class="wrap">${back}${intro}</div>`;
  const aree = S.mie.aree.slice().sort((x, y) => String(x.codice).localeCompare(String(y.codice)));
  if (!aree.length) return `<div class="wrap">${back}${intro}<div class="card"><p class="muted">Sul foglio non ci sono aree di saggio registrate con il nome utente <b>${esc(S.utente.u)}</b> o con il nome ${esc(S.utente.nome)}.
    Se sugli altri telefoni hai usato un nome utente diverso, crea qui un'utenza con quello stesso nome utente.</p></div></div>`;
  const perArea = {}, fotoPer = {};
  S.mie.schede.forEach(s => { (perArea[s.id_area] = perArea[s.id_area] || []).push(s); });
  S.mie.foto.forEach(f => { fotoPer[f.id_area] = (fotoPer[f.id_area] || 0) + 1; });
  const righe = aree.map(a => {
    const st = statoLocaleArea(a), ss = perArea[a.id] || [];
    const nComp = ss.filter(s => s.stato === 'completata' || s.stato === 'validata').length;
    return `<label class="mie-r ${st.cls}">
      <input type="checkbox" data-miesel="${esc(a.id)}" ${S.mieSel[a.id] ? 'checked' : ''} ${st.k === 'occupato' ? 'disabled' : ''}>
      <div class="mie-t"><b>${esc(a.codice || 'senza codice')}</b> <span class="badge ${a.stato === 'completata' ? 'ok' : 'warn'}">${esc(a.stato || '')}</span>
        ${S.mie.congelate.includes(String(a.id)) ? '<span class="badge err">bloccata</span>' : ''}
        <div class="muted small">${esc(archData(a.data))}${a.foresta ? ' · ' + esc(a.foresta) : ''} · ${nComp}/${ss.length} schede completate · ${fotoPer[a.id] || 0} foto</div>
        <div class="small mie-st">${esc(st.txt)}</div></div>
    </label>`;
  }).join('');
  return `<div class="wrap">${back}${intro}
    <div class="card"><h3>Aree sul foglio (${aree.length})</h3>
      <div class="mie-sel muted small">Seleziona: <button class="link" data-a="mie-tutte">tutte</button> · <button class="link" data-a="mie-nessuna">nessuna</button></div>
      ${righe}
      <label class="campo check" style="margin-top:10px"><input type="checkbox" id="mie-foto" ${S.mieFoto ? 'checked' : ''}><span>Scarica anche le foto (<b id="mie-mb">${mbSelezionate().toFixed(1)}</b> MB, meglio in Wi-Fi). Se non le scarichi restano sul foglio e le puoi scaricare dall'area quando servono.</span></label>
      <div class="azioni"><button class="primario" data-a="mie-scarica" id="mie-btn">${testoBottoneMie()}</button></div>
      <p class="muted small">Le aree scaricate sostituiscono la copia di questo telefono. Quelle con modifiche non ancora inviate non sono selezionate: sincronizza prima, oppure selezionale per sostituirle con la versione del foglio.</p>
    </div></div>`;
}
const mbSelezionate = () => S.mie ? S.mie.foto.filter(f => S.mieSel[f.id_area]).reduce((t, f) => t + (+f.byte || 0), 0) / 1048576 : 0;
const testoBottoneMie = () => { const n = S.mie ? S.mie.aree.filter(a => S.mieSel[a.id]).length : 0; return `Scarica ${n === 1 ? 'l\'area selezionata' : `le aree selezionate (${n})`}`; };
function aggiornaContaMie() {
  const b = document.getElementById('mie-btn'); if (b) b.textContent = testoBottoneMie();
  const m = document.getElementById('mie-mb'); if (m) m.textContent = mbSelezionate().toFixed(1);
}
function selezionaMie(tutte) {
  if (!S.mie) return;
  S.mie.aree.forEach(a => { S.mieSel[a.id] = tutte && statoLocaleArea(a).k !== 'occupato'; });
  render();
}
async function scaricaMieSelezionate() {
  if (!S.mie) return;
  const scelte = S.mie.aree.filter(a => S.mieSel[a.id] && statoLocaleArea(a).k !== 'occupato');
  if (!scelte.length) return avviso('Seleziona almeno un\'area.');
  const conModifiche = scelte.filter(a => statoLocaleArea(a).k === 'locali').map(a => a.codice);
  if (conModifiche.length && !confirm(`Su questo telefono ${conModifiche.join(', ')} ${conModifiche.length === 1 ? 'ha' : 'hanno'} modifiche non ancora inviate al foglio: verranno sostituite dalla versione del foglio e andranno perse. Continuare?`)) return;
  for (const a of scelte) await installaArea(a, S.mie.schede.filter(s => s.id_area === a.id), S.mie.foto.filter(f => f.id_area === a.id), S.mie.congelate, {});
  await caricaPlots();
  scelte.forEach(a => { S.mieSel[a.id] = false; });
  avviso(`${scelte.length} ${scelte.length === 1 ? 'area scaricata' : 'aree scaricate'} dal foglio.`);
  if (S.mieFoto) for (const a of scelte) await scaricaFotoArea(a.id, true);
  vai('home');
}

/* anagrafica ricostruita dalle colonne del foglio (solo per aree senza la scheda anagrafica) */
function datiDaRigaArea(a) {
  const num = v => (v === '' || v === null || v === undefined || !isFinite(+v)) ? '' : +v;
  const haGps = a.lat !== '' && a.lon !== '' && isFinite(+a.lat) && isFinite(+a.lon);
  return { codice: a.codice || '', progetto: a.progetto || '', data: String(a.data || '').slice(0, 10), foresta: a.foresta || '', particella: a.particella || '',
    tipo_scheda: a.tipo_scheda || 'RILIEVO', ora_inizio: a.ora_inizio || '', ora_fine: a.ora_fine || '', squadra: a.squadra || '', operatori: a.operatori || '',
    metodo_gnss: a.metodo_gnss || '', e_utm: num(a.e_utm), n_utm: num(a.n_utm), quota_gnss: num(a.quota_gnss), prec_gnss: num(a.prec_gnss),
    ads_raggio: num(a.raggio_m), pendenza: num(a.pendenza_pct), corr_pend: a.corr_pend === 'S', esposizione: a.esposizione || '', copertura: num(a.copertura_pct),
    struttura: a.struttura || '', governo: a.governo || '', specie_prev: a.specie_prev || '',
    gps: haGps ? { lat: +a.lat, lon: +a.lon, alt: num(a.quota_gps) === '' ? null : +a.quota_gps, acc: +a.precisione_m || 0, ts: Date.parse(a.creato) || Date.now() } : undefined,
    _stato: 'bozza' };
}

/* scrive sul telefono un'area del foglio (con schede e segnaposto delle foto), sostituendo la copia locale */
async function installaArea(a, righeSchede, righeFoto, congelate, opt) {
  const id = String(a.id), sigle = sigleSchede();
  const fotoLoc = Object.fromEntries((await DB.byIndex('foto', 'plotId', id)).map(f => [f.id, f]));
  const perChiave = {}, fotoRighe = {};
  righeFoto.forEach(f => {
    fotoRighe[String(f.id_foto)] = f;
    const sid = sigle[f.scheda]; if (!sid) return;
    const k = sid + '|' + (f.campo || 'foto');
    (perChiave[k] = perChiave[k] || []).push(f);
  });
  Object.values(perChiave).forEach(l => l.sort((x, y) => (+x.n || 0) - (+y.n || 0)));
  const usate = new Set();
  const schede = righeSchede.map(r => {
    let d = {}; try { d = JSON.parse(r.dati_json || '{}') || {}; } catch (e) { d = {}; }
    campiFoto(SCHEDE_MAP[r.scheda]).forEach(k => {
      const lista = (perChiave[r.scheda + '|' + k] || []).map(f => String(f.id_foto));
      const v = d[k];
      d[k] = Array.isArray(v) ? v.map(String) : ((v === 'presente' || (v === undefined && lista.length)) ? lista : []);
      d[k].forEach(x => usate.add(x));
    });
    return { id: String(r.id), plotId: id, schedaId: r.scheda, data: d, stato: r.stato || d._stato || 'bozza', utente: r.rilevatore || a.rilevatore || '',
      modificato: r.modificato || a.modificato || adesso(), base: r.modificato || '', revisore: r.revisore || '', tentati: [], superata: false, sync: true };
  });
  let an = schede.find(s => s.schedaId === 'anagrafica');
  if (!an) {
    an = { id: uid('s'), plotId: id, schedaId: 'anagrafica', data: datiDaRigaArea(a), stato: 'bozza', utente: a.rilevatore || '', modificato: a.modificato || adesso(), base: '', tentati: [], sync: true };
    schede.push(an);
  }
  an.data.codice = a.codice || an.data.codice || '';
  const q = pianificatoPerCodice(a.ads_pianificata) || pianificatoPerCodice(a.codice);
  const pian = q ? riferimentoPianificato(q) : (a.ads_pianificata && a.lat_pian !== '' && isFinite(+a.lat_pian) ? { ads_id: a.ads_pianificata, lat_pian: +a.lat_pian, lon_pian: +a.lon_pian,
    x_pian: a.x_pian, y_pian: a.y_pian, strato: a.strato || '', cl_provv: a.cl_provv || '', tipologia_forestale: a.tipologia_forestale || '', ruolo: a.ruolo || '',
    foresta: a.foresta || '', particella: a.particella || '', riferim: a.riferimento || 'N', carote: +a.carote_previste || 0, tipo_scheda: a.tipo_scheda || 'RILIEVO', ads_base: a.ads_base || a.ads_pianificata } : null);
  const p = { id, codice: an.data.codice, data: JSON.parse(JSON.stringify(an.data)), pianificato: pian,
    utente: a.rilevatore || S.utente.u, nomeRilevatore: String(a.nome_rilevatore || '').trim(), revisore: a.revisore || '',
    creato: a.creato || adesso(), modificato: a.modificato || adesso(), base: a.modificato || '', sincronizzato: a.sincronizzato || '', tentati: [], sync: true,
    stato: 'in corso', schedeCompilate: 0,
    dalFoglio: adesso(), superata: false, superataSchede: [], congelata: (congelate || []).includes(id),
    supervisione: !!(opt.supervisione && a.rilevatore && a.rilevatore !== S.utente.u) };
  statoPlot(p, Object.fromEntries(schede.map(x => [x.schedaId, x])));
  for (const s of await DB.byIndex('schede', 'plotId', id)) if (!schede.some(x => x.id === s.id)) await DB.del('schede', s.id);
  for (const s of schede) await DB.put('schede', s);
  for (const f of Object.values(fotoLoc)) if (!usate.has(f.id)) await DB.del('foto', f.id);
  for (const s of schede) for (const k of campiFoto(SCHEDE_MAP[s.schedaId])) for (const fid of s.data[k] || []) {
    const r = fotoRighe[fid], loc = fotoLoc[fid];
    if (loc && loc.dati) { Object.assign(loc, { sync: true, n: r ? (+r.n || loc.n) : loc.n, schedaId: s.schedaId, campo: k }); await DB.put('foto', loc); }
    else await DB.put('foto', { id: fid, plotId: id, schedaId: s.schedaId, campo: k, dati: null, remota: true, mancante: !r, n: r ? (+r.n || null) : null,
      file: r ? r.file : '', byte: r ? (+r.byte || 0) : 0, ts: adesso(), sync: true });
  }
  await DB.put('plots', p);
  return p;
}

async function ricaricaArea(id) {
  const p = S.plots.find(x => x.id === id) || S.plot; if (!p) return;
  if (!navigator.onLine) return avviso('Serve la connessione per ricaricare l\'area dal foglio.');
  const acc = accessoServizio();
  if (!acc.token && !acc.chiave) { avviso('Serve il codice squadra: inseriscilo in "Le mie aree sul foglio".'); S.mieErr = 'codice'; return vai('mie'); }
  if (!p.sync && !confirm(`Su questo telefono ci sono modifiche di ${p.codice || 'quest\'area'} non ancora inviate al foglio: ricaricando l'area andranno perse. Continuare?`)) return;
  try {
    avviso('Ricarico ' + (p.codice || 'l\'area') + ' dal foglio…');
    const o = await chiamaServizio({ azione: 'mie', utente: S.utente.u, nome: S.utente.nome, ids: id, ...acc });
    const a = (o.aree || []).find(x => String(x.id) === String(id));
    if (!a) return avviso('Area non trovata sul foglio tra le tue: forse non è mai stata sincronizzata, oppure è di un altro rilevatore.');
    const doppia = S.plots.find(x => x.id !== a.id && (x.codice || '').toUpperCase() === String(a.codice || '').toUpperCase());
    if (doppia) return avviso(`Su questo telefono c'è un'altra area ${a.codice}: eliminala prima di ricaricare questa.`);
    await installaArea(a, o.schede.filter(s => s.id_area === a.id), o.foto.filter(f => f.id_area === a.id), (o.congelate || []).map(String), { supervisione: p.supervisione });
    await caricaPlots();
    avviso(`${a.codice}: ricaricata dal foglio.`);
    return apriPlot(a.id);
  } catch (e) {
    if (e.codice === 'codice_squadra') { S.mieErr = 'codice'; avviso('Codice squadra errato o mancante.'); return vai('mie'); }
    avviso('Area non ricaricata: ' + e.message);
  }
}

async function scaricaFotoArea(id, silenzioso) {
  if (!id) return 0;
  if (!navigator.onLine) { avviso('Serve la connessione per scaricare le foto.'); return 0; }
  const remote = (await DB.byIndex('foto', 'plotId', id)).filter(f => f.remota && !f.dati && !f.mancante);
  const p = S.plots.find(x => x.id === id) || {};
  if (!remote.length) { if (!silenzioso) avviso('Nessuna foto da scaricare.'); return 0; }
  const acc = accessoServizio();
  let ok = 0, ko = 0;
  for (const f of remote) {
    try {
      const o = await chiamaServizio({ azione: 'foto', id: f.id, utente: S.utente.u, nome: S.utente.nome, ...acc });
      f.dati = 'data:' + (o.tipo || 'image/jpeg') + ';base64,' + o.base64; f.remota = false;
      await DB.put('foto', f); ok++;
      if (ok % 4 === 0) avviso(`Foto di ${p.codice || 'quest\'area'}: ${ok} di ${remote.length}…`);
    } catch (e) { ko++; if (e.codice === 'codice_squadra' || !navigator.onLine) break; }
  }
  avviso(`Foto di ${p.codice || 'quest\'area'}: ${ok} scaricate${ko ? `, ${ko} non riuscite (riprova più tardi)` : ''}.`);
  if (S.plot && S.plot.id === id) { S.fotoRemote = Math.max(0, remote.length - ok); if (S.vista === 'plot' || S.vista === 'scheda') render(); }
  return ok;
}

/* amministratore: scarica sul telefono un'area di qualunque rilevatore, dall'archivio, per correggerla */
async function scaricaDaArchivio(id) {
  if (!isAdmin()) return;
  const tok = (S.config.tokenArchivio || '').trim();
  if (!tok) return avviso('Serve il token di lettura (Impostazioni → Archivio di progetto).');
  const loc = S.plots.find(p => p.id === id);
  if (loc && !loc.sync && !confirm(`Su questo telefono ci sono modifiche di ${loc.codice} non ancora inviate: andranno perse. Continuare?`)) return;
  try {
    avviso('Scarico l\'area dal foglio…');
    const o = await chiamaServizio({ azione: 'mie', token: tok, ids: id, utente: S.utente.u });
    const a = (o.aree || [])[0];
    if (!a) return avviso('Area non trovata sul foglio.');
    const doppia = S.plots.find(p => p.id !== a.id && (p.codice || '').toUpperCase() === String(a.codice || '').toUpperCase());
    if (doppia) return avviso(`Su questo telefono c'è già un'altra area ${a.codice}: eliminala prima.`);
    await installaArea(a, o.schede || [], o.foto || [], (o.congelate || []).map(String), { supervisione: true });
    document.querySelectorAll('.modale').forEach(m => m.remove());
    await caricaPlots();
    avviso(`${a.codice} scaricata su questo telefono.`);
    return apriPlot(a.id);
  } catch (e) { avviso('Area non scaricata: ' + e.message); }
}

/* ============================== 10. SINCRONIZZAZIONE ==================== */
async function testSync() {
  const url = val('c-url').trim() || S.config.syncUrl;
  if (!url) return avviso('Inserisci prima l\'URL dell\'applicazione web.');
  log('Prova di connessione…');
  try {
    const r = await fetch(url + '?ping=1', { method: 'GET' });
    const t = await r.text();
    log('Risposta: ' + t.slice(0, 200));
  } catch (e) { log('Errore: ' + e.message); }
}
function log(m) {
  const el = document.getElementById('sync-log');
  if (el) el.innerHTML += `<div>${new Date().toLocaleTimeString('it-IT')} — ${esc(m)}</div>`;
  else avviso(m);
}

/* v1.7 — sincronizzazione con protezione contro le sovrascritture. Ogni area e scheda invia la "base" (versione del foglio da
   cui parte la copia di questo telefono) e i "tentati" (versioni già inviate senza conferma, se la risposta si è persa): il
   servizio Google (v4.2) non scrive ciò che è stato superato da una versione arrivata da un altro telefono e lo segnala. */
let sincronizzando = false;
async function sincronizza(silenzioso) {
  if (sincronizzando) { if (!silenzioso) avviso('Sincronizzazione già in corso…'); return; }
  if (!S.config.syncUrl) { if (!silenzioso) avviso('Configura prima l\'URL di sincronizzazione in Impostazioni.'); return; }
  if (!navigator.onLine) { if (!silenzioso) avviso('Nessuna connessione: i dati restano in coda sul dispositivo.'); return; }
  const plots = S.plots.filter(p => !p.sync);
  const tutte = await DB.all('schede');
  const schede = tutte.filter(s => !s.sync);
  if (!plots.length && !schede.length) { if (!silenzioso) avviso('Tutto già sincronizzato.'); return; }
  sincronizzando = true;
  try { await inviaAlFoglio(plots, tutte, schede, silenzioso); } finally { sincronizzando = false; }
}

/* numero di ogni foto nuova: la posizione nella scheda, senza riusare il numero di un'altra foto della stessa scheda già sul foglio */
function numeriFoto(foto, tf, tutte) {
  const usati = {}, out = {};
  const chiave = f => f.plotId + '|' + f.schedaId + '|' + f.campo;
  tf.forEach(r => { if (r.sync && r.n) (usati[chiave(r)] = usati[chiave(r)] || new Set()).add(+r.n); });
  foto.forEach(f => {
    const sc = tutte.find(s => s.plotId === f.plotId && s.schedaId === f.schedaId);
    const arr = sc && sc.data && Array.isArray(sc.data[f.campo]) ? sc.data[f.campo] : [];
    const u = usati[chiave(f)] = usati[chiave(f)] || new Set();
    let n = Math.max(1, arr.indexOf(f.id) + 1);
    if (u.has(n)) n = Math.max(n, ...u) + 1;
    u.add(n); out[f.id] = n;
  });
  return out;
}

async function inviaAlFoglio(plots, tutte, schede, silenzioso) {
  log(`Invio di ${plots.length} aree di saggio e ${schede.length} schede…`);
  let foto = [], tf = [];
  if (S.config.syncFoto) { tf = await DB.all('foto'); foto = tf.filter(f => !f.sync && f.dati); }
  // versioni in partenza registrate prima dell'invio: se la risposta si perde, il foglio riconoscerà l'invio come di questo telefono
  const segna = el => { el.tentati = [...new Set([...(el.tentati || []), el.modificato].filter(Boolean))].slice(-10); };
  for (const p of plots) { segna(p); await DB.put('plots', p); if (S.plot && S.plot.id === p.id && S.plot !== p) S.plot.tentati = p.tentati; }
  for (const s of schede) {
    segna(s); await DB.put('schede', s);
    const mem = S.schede && S.schede[s.schedaId];
    if (mem && mem.id === s.id) mem.tentati = s.tentati;   // la scheda aperta non deve perdere i tentati al prossimo salvataggio
  }
  const codici = {};
  S.plots.forEach(p => { codici[p.id] = p.codice; });
  const numeri = numeriFoto(foto, tf, tutte);
  const inviatiP = plots.map(p => ({ ...p, base: p.base || '', nomeRilevatore: p.nomeRilevatore || '', revisore: p.revisore || '' }));
  const inviatiS = schede.map(s => ({ ...s, base: s.base || '', revisore: s.revisore || '', indicatore: calcolaPerSync(s, tutte) }));
  const payload = {
    versione: 3, codici, dispositivo: navigator.userAgent.slice(0, 80),
    utente: S.utente.u, nomeUtente: S.utente.nome, progetto: S.config.progetto,
    inviato: adesso(),
    plots: inviatiP,
    schede: inviatiS,
    foto: foto.map(f => {
      const pl = S.plots.find(p => p.id === f.plotId) || {};
      const def = SCHEDE_MAP[f.schedaId];
      return { id: f.id, plotId: f.plotId, codice: pl.codice || '', schedaId: f.schedaId, sigla: def ? def.cod : f.schedaId, campo: f.campo,
        n: numeri[f.id], dati: f.dati };
    })
  };
  try {
    const r = await fetch(S.config.syncUrl, {
      method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    });
    const txt = await r.text();
    let res; try { res = JSON.parse(txt); } catch (e) { throw new Error('Risposta non valida dal server: ' + txt.slice(0, 120)); }
    if (!res.ok) throw new Error(res.errore || 'Errore lato server');
    const sup = res.superate || { aree: [], schede: [] };
    const supA = new Set((sup.aree || []).map(String)), supS = new Set((sup.schede || []).map(String));
    const areeSup = new Set(supA), nomiSup = {};
    inviatiS.forEach(s => {
      if (!supS.has(String(s.id))) return;
      areeSup.add(String(s.plotId));
      (nomiSup[s.plotId] = nomiSup[s.plotId] || []).push(SCHEDE_MAP[s.schedaId] ? SCHEDE_MAP[s.schedaId].cod : s.schedaId);
    });
    // schede: base aggiornata se registrate; "superata" se il foglio ha una versione arrivata da un altro telefono.
    // Si rilegge dal database: se nel frattempo la scheda è stata modificata resta da sincronizzare.
    for (const inv of inviatiS) {
      const s = await DB.get('schede', inv.id); if (!s) continue;
      if (supS.has(String(inv.id))) s.superata = true; else { s.base = inv.modificato; s.superata = false; }
      s.tentati = [];
      if (s.modificato === inv.modificato) s.sync = true;
      await DB.put('schede', s);
      const mem = S.schede && S.schede[s.schedaId];
      if (mem && mem.id === s.id) Object.assign(mem, { base: s.base, superata: s.superata, tentati: [], sync: s.sync });
    }
    for (const inv of inviatiP) {
      const p = S.plots.find(x => x.id === inv.id); if (!p) continue;
      if (!supA.has(String(inv.id))) p.base = inv.modificato;
      p.tentati = [];
      if (p.modificato === inv.modificato) { p.sync = true; p.sincronizzato = adesso(); }
    }
    for (const id of new Set([...inviatiP.map(p => String(p.id)), ...inviatiS.map(s => String(s.plotId))])) {
      const p = S.plots.find(x => String(x.id) === id); if (!p) continue;
      p.superata = areeSup.has(id); p.superataSchede = nomiSup[id] || [];
      await DB.put('plots', p);
      if (S.plot && S.plot.id === p.id && S.plot !== p)
        Object.assign(S.plot, { base: p.base, tentati: p.tentati, sync: p.sync, sincronizzato: p.sincronizzato, superata: p.superata, superataSchede: p.superataSchede });
    }
    for (const f of foto) {
      const ff = await DB.get('foto', f.id);
      if (ff) { ff.sync = true; ff.n = (res.numeri && res.numeri[f.id]) || numeri[f.id]; await DB.put('foto', ff); }
    }
    await caricaPlots();
    const cod = [...areeSup].map(id => (S.plots.find(p => String(p.id) === id) || {}).codice).filter(Boolean);
    log(`Sincronizzazione completata: ${res.righe || schede.length} righe registrate${cod.length ? `; superate da versioni di altri telefoni: ${cod.join(', ')}` : ''}.`);
    if (cod.length) avviso(`Attenzione: sul foglio c'è una versione più recente di ${cod.join(', ')} (da un altro telefono). Apri l'area e premi ↻ Ricarica dal foglio.`);
    else avviso('Sincronizzazione completata.');
    if (S.vista !== 'scheda') render();
  } catch (e) {
    log('Errore di sincronizzazione: ' + e.message);
    if (!silenzioso) avviso('Sincronizzazione non riuscita: ' + e.message + ' — i dati restano salvati sul dispositivo.');
  }
}

function calcolaPerSync(s, tutte) {
  const sc = SCHEDE_MAP[s.schedaId]; if (!sc || !sc.calcolo) return null;
  const plot = S.plots.find(p => p.id === s.plotId);
  const pSalvato = S.plot, schSalvate = S.schede;
  S.plot = plot || S.plot;
  // v1.7: le schede della STESSA area (F5 somma il carbonio di F1/F2; F3, F6 e F7 possono usare le piante di F5)
  if (tutte) { S.schede = {}; tutte.filter(x => x.plotId === s.plotId).forEach(x => { S.schede[x.schedaId] = x; }); }
  try { const r = calcolaScheda(sc, s); return { valore: r.valore, unita: r.unita, dettagli: r.dettagli }; }
  catch (e) { return null; }
  finally { S.plot = pSalvato; S.schede = schSalvate; }
}

/* ============================== 11. ESPORTAZIONI ======================== */
function scarica(nome, contenuto, tipo) {
  const b = new Blob([contenuto], { type: tipo });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(b); a.download = nome; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const csvCell = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';

async function esporta(formato, soloPlot) {
  const plots = soloPlot ? S.plots.filter(p => p.id === soloPlot) : S.plots;
  const tutte = await DB.all('schede');
  const perPlot = {}; tutte.forEach(s => { (perPlot[s.plotId] = perPlot[s.plotId] || {})[s.schedaId] = s; });
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '');
  if (formato === 'json') {
    const foto = S.config.syncFoto ? await DB.all('foto') : [];
    scarica(`ads_backup_${stamp}.json`, JSON.stringify({ versione: 1, esportato: adesso(), progetto: S.config.progetto, utenti: S.utenti.map(u => ({ u: u.u, nome: u.nome, ruolo: u.ruolo })), plots, schede: tutte, foto }, null, 1), 'application/json');
    return avviso('Backup esportato.');
  }
  if (formato === 'geojson') {
    const fc = { type: 'FeatureCollection', features: plots.filter(p => p.data.gps).map(p => ({
      type: 'Feature', geometry: { type: 'Point', coordinates: [p.data.gps.lon, p.data.gps.lat] },
      properties: { codice: p.codice, foresta: p.data.foresta, particella: p.data.particella, data: p.data.data,
        tipo_scheda: p.data.tipo_scheda, governo: p.data.governo, quota: p.data.quota, rilevatore: p.utente,
        strato: p.pianificato ? p.pianificato.strato : null, ruolo: p.pianificato ? p.pianificato.ruolo : null,
        lat_pian: p.pianificato ? p.pianificato.lat_pian : null, lon_pian: p.pianificato ? p.pianificato.lon_pian : null,
        scostamento_m: p.pianificato && p.data.gps ? Math.round(distanzaM(p.data.gps.lat, p.data.gps.lon, p.pianificato.lat_pian, p.pianificato.lon_pian)) : null,
        ...Object.fromEntries(SCHEDE_INDICATORI.map(sc => {
          const s = (perPlot[p.id] || {})[sc.id]; if (!s) return [sc.cod, null];
          const pS = S.plot; S.plot = p; S.schede = perPlot[p.id] || {};
          let v = null; try { v = sc.calcolo(s.data || {}, p.data).valore; } catch (e) {}
          S.plot = pS; return [sc.cod, v];
        })) } })) };
    scarica(`ads_punti_${stamp}.geojson`, JSON.stringify(fc, null, 1), 'application/geo+json');
    return avviso('GeoJSON esportato.');
  }
  if (formato === 'csv') {
    const intest = ['codice', 'data', 'foresta', 'particella', 'lat', 'lon', 'quota', 'tipo_scheda', 'governo', 'superficie_m2', 'rilevatore',
      ...SCHEDE_INDICATORI.map(sc => sc.cod + ' — ' + sc.nome), 'piante_vive', 'N_ha', 'G_ha_m2', 'Dg_cm', 'altezze_campione', 'V_ha_provvisorio_m3'];
    const righe = plots.map(p => {
      const g = p.data.gps || {};
      S.plot = p; S.schede = perPlot[p.id] || {};
      const vals = SCHEDE_INDICATORI.map(sc => {
        const s = S.schede[sc.id]; if (!s) return '';
        try { return sc.calcolo(s.data || {}, p.data).valore; } catch (e) { return 'errore'; }
      });
      const cav = S.schede['b2_cavallettamento'], st = cav ? statPiante(cav.data || {}, p.data) : null;
      const dendro = st ? [st.n, R(st.nHa, 0), R(st.gHa, 2), R(st.dg, 1), st.nCamp, st.vHa == null ? '' : R(st.vHa, 1)] : ['', '', '', '', '', ''];
      return [p.codice, p.data.data, p.data.foresta, p.data.particella, g.lat || '', g.lon || '', p.data.quota,
        p.data.tipo_scheda, p.data.governo, R(areaHa(p.data) * 10000, 1), p.utente, ...vals, ...dendro].map(csvCell).join(';');
    });
    scarica(`ads_aree_${stamp}.csv`, '﻿' + [intest.map(csvCell).join(';'), ...righe].join('\n'), 'text/csv');
    return avviso('CSV per area esportato.');
  }
  if (formato === 'dettaglio') {
    const righe = [['area_saggio', 'scheda', 'tabella', 'n_riga', 'campo', 'valore'].map(csvCell).join(';')];
    plots.forEach(p => {
      Object.values(perPlot[p.id] || {}).forEach(s => {
        const sc = SCHEDE_MAP[s.schedaId]; if (!sc) return;
        Object.entries(s.data || {}).forEach(([k, v]) => {
          if (Array.isArray(v) && v.length && typeof v[0] === 'object') {
            v.forEach((r, i) => Object.entries(r).forEach(([ck, cv]) =>
              righe.push([p.codice, sc.cod, k, i + 1, ck, cv].map(csvCell).join(';'))));
          } else if (typeof v !== 'object') {
            righe.push([p.codice, sc.cod, '', '', k, v].map(csvCell).join(';'));
          }
        });
      });
    });
    scarica(`ads_dettaglio_${stamp}.csv`, '﻿' + righe.join('\n'), 'text/csv');
    return avviso('CSV di dettaglio esportato.');
  }
}

async function importaBackup(file) {
  try {
    const testo = await file.text(); const j = JSON.parse(testo);
    if (!j.plots) throw new Error('File non riconosciuto');
    for (const p of j.plots) await DB.put('plots', p);
    for (const s of j.schede || []) await DB.put('schede', s);
    for (const f of j.foto || []) await DB.put('foto', f);
    await caricaPlots(); render();
    avviso(`Importate ${j.plots.length} aree di saggio.`);
  } catch (e) { avviso('Importazione non riuscita: ' + e.message); }
}

/* ============================== 12. BOOTSTRAP =========================== */
document.addEventListener('DOMContentLoaded', () => {
  avvio();
  document.addEventListener('change', e => {
    if (e.target.id === 'file-backup' && e.target.files[0]) importaBackup(e.target.files[0]);
    if (e.target.id === 'file-pian' && e.target.files[0]) {
      const f = e.target.files[0];
      f.text().then(t => importaPianificati(JSON.parse(t), 'file')).then(n => avviso(`Importati ${n} punti pianificati.`)).catch(x => avviso('Importazione non riuscita: ' + x.message));
      e.target.value = '';
    }
  });
  const osserva = new MutationObserver(() => { if (document.getElementById('riep-box') && document.getElementById('riep-box').textContent === 'Calcolo in corso…') calcolaRiepilogoProgetto(); });
  osserva.observe(document.getElementById('app'), { childList: true, subtree: true });
});
window.addEventListener('beforeunload', e => { if (S.dirty) { e.preventDefault(); e.returnValue = ''; } });
