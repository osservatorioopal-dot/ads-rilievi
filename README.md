# ADS Rilievi

App di campo (PWA installabile su Android, funzionante senza rete) per il rilievo delle **aree di saggio permanenti (ADS)**
delle foreste regionali della Basilicata — Fasi 1-2 dell'Accordo Regione Basilicata – DAFE/Unibas (certificazione GFS e crediti di carbonio).

È la parte di campo della piattaforma di rilievo QGIS/QField: QField resta per la mappa, la navigazione e i voli drone;
l'app raccoglie tutto il rilievo dentro l'area di saggio.

## Schede

| Cod. | Scheda | Risultato calcolato sul telefono |
|---|---|---|
| ADS | Scheda dell'area (codice, squadra, centro GPS, stazione) | raggio da tracciare, superficie |
| B1 | Materializzazione e monografia (picchetto, riferimenti, foto) | riferimenti e foto registrati |
| B2 | Cavallettamento e altezze (pianta per pianta con tastierino, oppure piedilista per classi) | N/ha, G/ha, Dg, altezze, volume provvisorio |
| B2N | Necromassa | m³/ha |
| B2R | Rinnovazione | piantine/ha |
| B3 | Scansioni LiDAR (MLS-SLAM, TLS) | scansioni registrate (MLS, TLS) |
| B5 | Carote incrementali | n. carote |

I dati restano sul dispositivo (IndexedDB) e vengono inviati a un Foglio Google tramite Google Apps Script quando torna la rete.
Da lì lo script `importa_da_app.py` della piattaforma li porta nel GeoPackage del progetto QGIS/QField, nel cruscotto e nella mappa web.
Accesso con utenza e password per ogni rilevatore; GPS, foto e firma sulla scheda dell'area.

Il campo *Apri la scheda nell'app ADS Rilievi* dei punti nel progetto QField apre l'app sull'area giusta (`…/?ads=CODICE`).

Istruzioni complete: **[GUIDA.md](GUIDA.md)**.

## File

`index.html`, `app.js` (motore), `schede.js` (schede e calcoli), `dati.js` (specie e codici), `config.js` (indirizzo del servizio Google),
`sw.js` (funzionamento senza rete), `punti_pianificati.geojson` (punti del piano di campionamento, generato da `esporta_app.py`).

Derivata da *NRL Rilievi*. Osservatorio per l'Ambiente Lucano (O.P.A.L.)
