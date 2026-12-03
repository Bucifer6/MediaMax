---
title: Provider di metadati e Correggi abbinamento
summary: Configura TMDB e gli altri provider di metadati, scegli le fonti delle immagini e correggi gli abbinamenti sbagliati.
section: admin
audience: admin
keywords: metadati, metadata, tmdb, thetvdb, fanart.tv, theaudiodb, musicbrainz, audnexus, omdb, lrclib, open library, google books, artwork, immagini, locandine, poster, correggi abbinamento, fix match, abbinamento sbagliato, modifica metadati, blocca, lock, aggiorna metadati, ordine degli episodi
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
| Audnexus, Open Library, Google Books | Audiolibri, capitoli | Nessuna (Google Books facoltativa) |
| LRCLIB | Testi sincronizzati | Nessuna |
| OMDb | Valutazioni di IMDb, Rotten Tomatoes e Metacritic | Obbligatoria |

I provider vengono interrogati dall'alto verso il basso e riempiono solo i campi vuoti e non bloccati. **Prova** verifica una chiave. Una volta salvate, le chiavi non si possono più leggere, solo sovrascrivere. I provider che non richiedono una chiave sono attivi per impostazione predefinita.

**Sorgente artwork preferita** sceglie quale provider può sostituire le immagini scaricate, per ciascun tipo. I file di immagini locali e le immagini che hai caricato o bloccato non vengono mai sostituiti.

## Correggere un abbinamento sbagliato {#fixing-a-wrong-match}

1. Apri il titolo e scegli **Modifica metadati → Correggi abbinamento…** (solo amministratori).
2. Cerca nel provider e scegli la voce giusta.
3. {{product}} scarta il vecchio abbinamento e le immagini scaricate, poi recupera di nuovo tutto. I campi bloccati e le tue immagini restano.

Per i film, aggiungere l'anno al nome della cartella, oppure `[tmdbid-12345]`, evita in partenza la maggior parte degli abbinamenti sbagliati.

## Modificare a mano {#editing-by-hand}

**Modifica metadati** ti permette di cambiare titoli, trame, date e altro. I campi modificati vengono bloccati, così gli aggiornamenti non li sovrascrivono. **Carica immagine** sostituisce locandine e sfondi. **Aggiorna metadati** su un titolo, o **Aggiorna tutti i metadati** su una libreria (**Amministrazione → Librerie → Altro**), recupera di nuovo i dati.
