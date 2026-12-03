---
title: Richieste, app *arr, Download e notifiche
summary: Collega Radarr, Sonarr, Lidarr e Readarr, imposta quote e approvazione delle richieste, segui i download e invia notifiche.
section: admin
audience: admin
keywords: richieste, requests, radarr, sonarr, lidarr, readarr, bazarr, arr, automazione media, quota, approvazione automatica, auto-approve, download, coda, calendario, cercati, wanted, notifiche, discord, slack, telegram, ntfy, gotify, pushover, email, smtp, webhook, overseerr, jellyseerr, blacklist, lista nera
related: requesting, admin-users, problem-with-a-title
order: 11
---

## 1. Collega le tue app *arr {#1-connect-your-arr-apps}

**Amministrazione → Impostazioni del server → Automazione media (*arr)**: aggiungi Radarr (film), Sonarr (serie), Lidarr (musica), Readarr (libri) o Bazarr (sottotitoli) con il suo URL e la chiave API, poi scegli il profilo di qualità e la cartella radice. Contrassegna un secondo Radarr o Sonarr come **4K** per le richieste in 4K. Le mappature dei percorsi traducono i percorsi dell'app *arr in quelli che vede {{product}}.

{{product}} assegna a ogni app *arr un webhook, così i download completati vengono importati e scansionati subito.

## 2. Attiva le richieste {#2-turn-on-requests}

**Amministrazione → Impostazioni del server → Richieste**:

- **Abilita le richieste** (deve essere attiva anche la funzionalità Scopri in **Studio di branding → Funzionalità**).
- **Quota predefinita**: quante richieste per tipo in quanti giorni, per gli utenti senza una quota propria.
- **I gestori delle richieste non hanno quota**, **Nessuna quota per i tipi approvati automaticamente**.
- **Approva automaticamente i titoli molto apprezzati**: approva le richieste di film e serie con almeno questa valutazione su TMDB.
- **Nascondi per impostazione predefinita in Scopri i titoli già presenti nella libreria**.

Film e serie richiedono una chiave API di TMDB. Chi può richiedere cosa, e di chi vengono approvate automaticamente le richieste, si imposta per ogni utente in **Amministrazione → Utenti** (vedi [Utenti e permessi](help:admin-users)).

## 3. Gestisci le richieste {#3-handle-requests}

La pagina **Richieste** elenca le richieste di tutti. Puoi **Approva** o **Rifiuta** (indicando un motivo), cambiare le stagioni o le **Impostazioni di download personalizzate**, usare le azioni in blocco e gestire la blacklist. Gli utenti con **Gestisci richieste** possono farlo senza essere amministratori. La pagina **Segnalazioni** contiene i problemi segnalati dalle persone.

## Pannello dei download {#downloads-dashboard}

**Amministrazione → Download** mostra lo stato di salute di ogni app *arr e le schede **Coda** (aggiornata ogni 10 secondi), **Calendario** e **Cercati**.

## Notifiche {#notifications}

**Amministrazione → Impostazioni del server → Notifiche**: aggiungi Discord, Slack, Telegram, ntfy, Gotify, Pushover, Email (SMTP) o un webhook JSON e scegli gli eventi: nuova richiesta, approvata, rifiutata, disponibile, non riuscita, commenti, nuova segnalazione, risolta e così via. Gli utenti ricevono le notifiche anche nella campanella in cima allo schermo.
