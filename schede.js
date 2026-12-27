/* ============================================================================
   ADS Rilievi — Definizione delle schede di rilievo (Fasi 1-2)
   Rete delle aree di saggio permanenti delle foreste regionali della Basilicata
   (Accordo Regione Basilicata – DAFE/Unibas, Allegato tecnico voci B.1-B.6).
   I codici dei valori sono gli stessi delle schede QGIS/QField della piattaforma:
   lo script importa_da_app.py li riporta nel GeoPackage senza conversioni.
   ==========================================================================
   Tipi di campo supportati dal renderer:
   text | textarea | num | sel | multi | date | time | check | gps | photo |
   sign | calc | table | info | tally (cavallettamento veloce)
   Opzioni: ric = ricorda l'ultimo valore inserito (riproposto nelle aree nuove)
   ========================================================================== */

/* ---------- utilità di calcolo ---------- */
const N = v => { const x = parseFloat(String(v ?? '').replace(',', '.')); return isFinite(x) ? x : 0; };
const R = (v, d = 2) => Math.round(N(v) * Math.pow(10, d)) / Math.pow(10, d);
const coeffAttivi = () => window.COEFF || COEFF_DEFAULT;
/* raggio nominale (orizzontale) dell'ADS e superficie di riferimento: la correzione per la pendenza
   allunga il raggio da tracciare sul terreno, non cambia la superficie orizzontale */
const raggioAds = d => N(d && d.ads_raggio) || coeffAttivi().raggioDefault;
const areaHa = d => Math.PI * Math.pow(raggioAds(d), 2) / 10000;
const raggioCorretto = d => {
  const r = raggioAds(d), p = N(d && d.pendenza);
  return (d && d.corr_pend && p > 0) ? r / Math.sqrt(Math.cos(Math.atan(p / 100))) : r;
};
const nPiante = r => Math.max(1, Math.round(N(r && r.n) || 1));
const areaBasimetrica = dcm => Math.PI / 4 * Math.pow(dcm / 100, 2);

/* curva ipsometrica h = a + b·ln(d) ai minimi quadrati (come aggiorna_cruscotto.py) */
function fitCurva(coppie) {
  if (!coppie || coppie.length < 3) return null;
  const xs = coppie.map(c => Math.log(c[0])), ys = coppie.map(c => c[1]);
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let sxx = 0, sxy = 0;
  xs.forEach((x, i) => { sxx += (x - mx) * (x - mx); sxy += (x - mx) * (ys[i] - my); });
  if (sxx <= 0) return null;
  const b = sxy / sxx;
  return [my - b * mx, b];
}

/* Statistiche del cavallettamento: stesse formule del cruscotto della piattaforma
   (N, G, Dg, Dm, curva ipsometrica, V = g·h·f, altezza dominante dei 100 alberi/ha più grossi). */
