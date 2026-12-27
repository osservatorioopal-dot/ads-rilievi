/* ============================================================================
   ADS Rilievi — Basi dati di riferimento (Fasi 1-2, foreste regionali Basilicata)
   Specie (codici della tabella cod_specie del GeoPackage della piattaforma),
   elenchi a scelta con gli stessi codici delle schede QGIS/QField, coefficienti.
   L'elenco delle specie, le squadre e i parametri vengono aggiornati da soli dal
   file punti_pianificati.geojson (sezione "meta", generata da esporta_app.py).
   ========================================================================== */

/* Specie arboree: c = codice, n = nome, sci = nome scientifico, g = gruppo (LAT/CON),
   f = fattore di forma per il volume provvisorio V = g·h·f (come nel cruscotto). */
const SPECIE = [
  { c: "CE", n: "Cerro", sci: "Quercus cerris", g: "LAT", f: 0.47 },
  { c: "RO", n: "Roverella", sci: "Quercus pubescens", g: "LAT", f: 0.45 },
  { c: "RV", n: "Rovere", sci: "Quercus petraea", g: "LAT", f: 0.47 },
  { c: "FA", n: "Farnetto", sci: "Quercus frainetto", g: "LAT", f: 0.47 },
  { c: "FN", n: "Farnia", sci: "Quercus robur", g: "LAT", f: 0.47 },
  { c: "LE", n: "Leccio", sci: "Quercus ilex", g: "LAT", f: 0.45 },
  { c: "CA", n: "Castagno", sci: "Castanea sativa", g: "LAT", f: 0.48 },
  { c: "FG", n: "Faggio", sci: "Fagus sylvatica", g: "LAT", f: 0.5 },
  { c: "CN", n: "Carpino nero", sci: "Ostrya carpinifolia", g: "LAT", f: 0.45 },
  { c: "CB", n: "Carpino bianco", sci: "Carpinus betulus", g: "LAT", f: 0.45 },
  { c: "CL", n: "Carpinella", sci: "Carpinus orientalis", g: "LAT", f: 0.45 },
  { c: "OR", n: "Orniello", sci: "Fraxinus ornus", g: "LAT", f: 0.45 },
  { c: "FR", n: "Frassino maggiore", sci: "Fraxinus excelsior", g: "LAT", f: 0.47 },
  { c: "AC", n: "Acero campestre", sci: "Acer campestre", g: "LAT", f: 0.45 },
  { c: "AO", n: "Acero opalo", sci: "Acer opalus", g: "LAT", f: 0.45 },
  { c: "AM", n: "Acero montano", sci: "Acer pseudoplatanus", g: "LAT", f: 0.47 },
  { c: "ON", n: "Ontano napoletano", sci: "Alnus cordata", g: "LAT", f: 0.45 },
  { c: "OL", n: "Olmo", sci: "Ulmus minor", g: "LAT", f: 0.45 },
  { c: "CI", n: "Ciliegio", sci: "Prunus avium", g: "LAT", f: 0.45 },
  { c: "SO", n: "Sorbo", sci: "Sorbus spp.", g: "LAT", f: 0.45 },
  { c: "PT", n: "Pioppo tremulo", sci: "Populus tremula", g: "LAT", f: 0.45 },
  { c: "PO", n: "Pioppo", sci: "Populus spp.", g: "LAT", f: 0.45 },
  { c: "SA", n: "Salice", sci: "Salix spp.", g: "LAT", f: 0.45 },
  { c: "TI", n: "Tiglio", sci: "Tilia spp.", g: "LAT", f: 0.47 },
  { c: "AG", n: "Agrifoglio", sci: "Ilex aquifolium", g: "LAT", f: 0.45 },
  { c: "ME", n: "Melo selvatico", sci: "Malus sylvestris", g: "LAT", f: 0.45 },
  { c: "PE", n: "Pero selvatico", sci: "Pyrus pyraster", g: "LAT", f: 0.45 },
  { c: "RB", n: "Robinia", sci: "Robinia pseudoacacia", g: "LAT", f: 0.45 },
  { c: "EU", n: "Eucalipto", sci: "Eucalyptus spp.", g: "LAT", f: 0.45 },
  { c: "AL", n: "Altra latifoglia", sci: "-", g: "LAT", f: 0.45 },
  { c: "AB", n: "Abete bianco", sci: "Abies alba", g: "CON", f: 0.45 },
  { c: "PN", n: "Pino nero", sci: "Pinus nigra", g: "CON", f: 0.45 },
  { c: "PL", n: "Pino laricio", sci: "Pinus nigra subsp. laricio", g: "CON", f: 0.45 },
  { c: "PA", n: "Pino d'Aleppo", sci: "Pinus halepensis", g: "CON", f: 0.42 },
  { c: "PD", n: "Pino domestico", sci: "Pinus pinea", g: "CON", f: 0.42 },
  { c: "PM", n: "Pino marittimo", sci: "Pinus pinaster", g: "CON", f: 0.42 },
  { c: "CY", n: "Cipresso", sci: "Cupressus spp.", g: "CON", f: 0.42 },
  { c: "DG", n: "Douglasia", sci: "Pseudotsuga menziesii", g: "CON", f: 0.45 },
  { c: "CD", n: "Cedro", sci: "Cedrus spp.", g: "CON", f: 0.45 },
  { c: "AX", n: "Altra conifera", sci: "-", g: "CON", f: 0.42 }
];
let SPECIE_MAP = Object.fromEntries(SPECIE.map(s => [s.c, s]));
let SPECIE_OPZIONI = SPECIE.map(s => ({ v: s.c, l: s.n + ' (' + s.c + ')' }));
/* aggiorna l'elenco delle specie con quello del GeoPackage (meta del piano) */
function aggiornaSpecie(lista) {
  if (!Array.isArray(lista) || !lista.length) return;
  lista.forEach(s => {
    if (!s || !s.c) return;
    const i = SPECIE.findIndex(x => x.c === s.c);
    if (i >= 0) Object.assign(SPECIE[i], s); else SPECIE.push({ ...s });
  });
  SPECIE_MAP = Object.fromEntries(SPECIE.map(s => [s.c, s]));
  SPECIE_OPZIONI = SPECIE.map(s => ({ v: s.c, l: s.n + ' (' + s.c + ')' }));
}

