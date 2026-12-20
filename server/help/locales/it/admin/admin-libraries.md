---
title: Librerie, scansione e nomi delle cartelle
summary: Aggiungi librerie, dai alle cartelle nomi che permettano abbinamenti corretti e controlla la scansione.
section: admin
audience: admin
keywords: libreria, librerie, aggiungi libreria, cartella, condivisione di rete, network share, nas, smb, unc, unità di rete, mapped drive, scansione, scan, nuova scansione, rescan, nomi, nomi dei file, film, serie tv, musica, audiolibri, foto, video personali, video musicali, nfo, artwork, immagini, extra, trailer, edizioni, aggiorna metadati
related: admin-metadata, missing-items, admin-storage
order: 2
---

## Aggiungere una libreria {#adding-a-library}

1. **Amministrazione → Librerie → Aggiungi libreria**.
2. Scegli il tipo: **Film**, **Serie TV**, **Musica**, **Audiolibri**, **Foto**, **Video personali** o **Video musicali**.
3. Dalle un nome e aggiungi una o più **Cartelle**. Il server deve poterle leggere (in Docker, le cartelle devono essere montate nel container).
4. Lascia attivo **Recupera metadati online** per ottenere locandine, trame e cast.

### Condivisioni di rete (NAS, un altro PC) {#network-shares-nas-another-pc}

Su Windows, aggiungi una condivisione tramite il suo percorso di rete: scrivi `\\nas\media\Movies` nella casella della cartella e premi Invio, oppure in
**Sfoglia** scrivilo in alto e premi **Vai**. **Sfoglia** elenca anche le unità di rete mappate su questo PC
(`Z: \\nas\media`) e le aggiunge tramite il loro percorso di rete, perché le lettere di unità appartengono a un singolo accesso a Windows.

{{product}} apre le condivisioni con l'account Windows con cui è in esecuzione:

- **App nell'area di notifica:** il tuo account, con le password che Windows ha salvato per te.
- **Servizio in background:** SYSTEM per impostazione predefinita, che la maggior parte delle condivisioni NAS rifiuta. Esegui di nuovo l'installazione, mantieni **As a background
  service** e nella pagina **Service account** inserisci un account Windows che riesca ad aprire la condivisione in Esplora file
  (un amministratore, così Amministrazione → Aggiornamenti può ancora installare gli aggiornamenti). Accedi una volta alla condivisione con quell'account e
  spunta *Memorizza credenziali*, oppure usa lo stesso nome utente e la stessa password sul NAS.

Ogni libreria ha **Scansiona** (cerca file nuovi e modificati) e, sotto **Altro**, **Modifica**, **Aggiorna tutti i metadati** ed **Elimina**. Usa le frecce per cambiare l'ordine nella barra laterale. Eliminare una libreria non elimina mai i tuoi file.

## Dare un nome a cartelle e file {#naming-folders-and-files}

{{product}} comprende le convenzioni di denominazione usate da Plex, Jellyfin, Emby e Kodi.

**Film** — una cartella per ogni film:

```
Movies/The Matrix (1999)/The Matrix (1999).mkv
Movies/Blade Runner (1982)/Blade Runner (1982) - Director's Cut.mkv
Movies/Heat (1995) [tmdbid-949]/Heat.mkv
```

L'anno è la cosa più importante. `{edition-Extended}` o parole come *Director's Cut* indicano un'edizione. `[tmdbid-…]` o un id IMDb (`tt0133093`) forzano l'abbinamento.

**Serie TV** — una cartella per ogni serie, con le stagioni all'interno:

```
TV Shows/Breaking Bad (2008)/Season 01/Breaking Bad - S01E01 - Pilot.mkv
TV Shows/Breaking Bad (2008)/Specials/Breaking Bad - S00E01.mkv
```

**Musica** — `Artist/Album/01 - Track.flac`. I tag all'interno dei file (artista, album, numero di traccia) hanno la precedenza.

**Video musicali** — `Artist - Title (Year).mp4` oppure `Artist/Title.mp4`. Viene usato prima un `.nfo` in stile Kodi (`<musicvideo>`) con lo stesso nome del video (titolo, artista, album, anno, genere, trama), poi i tag del file, infine il nome del file. `Name-thumb.jpg` o `Name.jpg` accanto al video ne è l'immagine. Un video il cui artista (o id artista MusicBrainz nel `.nfo`) corrisponde a un artista di una libreria musicale compare nella pagina di quell'artista, e un brano con lo stesso artista e titolo offre **Guarda il video musicale**. La libreria si può ordinare per artista, e la Home può mostrare **Video musicali aggiunti di recente** (**Amministrazione → Studio di branding → Righe della Home**).

**Extra** — le cartelle chiamate `Trailers`, `Featurettes`, `Behind The Scenes`, `Deleted Scenes`, `Interviews` o `Extras` accanto al video vengono mostrate come extra, non come titoli separati.

## Metadati locali {#local-metadata}

I file `.nfo`, `poster.jpg`, `folder.jpg`, `fanart.jpg`, i tag incorporati e i testi `.lrc` accanto ai tuoi contenuti vengono usati per primi. Le librerie con **Recupera metadati online** disattivato mostrano un badge *Metadati locali*.

I campi di un `.nfo` prevalgono sui metadati online, e i provider non li toccano (un campo bloccato prevale su entrambi). NFO e immagini aggiunti dopo vengono letti alla scansione successiva, o subito con **Aggiorna metadati** sul titolo, che rilegge la sua cartella prima di andare online.

**Sigle e video di sfondo**: un `theme.mp3` (o una cartella `theme-music`) nella cartella di un film o di una serie suona a basso volume nella sua pagina, e i video di una cartella `backdrops` scorrono senza audio dietro di essa. Ogni spettatore può disattivarli in **Impostazioni → Schermo**.

## Quando avvengono le scansioni {#when-scans-happen}

- I nuovi file vengono rilevati automaticamente quando la cartella cambia (sulle condivisioni di rete potrebbe servire il polling: vedi **Amministrazione → Archiviazione e dischi**).
- Una scansione completa viene eseguita ogni **Intervallo di scansione libreria** (**Amministrazione → Impostazioni del server → Generale**, predefinito 360 minuti).
- Premi **Scansiona** per eseguire subito una scansione.

### "Files skipped: unsupported character set" {#files-skipped-unsupported-character-set}

I file il cui nome non è UTF-8 valido vengono saltati, perché romperebbero i link di riproduzione e l'abbinamento dei sottotitoli. Di solito succede con file copiati da un vecchio PC Windows o da una condivisione Samba che usava un set di caratteri obsoleto (come Windows-1252 o Shift-JIS). La libreria mostra quanti file sono stati saltati e li elenca (i caratteri illeggibili appaiono come `\xNN`); il log del server contiene un avviso per ciascuno. Rinominali, per esempio con `convmv -f cp1252 -t utf8 -r --notest <folder>`, poi premi **Scansiona**.

Manca qualcosa o è stato abbinato male? Vedi [Titoli mancanti o abbinamenti sbagliati](help:missing-items).