function statPiante(d, plot) {
  const coeff = coeffAttivi();
  const ha = areaHa(plot) || 0.0531;
  const righe = (Array.isArray(d && d.piante) ? d.piante : []).filter(r => r && N(r.d) > 0);
  const vivi = righe.filter(r => (r.t || 'V') !== 'S');
  const morte = righe.filter(r => r.t === 'S');
  let n = 0, g = 0, sd2 = 0, sd = 0, nM = 0, gM = 0;
  const perSpecie = {};
  vivi.forEach(r => {
    const k = nPiante(r), dd = N(r.d);
    n += k; g += k * areaBasimetrica(dd); sd2 += k * dd * dd; sd += k * dd;
    const ps = perSpecie[r.sp || '?'] = perSpecie[r.sp || '?'] || { n: 0, g: 0 };
    ps.n += k; ps.g += k * areaBasimetrica(dd);
  });
  morte.forEach(r => { const k = nPiante(r); nM += k; gM += k * areaBasimetrica(N(r.d)); });
  const camp = [];
  vivi.forEach(r => { if (N(r.h) > 0) camp.push([N(r.d), N(r.h)]); });
  (Array.isArray(d && d.altezze) ? d.altezze : []).forEach(r => { if (r && N(r.d) > 0 && N(r.h) > 0) camp.push([N(r.d), N(r.h)]); });
  const curva = fitCurva(camp);
  const hmed = camp.length ? camp.reduce((a, c) => a + c[1], 0) / camp.length : null;
  const hDi = dd => curva ? Math.max(1.3, curva[0] + curva[1] * Math.log(dd)) : hmed;
  let v = null, hdom = null;
  if (n && camp.length) {
    v = 0;
    vivi.forEach(r => {
      const sp = SPECIE_MAP[r.sp] || {};
      v += nPiante(r) * areaBasimetrica(N(r.d)) * hDi(N(r.d)) * (sp.f || coeff.fattoreFormaDefault);
    });
    const ndom = Math.max(1, Math.round(100 * ha));
    const diam = [];
    vivi.forEach(r => { for (let i = 0; i < nPiante(r); i++) diam.push(N(r.d)); });
    diam.sort((a, b) => b - a);
    const top = diam.slice(0, ndom);
    hdom = top.reduce((a, dd) => a + hDi(dd), 0) / top.length;
  }
  return {
    ha, n, nHa: n / ha, g, gHa: g / ha, dg: n ? Math.sqrt(sd2 / n) : 0, dm: n ? sd / n : 0,
    nCamp: camp.length, curva, hmed, hdom, v, vHa: v == null ? null : v / ha,
    nMorte: nM, gMorteHa: gM / ha, perSpecie,
    nClassi: righe.filter(r => r.c).reduce((a, r) => a + nPiante(r), 0)
  };
}
const nomeSpecie = c => (SPECIE_MAP[c] ? SPECIE_MAP[c].n : (c || '—'));

/* volume indicativo di un elemento di necromassa (cilindro; morto in piedi con fattore 0,5) */
function volNecromassa(r) {
  const d = N(r.d), l = N(r.lung);
  if (!d || !l) return 0;
  return areaBasimetrica(d) * l * (r.tipo === 'IN_PIEDI' ? 0.5 : 1);
}

/* ---------- colonne riutilizzabili ---------- */
const COL_SPECIE = { k: 'sp', l: 'Specie', t: 'sel', o: () => SPECIE_OPZIONI, w: 2 };
const COL_DECAD = { k: 'dec', l: 'Classe di decadimento', t: 'sel', o: () => CLASSI_DECADIMENTO, w: 2 };
const SI_NO = [{ v: '', l: 'No' }, { v: 'S', l: 'Sì' }];
const CARDINALI = [{ v: 'N', l: 'Nord' }, { v: 'E', l: 'Est' }, { v: 'S', l: 'Sud' }, { v: 'O', l: 'Ovest' }];

/* ============================================================================
   ELENCO SCHEDE
   attivita = tipo di attività della piattaforma (tabella "attivita") che la scheda documenta
   ========================================================================== */