/* Tipi di pianta nel cavallettamento (codice breve nell'app → codice del GeoPackage) */
const TIPI_PIANTA = [
  { v: 'V', l: 'Viva', gp: 'VIVA' },
  { v: 'P', l: 'Pollone', gp: 'POLLONE' },
  { v: 'M', l: 'Matricina', gp: 'MATRICINA' },
  { v: 'S', l: 'Morta in piedi', gp: 'MORTA_PIEDI' }
];
const TIPI_PIANTA_MAP = Object.fromEntries(TIPI_PIANTA.map(t => [t.v, t]));

const CLASSI_DECADIMENTO = [
  { v: '1', l: '1 — sano, corteccia intatta' },
  { v: '2', l: '2 — corteccia in parte staccata' },
  { v: '3', l: '3 — in decomposizione, forma intatta' },
  { v: '4', l: '4 — legno molle, forma in parte persa' },
  { v: '5', l: '5 — quasi disfatto' }
];
const ESPOSIZIONI = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'].map(x => ({ v: x, l: x })).concat([{ v: 'PIANO', l: 'Pianeggiante' }]);
const GOVERNO = [
  { v: 'FUSTAIA', l: 'Fustaia' }, { v: 'FUST_TRANS', l: 'Fustaia transitoria' }, { v: 'CEDUO_MATR', l: 'Ceduo matricinato' },
  { v: 'CEDUO_INV', l: 'Ceduo invecchiato' }, { v: 'CAST_FRUTTO', l: 'Castagneto da frutto' }, { v: 'RIMBOSCH', l: 'Rimboschimento' }, { v: 'ALTRO', l: 'Altro' }
];
const STRUTTURA = [
  { v: 'MONOPLANA', l: 'Monoplana' }, { v: 'BIPLANA', l: 'Biplana' }, { v: 'PLURIPLANA', l: 'Pluriplana' }, { v: 'IRREGOLARE', l: 'Irregolare' }
];
const METODI_GNSS = [
  { v: 'RTK', l: 'GNSS RTK' }, { v: 'PPK', l: 'GNSS PPK' }, { v: 'SBAS', l: 'GNSS SBAS/EGNOS' }, { v: 'SMART', l: 'Telefono / tablet' }, { v: 'STAZ', l: 'Stazione totale' }
];
const MATERIALIZZAZIONE = [
  { v: 'PICCHETTO_FERRO', l: 'Picchetto in ferro' }, { v: 'PICCHETTO_LEGNO', l: 'Picchetto in legno' }, { v: 'PALETTO_PVC', l: 'Paletto PVC' },
  { v: 'VERNICE', l: 'Vernice su albero/roccia' }, { v: 'ALTRO', l: 'Altro' }
];
const ACCESSIBILITA = [{ v: 'FACILE', l: 'Facile' }, { v: 'MEDIA', l: 'Media' }, { v: 'DIFFICILE', l: 'Difficile' }];
const STRUMENTI_LIDAR = [
  { v: 'FJD_TRION_S1', l: 'FJD Trion S1' }, { v: 'FJD_TRION_P1', l: 'FJD Trion P1' }, { v: 'FJD_TRION_S2', l: 'FJD Trion S2' },
  { v: 'FJD_TRION_ALTRO', l: 'FJD Trion (altro modello)' }, { v: 'TLS_ALTRO', l: 'TLS altro produttore' }, { v: 'ALTRO', l: 'Altro' }
];
/* squadre: elenco di riserva, sostituito da quello del GeoPackage (tabella cod_squadre) quando arriva il piano */
let SQUADRE = [{ v: 'SQ1', l: 'SQ1' }, { v: 'SQ2', l: 'SQ2' }, { v: 'DRONE', l: 'DRONE' }, { v: 'QAQC', l: 'QAQC' }];
function aggiornaSquadre(lista) {
  if (!Array.isArray(lista) || !lista.length) return;
  SQUADRE = lista.map(s => typeof s === 'string' ? { v: s, l: s } : { v: s.v, l: s.l || s.v });
}

/* Coefficienti e parametri modificabili dall'amministratore (Impostazioni); i primi quattro
   vengono allineati ai parametri del GeoPackage quando arriva il piano di campionamento. */
const COEFF_DEFAULT = {
  sogliaCavallettamento: 7.5,  // cm — diametro minimo di cavallettamento (Allegato B.2)
  raggioDefault: 13.0,         // m — raggio dell'ADS circolare (531 m²)
  tolleranzaCentro: 10,        // m — scostamento ammesso fra centro rilevato e punto pianificato
  raggioSubplot: 2,            // m — raggio dei sub-plot di rinnovazione
  fattoreFormaDefault: 0.45,   // fattore di forma per le specie senza valore proprio
  nAltezzeMin: 5,              // altezze campione richieste per ADS (Allegato: 5-6)
  ampiezzaClasse: 5,           // cm — ampiezza delle classi del piedilista
  sogliaNecromassa: 10         // cm — diametro minimo della necromassa a terra
};
