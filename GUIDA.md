# ADS Rilievi — guida all'app di campo (Fasi 1-2, foreste regionali della Basilicata)

Versione 1.0 del 27/12/2026. L'app è la parte di campo della piattaforma di rilievo QGIS/QField: funziona senza rete,
si installa sul telefono e lavora insieme a QField. Deriva da *NRL Rilievi* e si usa allo stesso modo.

## 1. Chi fa che cosa

| Strumento | A che cosa serve |
|---|---|
| **QField** (progetto della piattaforma) | mappa, navigazione verso il punto, voli drone, stato delle attività |
| **ADS Rilievi** (questa app) | tutto il rilievo dentro l'area: scheda dell'area, monografia e foto, cavallettamento e altezze, necromassa, rinnovazione, carote, registro delle scansioni LiDAR |
| **QGIS in ufficio** | riceve i rilievi dell'app nel GeoPackage (script `importa_da_app.py`), cruscotto, mappa web |

Regola: i dati di un'area si inseriscono **in un posto solo**, cioè nell'app. Le schede QField dell'ADS restano per consultare e correggere in ufficio.

## 2. Installazione sul telefono

1. Aprire con Chrome l'indirizzo dell'app e scegliere **Installa app** (o *Aggiungi a schermata Home*). Su iPhone: Safari → Condividi → *Aggiungi a Home*.
2. Al primo avvio creare la propria utenza: nome e cognome, nome utente, password. L'utenza resta sul telefono e vale anche senza rete.
   Usare **sempre lo stesso nome utente** su tutti i telefoni. Il responsabile inserisce anche il codice amministratore.
3. Aprire l'app una volta con la rete: scarica i punti pianificati e da quel momento funziona anche in bosco senza segnale.

## 3. Il rilievo di un'area, passo per passo

1. **Arrivare al punto** con QField. Toccando il punto sulla mappa compare il campo *Apri la scheda nell'app ADS Rilievi*: un tocco e l'app si apre
   sull'area giusta. In alternativa, nell'app: **📡 Vicini** ordina i punti per distanza, **Apri** crea l'area. Il codice non si scrive mai a mano.
2. **Scheda dell'area**: data, ora, foresta, particella, raggio, governo e specie attesa sono già compilati; squadra, operatori e metodo GNSS
   sono riproposti dall'ultima area. Restano: **📡 Rileva** sul picchetto, pendenza, esposizione, copertura, struttura.
   Con pendenza e raggio misurato lungo il pendio, spuntare la casella: l'app indica il raggio da tracciare.