const SCHEDE = [

/* ------------------------------------------------------------ SCHEDA DELL'AREA */
{
  id: 'anagrafica',
  cod: 'ADS',
  nome: 'Scheda dell\'area di saggio',
  sub: 'Codice, squadra, centro GPS e caratteri della stazione',
  icona: '📍',
  colore: '#475569',
  sezioni: [
    { t: 'Identificazione', f: [
      { k: 'codice', l: 'Codice ADS', t: 'text', req: true, help: 'Scelto fra i punti pianificati della piattaforma (o scritto a mano per un\'area fuori piano); deve essere unico' },
      { k: 'tipo_scheda', l: 'Tipo di rilievo', t: 'sel', def: 'RILIEVO', req: true, o: [
        { v: 'RILIEVO', l: 'Rilievo principale' },
        { v: 'QAQC', l: 'Ricontrollo QA/QC (B.6, squadra diversa)' }] },
      { k: 'data', l: 'Data del rilievo', t: 'date', req: true },
      { k: 'ora_inizio', l: 'Ora di inizio', t: 'time' },
      { k: 'ora_fine', l: 'Ora di fine', t: 'time' },
      { k: 'squadra', l: 'Squadra', t: 'sel', o: () => SQUADRE, ric: true },
      { k: 'operatori', l: 'Operatori presenti', t: 'text', ric: true }
    ]},
    { t: 'Centro dell\'area', f: [
      { k: 'gps', l: 'Posizione del centro', t: 'gps', req: true, help: 'Rilevare sul picchetto. Con un ricevitore RTK collegato al telefono la posizione arriva già corretta; altrimenti scrivere qui sotto le coordinate lette sul ricevitore' },
      { k: 'metodo_gnss', l: 'Metodo di posizionamento', t: 'sel', o: () => METODI_GNSS, ric: true },
      { k: 'e_utm', l: 'E letta sul ricevitore (UTM 33N)', t: 'num', u: 'm', dec: 2, showIf: { k: 'metodo_gnss', v: ['RTK', 'PPK', 'SBAS', 'STAZ'] }, help: 'Facoltativa: se compilata con la N, prevale sulla posizione del telefono' },
      { k: 'n_utm', l: 'N letta sul ricevitore (UTM 33N)', t: 'num', u: 'm', dec: 2, showIf: { k: 'metodo_gnss', v: ['RTK', 'PPK', 'SBAS', 'STAZ'] } },
      { k: 'quota_gnss', l: 'Quota del ricevitore', t: 'num', u: 'm', dec: 1, showIf: { k: 'metodo_gnss', v: ['RTK', 'PPK', 'SBAS', 'STAZ'] } },
      { k: 'prec_gnss', l: 'Precisione orizzontale del ricevitore', t: 'num', u: 'm', dec: 2, showIf: { k: 'metodo_gnss', v: ['RTK', 'PPK', 'SBAS', 'STAZ'] } }
    ]},
    { t: 'Geometria e stazione', f: [
      { k: 'ads_raggio', l: 'Raggio dell\'area (in orizzontale)', t: 'num', u: 'm', dec: 1, def: 13, req: true, help: '13 m = 531 m²' },
      { k: 'pendenza', l: 'Pendenza', t: 'num', u: '%', dec: 0, max: 150 },
      { k: 'corr_pend', l: 'Misuro il raggio lungo il pendio: usa il raggio corretto', t: 'check' },
      { k: 'raggio_corr', l: 'Raggio da tracciare sul terreno', t: 'calc', u: 'm', fn: d => R(raggioCorretto(d), 2) },
      { k: 'ads_sup', l: 'Superficie di riferimento', t: 'calc', u: 'm²', fn: d => R(areaHa(d) * 10000, 1) },
      { k: 'esposizione', l: 'Esposizione', t: 'sel', o: () => ESPOSIZIONI },
      { k: 'copertura', l: 'Copertura delle chiome', t: 'num', u: '%', dec: 0, max: 100 },
      { k: 'struttura', l: 'Struttura', t: 'sel', o: () => STRUTTURA },
      { k: 'governo', l: 'Governo / trattamento', t: 'sel', o: () => GOVERNO },
      { k: 'specie_prev', l: 'Specie prevalente', t: 'sel', o: () => SPECIE_OPZIONI }
    ]}
  ],
  calcolo: null
},

/* --------------------------------------------- B.1 MATERIALIZZAZIONE E MONOGRAFIA */
{
  id: 'b1_materializzazione',
  cod: 'B1',
  nome: 'Materializzazione e monografia',
  sub: 'Picchetto, riferimenti per ritrovare il centro, fotografie',
  icona: '📌',
  colore: '#b45309',
  attivita: 'MAT',
  sezioni: [
    { t: 'Picchetto', f: [
      { k: 'material', l: 'Materializzazione del centro', t: 'sel', o: () => MATERIALIZZAZIONE, ric: true, req: true },
      { k: 'cod_picch', l: 'Codice scritto sul picchetto', t: 'text', help: 'Se vuoto vale il codice dell\'area' },
      { k: 'access', l: 'Accessibilità', t: 'sel', o: () => ACCESSIBILITA },
      { k: 'tempo_acc', l: 'Tempo di accesso dall\'auto', t: 'num', u: 'min', dec: 0 }
    ]},
    { t: 'Monografia: riferimenti dal centro', f: [
      { k: 'info', t: 'info', l: 'Due o tre oggetti stabili (albero marcato, roccia, incrocio di piste) con azimut e distanza misurati dal picchetto: servono a ritrovare il centro negli anni.' },
      { k: 'riferimenti', l: 'Riferimenti', t: 'table', etichetta: 'riferimento', cols: [
        { k: 'desc', l: 'Descrizione', t: 'text', w: 2 },
        { k: 'az', l: 'Azimut', t: 'num', u: '°', dec: 0 },
        { k: 'dist', l: 'Distanza', t: 'num', u: 'm', dec: 1 }
      ] }
    ]},
    { t: 'Fotografie', f: [
      { k: 'foto_c', l: 'Centro / picchetto', t: 'photo' },
      { k: 'foto_n', l: 'Dal centro verso Nord', t: 'photo' },
      { k: 'foto_e', l: 'Dal centro verso Est', t: 'photo' },
      { k: 'foto_s', l: 'Dal centro verso Sud', t: 'photo' },
      { k: 'foto_o', l: 'Dal centro verso Ovest', t: 'photo' },
      { k: 'foto_picch', l: 'Dettaglio del picchetto', t: 'photo' },
      { k: 'foto', l: 'Altre foto (riferimenti, accesso…)', t: 'photo', multi: true }
    ]}
  ],
  calcolo: (d) => {
    const rif = (d.riferimenti || []).filter(r => r && (r.desc || N(r.dist) > 0)).length;
    const campi = ['foto_c', 'foto_n', 'foto_e', 'foto_s', 'foto_o', 'foto_picch', 'foto'];
    const nFoto = campi.reduce((a, k) => a + (Array.isArray(d[k]) ? d[k].length : (d[k] ? 1 : 0)), 0);
    const cardinali = ['foto_n', 'foto_e', 'foto_s', 'foto_o'].filter(k => Array.isArray(d[k]) ? d[k].length : d[k]).length;
    return {
      valore: rif + ' rif. · ' + nFoto + ' foto', unita: '',
      dettagli: [
        { l: 'Picchetto', v: (MATERIALIZZAZIONE.find(x => x.v === d.material) || {}).l || 'da indicare' },
        { l: 'Riferimenti della monografia', v: rif + (rif < 2 ? ' (consigliati almeno 2)' : '') },
        { l: 'Foto del centro', v: (Array.isArray(d.foto_c) ? d.foto_c.length : 0) ? 'presente' : 'manca' },
        { l: 'Foto verso N-E-S-O', v: cardinali + ' su 4' }
      ]
    };
  }
},

/* ------------------------------------------------- B.2 CAVALLETTAMENTO E ALTEZZE */
{
  id: 'b2_cavallettamento',
  cod: 'B2',
  nome: 'Cavallettamento e altezze',
  sub: 'Tutte le piante sopra soglia; altezze sugli alberi campione',
  icona: '🌳',
  colore: '#166534',
  unita: 'm²/ha',
  attivita: 'DENDRO',
  risultatoInFondo: true,   // il riquadro dei risultati sta sotto: in alto restano specie e tastierino
  sezioni: [
    { t: 'Piante', f: [
      { k: 'piante', l: 'Cavallettamento', t: 'tally' }
    ]},
    { t: 'Altezze campione aggiuntive', f: [
      { k: 'info_h', t: 'info', l: 'Pianta per pianta l\'altezza si scrive sulla pianta stessa (tasto Altezza). Qui vanno le altezze misurate quando si lavora per classi: specie, diametro esatto e altezza dell\'albero campione.' },
      { k: 'altezze', l: 'Altezze', t: 'table', etichetta: 'altezza', cols: [
        COL_SPECIE,
        { k: 'd', l: 'Diametro', t: 'num', u: 'cm', dec: 1 },
        { k: 'h', l: 'Altezza', t: 'num', u: 'm', dec: 1 }
      ] }
    ]}
  ],
  calcolo: (d, plot) => {
    const s = statPiante(d, plot), coeff = coeffAttivi();
    const specie = Object.keys(s.perSpecie).sort((a, b) => s.perSpecie[b].g - s.perSpecie[a].g)
      .map(k => nomeSpecie(k) + ' ' + s.perSpecie[k].n + ' (' + R(s.g ? s.perSpecie[k].g / s.g * 100 : 0, 0) + '% di G)').join(' · ');
    return {
      valore: R(s.gHa, 1), unita: 'm²/ha',
      dettagli: [
        { l: 'Piante vive', v: s.n + '  →  ' + R(s.nHa, 0) + ' /ha' },
        { l: 'Area basimetrica', v: R(s.g, 3) + ' m²  →  ' + R(s.gHa, 2) + ' m²/ha' },
        { l: 'Diametro medio di area basimetrica (Dg)', v: s.n ? R(s.dg, 1) + ' cm' : '—' },
        { l: 'Altezze campione', v: s.nCamp + ' (richieste almeno ' + coeff.nAltezzeMin + ')' },
        { l: 'Altezza media / dominante', v: s.hmed == null ? '—' : R(s.hmed, 1) + ' m' + (s.hdom == null ? '' : ' / ' + R(s.hdom, 1) + ' m') },
        { l: 'Volume provvisorio (g·h·f)', v: s.vHa == null ? 'servono le altezze' : R(s.vHa, 0) + ' m³/ha' + (s.curva ? '' : ' (altezza media: meno di 3 campioni)') },
        { l: 'Morte in piedi', v: s.nMorte ? s.nMorte + '  →  ' + R(s.gMorteHa, 2) + ' m²/ha' : 'nessuna' },
        { l: 'Per specie', v: specie || '—' }
      ]
    };
  }
},

/* -------------------------------------------------------------- B.2 NECROMASSA */
{
  id: 'b2_necromassa',
  cod: 'B2N',
  nome: 'Necromassa',
  sub: 'Legno morto a terra, monconi e ceppaie dentro l\'area',
  icona: '🪵',
  colore: '#92400e',
  unita: 'm³/ha',
  attivita: 'DENDRO',
  sezioni: [
    { t: 'Metodo', f: [
      { k: 'info', t: 'info', l: 'Tronchi e rami a terra con diametro di almeno 10 cm, monconi e ceppaie dentro l\'area. Gli alberi morti in piedi interi si registrano nel cavallettamento (tipo "Morta in piedi").' },
      { k: 'assenza', l: 'Nessun elemento di necromassa nell\'area', t: 'check', help: 'Spuntare se l\'area ne è priva: il valore sarà 0' }
    ]},
    { t: 'Elementi rilevati', f: [
      { k: 'elementi', l: 'Elenco degli elementi', t: 'table', etichetta: 'elemento', showIf: { k: 'assenza', v: false },
        cols: [
          { k: 'tipo', l: 'Tipo', t: 'sel', w: 2, def: 'A_TERRA', o: [
            { v: 'A_TERRA', l: 'A terra (≥ 10 cm)' },
            { v: 'IN_PIEDI', l: 'Moncone / morto in piedi (snag)' },
            { v: 'CEPPAIA', l: 'Ceppaia' }] },
          { k: 'd', l: 'Diametro', t: 'num', u: 'cm', dec: 1 },
          { k: 'lung', l: 'Lunghezza / altezza', t: 'num', u: 'm', dec: 1 },
          COL_DECAD,
          { k: 'sp', l: 'Specie (se riconoscibile)', t: 'sel', o: () => SPECIE_OPZIONI, w: 2 },
          { k: 'fuori', l: 'In parte fuori dall\'area', t: 'sel', o: SI_NO },
          { k: 'note', l: 'Note', t: 'text', w: 2 }
        ],
        calc: r => ({ vol: R(volNecromassa(r), 3) }),
        calcCols: [{ k: 'vol', l: 'Volume', u: 'm³' }]
      }
    ]}
  ],
  calcolo: (d, plot) => {
    const ha = areaHa(plot) || 0.0531;
    const els = d.assenza ? [] : (d.elementi || []).filter(r => r && N(r.d) > 0);
    const perTipo = {}; let vTot = 0;
    els.forEach(r => { const v = volNecromassa(r); vTot += v; perTipo[r.tipo || '?'] = (perTipo[r.tipo || '?'] || 0) + v; });
    const nomi = { A_TERRA: 'a terra', IN_PIEDI: 'in piedi', CEPPAIA: 'ceppaie', '?': 'tipo mancante' };
    return {
      valore: R(vTot / ha, 2), unita: 'm³/ha',
      dettagli: [
        { l: 'Elementi rilevati', v: d.assenza ? 'assenti (dichiarato)' : els.length },
        { l: 'Volume nell\'area', v: R(vTot, 3) + ' m³' },
        { l: 'Per tipo', v: Object.keys(perTipo).map(k => (nomi[k] || k) + ': ' + R(perTipo[k] / ha, 2) + ' m³/ha').join(' · ') || '—' }
      ]
    };
  }
},

/* ------------------------------------------------------------ B.2 RINNOVAZIONE */
{
  id: 'b2_rinnovazione',
  cod: 'B2R',
  nome: 'Rinnovazione',
  sub: 'Conteggio delle piantine nei sub-plot',
  icona: '🌱',
  colore: '#4d7c0f',
  unita: 'piantine/ha',
  attivita: 'DENDRO',
  sezioni: [
    { t: 'Metodo', f: [
      { k: 'info', t: 'info', l: 'Quattro sub-plot circolari di raggio 2 m, a 8 m dal centro verso Nord, Est, Sud e Ovest. In ognuno si contano le piantine per specie e classe di altezza. Una riga per ogni combinazione sub-plot, specie e classe.' },
      { k: 'assenza', l: 'Rinnovazione assente in tutti i sub-plot', t: 'check' }
    ]},
    { t: 'Conteggi', f: [
      { k: 'conteggi', l: 'Conteggi per sub-plot', t: 'table', etichetta: 'conteggio', showIf: { k: 'assenza', v: false },
        cols: [
          { k: 'sub', l: 'Sub-plot', t: 'sel', def: 'N', o: CARDINALI.concat([{ v: 'C', l: 'Centrale' }]) },
          COL_SPECIE,
          { k: 'cl', l: 'Classe di altezza', t: 'sel', def: 'H1', w: 2, o: [
            { v: 'H1', l: 'H < 50 cm' }, { v: 'H2', l: 'H 50-130 cm' }, { v: 'H3', l: 'H > 130 cm e d < 7,5 cm' }] },
          { k: 'n', l: 'Numero di piantine', t: 'num', dec: 0 },
          { k: 'orig', l: 'Origine', t: 'sel', o: [{ v: 'SEME', l: 'Da seme' }, { v: 'POLLONE', l: 'Da pollone' }, { v: 'ND', l: 'Non determinata' }] },
          { k: 'bruc', l: 'Danni da brucatura', t: 'sel', o: SI_NO }
        ] }
    ]}
  ],
  calcolo: (d) => {
    const coeff = coeffAttivi();
    const righe = d.assenza ? [] : (d.conteggi || []).filter(r => r && N(r.n) > 0);
    const tot = righe.reduce((a, r) => a + N(r.n), 0);
    const nSub = Math.max(4, new Set(righe.map(r => r.sub || 'N')).size);
    const sup = nSub * Math.PI * Math.pow(coeff.raggioSubplot || 2, 2);
    const perCl = {}; righe.forEach(r => { perCl[r.cl || '?'] = (perCl[r.cl || '?'] || 0) + N(r.n); });
    const bruc = righe.filter(r => r.bruc === 'S').reduce((a, r) => a + N(r.n), 0);
    return {
      valore: R(tot / sup * 10000, 0), unita: 'piantine/ha',
      dettagli: [
        { l: 'Piantine contate', v: d.assenza ? 'assenti (dichiarato)' : tot },
        { l: 'Superficie campionata', v: R(sup, 1) + ' m² (' + nSub + ' sub-plot)' },
        { l: 'Per classe di altezza', v: ['H1', 'H2', 'H3'].filter(k => perCl[k]).map(k => k + ': ' + perCl[k]).join(' · ') || '—' },
        { l: 'Con danni da brucatura', v: tot ? R(bruc / tot * 100, 0) + '%' : '—' }
      ]
    };
  }
},

/* ------------------------------------------------------- B.3 SCANSIONI LiDAR */
{
  id: 'b3_scansioni',
  cod: 'B3',
  nome: 'Scansioni LiDAR (MLS / TLS)',
  sub: 'Registro delle scansioni fatte sull\'area',
  icona: '📡',
  colore: '#0e7490',
  attivita: 'MLS',
  sezioni: [
    { t: 'Scansioni', f: [
      { k: 'info', t: 'info', l: 'MLS-SLAM ad anello chiuso su tutte le aree; TLS multi-scan con target sulle aree di riferimento. I dati restano nello strumento: qui si annota che cosa è stato fatto e con quale nome di file.' },
      { k: 'data', l: 'Data delle scansioni', t: 'date' },
      { k: 'scansioni', l: 'Scansioni eseguite', t: 'table', etichetta: 'scansione',
        cols: [
          { k: 'tipo', l: 'Tipo', t: 'sel', w: 2, def: 'MLS_SLAM', o: [
            { v: 'MLS_SLAM', l: 'MLS-SLAM (mobile)' }, { v: 'TLS', l: 'TLS statica multi-scan' }] },
          { k: 'strumento', l: 'Strumento', t: 'sel', w: 2, o: () => STRUMENTI_LIDAR, ric: true },
          { k: 'anello', l: 'Anello chiuso (MLS)', t: 'sel', def: 'S', o: [{ v: 'S', l: 'Sì' }, { v: 'N', l: 'No' }] },
          { k: 'durata', l: 'Durata', t: 'num', u: 'min', dec: 0 },
          { k: 'stazioni', l: 'N. stazioni (TLS)', t: 'num', dec: 0 },
          { k: 'target', l: 'N. target', t: 'num', dec: 0 },
          { k: 'georef', l: 'Georiferita con GNSS', t: 'sel', o: SI_NO },
          { k: 'file', l: 'Nome del file / progetto', t: 'text', w: 2 },
          { k: 'qualita', l: 'Qualità in campo', t: 'sel', o: [{ v: 'BUONA', l: 'Buona' }, { v: 'MEDIA', l: 'Media' }, { v: 'SCARSA', l: 'Scarsa (da ripetere?)' }] },
          { k: 'note', l: 'Note', t: 'text', w: 2 }
        ] }
    ]}
  ],
  calcolo: (d) => {
    const sc = (d.scansioni || []).filter(r => r && r.tipo);
    const mls = sc.filter(r => r.tipo === 'MLS_SLAM'), tls = sc.filter(r => r.tipo === 'TLS');
    const aperti = mls.filter(r => r.anello === 'N').length;
    return {
      valore: sc.length ? [mls.length ? 'MLS' : '', tls.length ? 'TLS' : ''].filter(Boolean).join(' + ') : 'nessuna', unita: '',
      dettagli: [
        { l: 'Scansioni MLS-SLAM', v: mls.length + (aperti ? ' — ' + aperti + ' senza anello chiuso: da ripetere' : '') },
        { l: 'Scansioni TLS', v: tls.length },
        { l: 'File annotati', v: sc.filter(r => r.file).length + ' su ' + sc.length }
      ]
    };
  }
},

/* ------------------------------------------------------ B.5 CAROTE INCREMENTALI */
{
  id: 'b5_carote',
  cod: 'B5',
  nome: 'Carote incrementali',
  sub: 'Prelievi su 2-3 alberi modello',
  icona: '🧪',
  colore: '#7c3aed',
  unita: 'carote',
  attivita: 'CAROTE',
  sezioni: [
    { t: 'Prelievi', f: [
      { k: 'info', t: 'info', l: 'Prelievo a 1,30 m su 2-3 alberi modello. Il codice della carota segue l\'ordine delle righe: riga 1 = K01, riga 2 = K02… preceduto dal codice dell\'area (es. LAG-05-K01). Va scritto sulla cannuccia.' },
      { k: 'carote', l: 'Carote prelevate', t: 'table', etichetta: 'carota',
        cols: [
          COL_SPECIE,
          { k: 'd', l: 'Diametro', t: 'num', u: 'cm', dec: 1 },
          { k: 'nalb', l: 'N. della pianta nel cavallettamento', t: 'num', dec: 0 },
          { k: 'hprel', l: 'Altezza di prelievo', t: 'num', u: 'cm', dec: 0, def: 130 },
          { k: 'dir', l: 'Direzione di prelievo', t: 'sel', o: CARDINALI },
          { k: 'nc', l: 'N. carote sull\'albero', t: 'num', dec: 0, def: 1 },
          { k: 'lung', l: 'Lunghezza della carota', t: 'num', u: 'mm', dec: 0 },
          { k: 'mid', l: 'Midollo raggiunto', t: 'sel', o: SI_NO },
          { k: 'note', l: 'Note', t: 'text', w: 2 }
        ] },
      { k: 'foto', l: 'Foto delle carote / etichette', t: 'photo', multi: true }
    ]}
  ],
  calcolo: (d) => {
    const righe = (d.carote || []).filter(r => r && (r.sp || N(r.d) > 0));
    const tot = righe.reduce((a, r) => a + Math.max(1, N(r.nc) || 1), 0);
    return {
      valore: tot, unita: 'carote',
      dettagli: [
        { l: 'Alberi carotati', v: righe.length },
        { l: 'Carote in totale', v: tot },
        { l: 'Con midollo raggiunto', v: righe.filter(r => r.mid === 'S').length + ' su ' + righe.length }
      ]
    };
  }
}

];

