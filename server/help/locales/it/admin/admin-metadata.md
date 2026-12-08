---
title: Provider di metadati e Correggi abbinamento
summary: Configura TMDB e gli altri provider di metadati, scegli le fonti delle immagini e correggi gli abbinamenti sbagliati.
section: admin
audience: admin
keywords: metadati, metadata, tmdb, thetvdb, fanart.tv, theaudiodb, musicbrainz, acoustid, listenbrainz, last.fm, riconoscimento dei brani, riconosci la musica, audnexus, omdb, lrclib, open library, google books, artwork, immagini, locandine, poster, correggi abbinamento, fix match, abbinamento sbagliato, modifica metadati, blocca, lock, aggiorna metadati, ordine degli episodi
related: admin-libraries, missing-items
order: 10
---

## Provider {#providers}

**TMDB** è la fonte principale per film e serie: aggiungi la sua chiave API in **Amministrazione → Impostazioni del server → Generale**. Gli altri provider si trovano in **Amministrazione → Impostazioni del server → Metadati**:

| Provider | Fornisce | Chiave |
|---|---|---|
| TheTVDB | Serie, incluso l'ordine degli episodi per messa in onda, DVD o assoluto | Obbligatoria |
| fanart.tv | Loghi, clear art, sfondi | Obbligatoria (gratuita) |
| TheAudioDB | Biografie e immagini degli artisti | Obbligatoria |
| MusicBrainz | Id di artisti e album, generi | Nessuna |
| AcoustID | Identifica i brani dal suono (**Identificazione musicale**, in fondo alla pagina) | Obbligatoria (gratuita) |
| ListenBrainz | Tag dei brani e artisti simili per il riconoscimento dei brani, finché MusicBrainz è attivo | Nessuna |
| Last.fm (tag) | Tag dei brani per il riconoscimento dei brani | La chiave API Last.fm in **Amministrazione → Impostazioni del server → Last.fm** |
| Audnexus, Open Library, Google Books | Audiolibri, capitoli | Nessuna (Google Books facoltativa) |
| LRCLIB | Testi sincronizzati | Nessuna |
| OMDb | Valutazioni di IMDb, Rotten Tomatoes e Metacritic | Obbligatoria |

I provider vengono interrogati dall'alto verso il basso e riempiono solo i campi vuoti e non bloccati. **Prova** verifica una chiave. Una volta salvate, le chiavi non si possono più leggere, solo sovrascrivere. I provider che non richiedono una chiave sono attivi per impostazione predefinita.

**Sorgente artwork preferita** sceglie quale provider può sostituire le immagini scaricate, per ciascun tipo. I file di immagini locali e le immagini che hai caricato o bloccato non vengono mai sostituiti.

## Riconoscimento dei brani {#song-recognition}

Il **Riconoscimento dei brani** mantiene radio, mix, **Il tuo DJ** e **Fatto per te** nel genere di musica giusto. Si trova in **Amministrazione → Impostazioni del server → Metadati → Identificazione musicale** ed è attivo per impostazione predefinita. Ogni 12 ore, o quando premi **Riconosci ora**, cerca i brani online:

- **MusicBrainz**: i generi e i tag di ogni brano, tramite il suo id di registrazione MusicBrainz o, se manca, con una ricerca rigorosa per artista e titolo. Solo finché il provider MusicBrainz è attivo.
- **ListenBrainz**: i tag dei brani che hanno già un id di registrazione MusicBrainz nella tua libreria (un brano trovato solo con la ricerca su MusicBrainz non ne riceve), più gli artisti simili. Solo finché il provider MusicBrainz è attivo.
- **Last.fm**: i tag principali di ogni brano, per artista e titolo. Solo quando è impostata una chiave API Last.fm in **Amministrazione → Impostazioni del server → Last.fm**.
- **AcoustID**: i brani senza id di registrazione MusicBrainz vengono prima identificati dal suono, solo quando AcoustID ha una chiave e **Identifica automaticamente le tracce senza tag** è attivo. Un brano che ha già i tag artista e titolo riceve solo l'id (per abbinamenti con punteggio 0,9 o superiore) e mantiene il suo titolo; i brani senza tag vengono identificati come prima.