3. **B1 Materializzazione e monografia**: tipo di picchetto, due o tre riferimenti (descrizione, azimut, distanza), foto del centro e verso N-E-S-O.
4. **B2 Cavallettamento e altezze**: vedi il capitolo 4.
5. **B2N Necromassa** e **B2R Rinnovazione**: previste sulle aree di riferimento (altrove sono segnate *facoltativa*). Se non c'è nulla si spunta la casella di assenza.
6. **B3 Scansioni LiDAR**: una riga per scansione (MLS-SLAM su tutte le aree, TLS sulle aree di riferimento) con strumento e nome del file.
7. **B5 Carote**: solo dove il piano le prevede (lo dice la pagina dell'area). Il codice della carota segue l'ordine delle righe: K01, K02…
8. Ogni scheda si chiude con **✓ Completata**. L'app avvisa se manca qualcosa (altezze campione, foto del centro, scansione TLS…).
   Quando tutte le schede previste sono completate l'area risulta *completata*.

Il salvataggio è automatico a ogni tocco. Il numero sull'icona ⟳ indica le aree non ancora inviate.

## 4. Il cavallettamento veloce

Due modalità, anche nella stessa area:

**Pianta per pianta** (una riga per pianta, utile per il confronto con il LiDAR)
- un tocco sulla **specie** (restano quella e il tipo scelti finché non si cambiano); **＋ altra specie** aggiunge un tasto;
- il **diametro** sul tastierino e **＋ Registra**: tre tocchi per pianta;
- per un albero campione, prima di registrare toccare il riquadro **Altezza campione** e scrivere l'altezza;
- **↶ Annulla ultima** toglie l'ultima pianta; toccando una pianta fra le ultime o nell'elenco la si corregge
  (specie, tipo, diametro, altezza e, se serve, azimut, distanza, classe sociale, nota);
- i diametri sotto la soglia (7,5 cm) vengono rifiutati.

**Piedilista per classi** (il più rapido nei cedui e nei popolamenti fitti)
- scegliere il tipo (per esempio *Pollone*) e toccare la casella della specie e della classe: ogni tocco è una pianta;
- **− Togli una pianta** per correggere; classi di 5 cm (si può scegliere 1 o 2 cm prima di iniziare);
- le altezze degli alberi campione si scrivono sotto, in *Altezze campione aggiuntive* (specie, diametro esatto, altezza).

La riga dei totali mostra piante, area basimetrica a ettaro e altezze campione fatte su quelle richieste (5). In fondo alla scheda ci sono
N/ha, G/ha, diametro medio, altezza media e dominante e il volume provvisorio: servono a vedere subito un errore di battitura.
Durante il cavallettamento lo schermo resta acceso.

## 5. Invio dei dati e uso di più telefoni

- Con la rete i dati partono da soli; **⟳** li invia subito. Senza rete restano sul telefono: non cancellare i dati di Chrome e non disinstallare l'app prima dell'invio.
- **☁ Le mie aree sul foglio**: con il *codice squadra* (lo comunica il responsabile, si inserisce una volta) si scaricano su un altro telefono le proprie aree per completarle.
- Se la stessa area viene modificata su due telefoni, il foglio tiene la versione arrivata per prima e l'altro telefono mostra *superata ↻*: aprire l'area, **↻ Ricarica dal foglio** e ripetere le ultime modifiche.
- Dal *Riepilogo dei rilievi* si esporta un **backup JSON** del telefono: è anche il modo di consegnare i dati se la sincronizzazione non fosse disponibile.

## 6. Ricontrollo QA/QC (voce B.6)

Le aree da ricontrollare compaiono nell'elenco come **<codice>-QC** con l'etichetta *ricontrollo QA/QC*. Le apre la squadra indipendente:
servono solo la scheda dell'area e il cavallettamento. In ufficio diventano la scheda di tipo QA/QC della stessa ADS.

## 7. In ufficio: dai telefoni al progetto QGIS

1. Aprire il progetto della piattaforma in QGIS, poi *Plugin → Console Python → Mostra editor → Apri script* → `04_SCRIPT/importa_da_app.py` → **Esegui**.
   Lo script legge il foglio Google, aggiorna il GeoPackage (schede, alberi, necromassa, rinnovazione, carote, scansioni, foto, attività),
   poi rigenera cruscotto e mappa web. Si può rilanciare quando si vuole: non crea doppioni e non tocca ciò che non è cambiato.
2. *QFieldSync → Sincronizza*: QField riceve gli stati aggiornati dei punti.
3. Prima di ogni importazione viene salvata una copia del GeoPackage in `_copie_gpkg` (le ultime 10).

Valori sul telefono e nel cruscotto: stesse formule (curva h = a + b·ln d, volume provvisorio g·h·f). Con il piedilista per classi possono
differire di pochi decimi, perché in ufficio l'albero campione prende il suo diametro esatto al posto del centro della classe.

## 8. Amministratore

- Il tasto 🔑 con il **codice amministratore** apre impostazioni, parametri, utenti, backup.
- Il codice amministratore è proprio di ADS Rilievi (non è quello di NRL Rilievi) e lo conosce solo il responsabile: nell'app c'è soltanto
  la sua impronta, da cui non si risale al codice. Per cambiarlo: pagina *Nuovo codice amministratore ADS Rilievi.html* nella cartella
  `07_APP_CAMPO` della piattaforma, poi la nuova impronta va scritta in `app.js` (`ADMIN_HASH`).
- **📋 Archivio di progetto**: aree, schede e foto di tutti i rilevatori lette dal foglio. Serve il *token di lettura*
  (lo conserva il responsabile insieme allo script Google; non è scritto nell'app), da incollare in *Impostazioni → Archivio di progetto*.
- Soglia di cavallettamento, raggio, tolleranza dal punto e raggio dei sub-plot arrivano dal GeoPackage (tabella `parametri`);
  specie e squadre dalle tabelle `cod_specie` e `cod_squadre`.

## 9. Aggiornamenti

- **Punti cambiati** (ricollocati, riserve attivate, punti nuovi): in QGIS eseguire `04_SCRIPT/esporta_app.py`, poi caricare
  `07_APP_CAMPO/app/punti_pianificati.geojson` nel repository GitHub dell'app (*Add file → Upload files → Commit changes*).
  I telefoni lo ricevono alla prima apertura con rete.
- **Nuova versione dell'app**: caricare i file cambiati e aumentare il numero in `sw.js` (oggi `ads-rilievi-v2`: diventa `v3`, e così via): i telefoni si aggiornano alla prima apertura con rete.
- **Indirizzo del servizio Google**: sta solo in `config.js`.

## 10. Avvertenze

- **Centro dell'area**: il GPS del telefono non è sub-metrico. Con un ricevitore RTK/PPK collegato al telefono (posizione fornita ad Android) il tasto
  📡 Rileva registra già la posizione corretta; altrimenti scegliere il metodo e scrivere E, N, quota e precisione lette sul ricevitore.
- Il volume dell'app è provvisorio (fattore di forma per specie): i volumi definitivi si calcolano in ufficio.
- Le coordinate dei punti pianificati sono dentro il file pubblicato con l'app: chi conosce l'indirizzo può leggerle.
- Sul foglio Google chiunque conosca l'indirizzo del servizio potrebbe inviare righe (non leggerle): per chiudere anche questa porta
  compilare l'elenco `RILEVATORI_AMMESSI` nello script Google.