const SCHEDE_MAP = Object.fromEntries(SCHEDE.map(s => [s.id, s]));
const SCHEDE_INDICATORI = SCHEDE.filter(s => s.id !== 'anagrafica');

/* Schede previste per un'area, in base al piano di campionamento:
   - ricontrollo QA/QC: solo scheda dell'area e cavallettamento;
   - necromassa e rinnovazione: obbligatorie sulle aree di riferimento (protocollo completo) o su tutte se il piano lo chiede;
   - carote: solo dove il piano le prevede. Le altre schede restano compilabili (facoltative). */
function eQaqc(p) { return !!(p && ((p.data && p.data.tipo_scheda === 'QAQC') || (p.pianificato && p.pianificato.tipo_scheda === 'QAQC'))); }
function schedeVisibili(p) {
  if (eQaqc(p)) return SCHEDE.filter(s => s.id === 'anagrafica' || s.id === 'b2_cavallettamento');
  return SCHEDE;
}
function schedeRichieste(p) {
  if (eQaqc(p)) return ['b2_cavallettamento'];
  const q = (p && p.pianificato) || {};
  const out = ['b1_materializzazione', 'b2_cavallettamento', 'b3_scansioni'];
  if (q.riferim === 'S' || q.protocollo === 'TUTTE') out.push('b2_necromassa', 'b2_rinnovazione');
  if (+q.carote > 0) out.push('b5_carote');
  return out;
}
