---
title: Titoli mancanti o abbinamenti sbagliati
summary: Perché un film, una serie o un album non compare, oppure mostra la locandina e la descrizione sbagliate.
section: troubleshooting
audience: everyone
keywords: mancante, non compare, non lo trovo, non trovo, locandina sbagliata, poster sbagliato, abbinamento sbagliato, film sbagliato, metadati, metadata, scansione, scan, libreria, nascosto, classificazione, episodi mancanti, duplicato
related: problem-with-a-title, admin-libraries, admin-metadata
order: 7
---

## Per tutti {#for-everyone}

- **Cercalo.** **Cerca** copre tutte le librerie che puoi vedere.
- **Potresti non avere accesso.** È il tuo amministratore a decidere quali librerie vedi, e una classificazione massima dei contenuti nasconde i titoli che la superano (e, se impostato, i titoli senza classificazione). Anche i profili Bambini hanno un limite di classificazione.
- **Potrebbe non essere ancora stato aggiunto.** I nuovi file compaiono dopo la scansione successiva. Se il tuo server accetta richieste, puoi richiederlo in **Scopri**.
- **Locandina o descrizione sbagliate?** [Avvisa il tuo amministratore](help:problem-with-a-title) così può correggere l'abbinamento.

## Per gli amministratori {#for-admins}

### Un titolo non compare {#a-title-doesn-t-appear}

1. Verifica che il file si trovi in una delle cartelle della libreria e che il server possa leggerlo (in Docker la cartella deve essere montata e l'utente del container deve avere il permesso di lettura).
2. Premi **Scansiona** sulla libreria in **Amministrazione → Librerie**.
3. Verifica che il nome segua lo schema previsto, per esempio `Movies/Title (Year)/Title (Year).mkv` e `Show (Year)/Season 01/Show - S01E01.mkv`. Le cartelle chiamate `Trailers`, `Extras`, `Featurettes` o `Samples` vengono trattate come contenuti extra, non come titoli.
4. Cerca eventuali errori di scansione in **Amministrazione → Attività e log → Log del server**.

### Abbinamento sbagliato {#wrong-match}

Apri il titolo, scegli **Modifica metadati → Correggi abbinamento…** e seleziona la voce giusta. Per evitare che succeda di nuovo, aggiungi l'anno al nome della cartella, oppure `[tmdbid-12345]`.

### Episodi nell'ordine sbagliato {#episodes-in-the-wrong-order}

Per le serie che usano la numerazione DVD o assoluta (comune negli anime), attiva TheTVDB in **Amministrazione → Impostazioni del server → Metadati**, poi apri la serie, scegli **Modifica metadati** e imposta **Ordine degli episodi** su *Ordine DVD* o *Ordine assoluto (anime)*.

Vedi [Librerie, scansione e nomi delle cartelle](help:admin-libraries) e [Provider di metadati e Correggi abbinamento](help:admin-metadata).
