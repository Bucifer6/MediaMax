---
title: Porta le tue playlist da Spotify, Tidal, YouTube e altri
summary: Importa le tue playlist da Spotify, Tidal, YouTube / YouTube Music, Deezer, Plex o da un file di esportazione, guarda cosa è stato trovato nella tua libreria e aggiornale in seguito.
section: watching
audience: everyone
keywords: playlist, importare, trasferire, spostare, spotify, tidal, youtube, youtube music, deezer, plex, brani piaciuti, csv, m3u, xspf, exportify, tunemymusic, soundiiz, takeout, brani mancanti, da controllare
related: music, my-list, admin-import
order: 17
---

**Playlist → Importa playlist** porta le tue playlist da un altro servizio musicale in {{product}}. Ogni brano viene cercato tra i brani delle librerie a cui hai accesso, e le corrispondenze diventano una normale playlist di {{product}} nell’ordine originale. I brani che il server non ha vengono saltati ed elencati per te. Sull’altro servizio non cambia nulla.

La pagina non è disponibile nei profili per bambini, e non lo è per nessuno se l’amministratore l’ha disattivata.

## Come iniziare {#ways-in}

Scegli dove si trovano le tue playlist:

- **Spotify**, **Tidal**, **YouTube / YouTube Music** e **Plex**: accedi e spunta le playlist che vuoi. Spotify e Tidal aprono la loro pagina di accesso. YouTube mostra un codice da inserire su google.com/device. Plex mostra un codice per la sua pagina di accesso. Se un servizio è disattivato, chiedi all’amministratore di configurarlo.
- **Link Deezer o YouTube**: incolla il link di una playlist **pubblica** (una playlist di YouTube può essere anche non in elenco). Una playlist Deezer privata va prima resa pubblica.
- **File di esportazione**: carica un file quando non puoi accedere. Sono riconosciuti: i dati dell’account Spotify (i `.json` delle playlist e `YourLibrary.json` per i brani che ti piacciono), i CSV di Exportify, TuneMyMusic o Soundiiz, un CSV di playlist YouTube di Google Takeout, qualsiasi CSV con colonne artista e titolo, e playlist M3U, M3U8, XSPF o JSPF.

Limiti: 25 MB e 500 playlist per file (la pagina avvisa se un file ne conteneva di più), 50 playlist per importazione e 10.000 brani per playlist (il risultato avvisa se una playlist era più lunga). I brani di un file di Google Takeout vengono cercati su YouTube durante l’importazione, quindi uno lungo può richiedere qualche minuto. Senza una chiave API di Google si cercano al massimo 2.500 video per playlist (circa 10 minuti; il risultato avvisa se una playlist è stata tagliata): una chiave API di Google impostata dall’amministratore del server toglie questo limite e rende le ricerche molto più veloci.

**Brani che ti piacciono** compare per primo nell’elenco quando accedi con Spotify, Tidal o YouTube, e si importa come qualsiasi playlist. Diventa una playlist chiamata *Brani che ti piacciono (Spotify)* (o Tidal, YouTube), per non confonderla con i tuoi Brani che ti piacciono. Plex non ha un elenco simile.

## Spotify: solo playlist tue o in collaborazione {#spotify-limits}

Dal 2026 Spotify consente a {{product}} di leggere solo le playlist che **possiedi o a cui collabori**. Le playlist di altri che segui, e quelle di Spotify, risultano *Non leggibile*. Per portarne una, copia i suoi brani in una tua playlist su Spotify, oppure esportala con TuneMyMusic o Exportify e carica il file. Se Spotify non condivide i tuoi brani piaciuti, scarica i dati dell’account da Spotify (Account → Impostazioni sulla privacy) e carica `YourLibrary.json`.

## Cosa significano i risultati {#results}

Per ogni playlist vedi quanti brani sono stati trovati, poi:

- **Apri la playlist**: la nuova playlist.
- **Non nella tua libreria**: i brani saltati, con artista e album. Si cercano solo nelle librerie a cui hai accesso.
- **Da controllare**: brani aggiunti, ma senza una corrispondenza certa, quindi dagli un’occhiata. La nota sotto ciascuno ne spiega il motivo:
  - *Un'altra versione (live, remix, …) di questo brano*: la libreria ha solo un’altra versione.
  - *Corrispondono solo alcuni artisti*.
  - *Il titolo corrisponde solo in parte*.
  - *Da un altro album, senza una durata che lo confermi*.
  - *La durata differisce di più di 10 secondi*.
  - *Corrisponde più di una copia di questo brano*: ne è stata scelta una.
- **Scarica l'elenco (CSV)**: gli elenchi completi, ad esempio per vedere cosa aggiungere alla libreria. Gli elenchi lunghi vengono troncati sullo schermo.

I risultati restano ad aspettarti finché non li chiudi, quindi puoi lasciare la pagina mentre l’importazione procede.

## Importare di nuovo {#re-import}

Puoi ripetere la stessa importazione quando vuoi, ad esempio dopo che la libreria ha ricevuto nuova musica:

- Vengono aggiunti solo i brani nuovi all’origine, in fondo alla playlist. Si aggiungono anche quelli che mancavano l’ultima volta e ora sono nella libreria.
- I brani che hai tolto dalla playlist di {{product}} non tornano.
- L’ordine e il nome della playlist restano come li hai lasciati. I brani tolti all’origine non vengono tolti qui.
- Se hai eliminato la playlist, ne viene creata una nuova.
- Ogni tipo di origine è separato: un accesso a Spotify e un file Spotify della stessa playlist creano due playlist.

## La tua privacy {#privacy}

Gli accessi restano solo nella memoria del server durante l’importazione (al massimo 30 minuti) e non vengono mai salvati. {{product}} legge soltanto le tue playlist (e i brani piaciuti), nient’altro del tuo account.

## Problemi di accesso {#trouble}

Avvia l’accesso e completalo nello stesso browser, all’indirizzo abituale del server. Se ti dice che è terminato o scaduto, ricomincia.