Viene inviata solo l'identità dei brani: impronte audio, id MusicBrainz, artista e titolo. Niente sui tuoi utenti, su cosa ascoltano o su cosa gli piace.

I generi mostrati nella libreria non cambiano mai e i file non vengono mai modificati: ciò che viene trovato guida solo radio, mix, Il tuo DJ e Fatto per te. Se hai modificato i generi di un brano in **Modifica metadati**, cosa che li blocca, per quel brano contano solo quei generi e i tag natalizi trovati online vengono ignorati; segnalalo tu con **Musica natalizia** nella finestra di modifica.

I contatori mostrano le tue tracce, quante sono identificate, quante hanno generi propri da questi servizi, quanti artisti sono collegati ad artisti simili, quanti brani hanno il suono misurato, quanti hanno uno stile appreso dal suono e la **precisione dell'apprendimento**, cioè quanto spesso ha avuto ragione su brani che non aveva visto, su tutte le sue previsioni (*non ancora* prima della prima esecuzione). Non è la soglia dell'85 % qui sotto, valutata solo sulle previsioni sicure, quindi un apprendimento affidabile può mostrare un numero più basso. Disattivando **Riconosci i brani online** si fermano tutte queste ricerche. L'attività **Identifica i brani senza tag** e l'identificazione dopo ogni scansione seguono solo **Identifica automaticamente le tracce senza tag**, non questo interruttore.

**Suono e stili appresi.** L'attività **Analizza la musica per la modalità DJ** (ogni 6 ore) misura anche come suona ogni brano e, da questo, impara lo stile dei brani senza tag di genere utili, ad esempio senza tag o solo con il genere dell'album. Dopo un aggiornamento misura i brani già presenti in background, qualche migliaio per esecuzione, quindi una libreria grande richiede più esecuzioni. Tutto avviene sul tuo server e non viene inviato nulla da nessuna parte. Gli stili appresi riempiono solo i vuoti: non sostituiscono mai i generi propri del brano quando differiscono da quelli del suo album (un genere che si limita a ripetere quello dell'album conta come quello dell'album), i suoi tag online o i generi che hai modificato. Finché l'apprendimento non si è dimostrato affidabile, aggiunge stili solo ai brani che non ricevono alcun genere dall'album o dall'artista. Supera i generi che il brano eredita soltanto dall'album o dall'artista solo quando si è dimostrato affidabile su brani che non aveva visto: le sue previsioni sicure sono giuste almeno l'85 % delle volte, e lo sono anche le previsioni sicure che contraddicono l'album o l'artista del brano.

## Correggere un abbinamento sbagliato {#fixing-a-wrong-match}

1. Apri il titolo e scegli **Modifica metadati → Correggi abbinamento…** (solo amministratori).
2. Cerca nel provider e scegli la voce giusta.
3. {{product}} scarta il vecchio abbinamento e le immagini scaricate, poi recupera di nuovo tutto. I campi bloccati e le tue immagini restano.

Per i film, aggiungere l'anno al nome della cartella, oppure `[tmdbid-12345]`, evita in partenza la maggior parte degli abbinamenti sbagliati.

## Modificare a mano {#editing-by-hand}

**Modifica metadati** ti permette di cambiare titoli, trame, date e altro. I campi modificati vengono bloccati, così gli aggiornamenti non li sovrascrivono. **Carica immagine** sostituisce locandine e sfondi. **Aggiorna metadati** su un titolo, o **Aggiorna tutti i metadati** su una libreria (**Amministrazione → Librerie → Altro**), recupera di nuovo i dati.
