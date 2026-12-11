---
title: Sorgenti TV in diretta e sintonizzatori
summary: Aggiungi sorgenti Xtream Codes, M3U, HDHomeRun, TVHeadend, SAT>IP ed Enigma2 e configura le registrazioni.
section: admin
audience: admin
keywords: tv in diretta, live tv, iptv, xtream codes, m3u, playlist, hdhomerun, tvheadend, sat>ip, enigma2, sintonizzatore, tuner, connessioni, catch-up, vod, serie, restream, dvr, registrazioni, margine, padding, comskip, canali
related: admin-tv-guide, live-tv-problems, recordings
order: 8
---

Aggiungi le sorgenti in **Amministrazione → Sorgenti TV in diretta → Aggiungi sorgente**.

| Sorgente | Note |
|---|---|
| **Xtream Codes** | Inserisci URL del portale, nome utente e password e premi **Prova** per vedere stato dell'account, scadenza e conteggi. Importa i canali in diretta e crea le librerie *Film* e *Serie TV* dal catalogo del provider. |
| **Playlist M3U** | Qualsiasi URL M3U o M3U8. Vengono letti gli attributi `url-tvg`, `tvg-*` e `catchup-source`. |
| **HDHomeRun** | Trovato automaticamente sulla rete locale, oppure aggiungilo tramite indirizzo. |
| **TVHeadend** | Canali, guida e registrazioni da un server TVHeadend. |
| **SAT>IP** | Sintonizzatori satellitari e via cavo che supportano SAT>IP. |
| **Enigma2** | Ricevitori con OpenWebif (VU+, Dreambox…). |

## Buono a sapersi {#good-to-know}

- **Restreaming**: gli stream passano dal server, che nasconde le credenziali del tuo provider e condivide tra gli spettatori una sola connessione a monte per canale.
- **Limiti di connessione**: imposta sulla sorgente il numero massimo di connessioni del provider; {{product}} avvisa prima che venga superato.
- Il **Catch-up** è attivo sui canali che lo supportano.
- Ogni sorgente ha **Aggiorna ora** e si aggiorna anche secondo una propria pianificazione.
- **Amministrazione → Canali** ti permette di rinumerare, rinominare e nascondere i canali e mostra un badge **Guida mancante** dove non ci sono dati della guida.

## Registrazioni (DVR) {#recordings-dvr}

**Amministrazione → Impostazioni del server → DVR**:

- **Cartella delle registrazioni** (tienila su un disco con molto spazio).
- **Margine iniziale predefinito** e **Margine finale predefinito** in minuti.
- **Rileva pubblicità**: esegue comskip sulle registrazioni terminate e aggiunge i marcatori *Salta pubblicità* (comskip deve essere installato).

Gli utenti hanno anche bisogno del permesso **Registrazione DVR** (**Amministrazione → Utenti**). Solo chi lo ha vede la libreria **Recordings**; i profili per bambini dei loro account vedono le registrazioni entro il loro limite di classificazione.

Se il server si riavvia durante una registrazione, quando torna attivo continua a registrare in una seconda parte e unisce le parti in un unico file al termine del programma. La registrazione indica poi per quanto tempo è stata interrotta. Se le parti non possono essere unite, non viene eliminato nulla: la parte aggiuntiva viene conservata accanto alla registrazione, elencata insieme a essa ed eliminata quando elimini la registrazione.

## Docker e sintonizzatori {#docker-and-tuners}

Il rilevamento di HDHomeRun e SAT>IP usa il broadcast sulla rete locale, che non attraversa la rete bridge predefinita di Docker. Usa la rete host oppure aggiungi il sintonizzatore tramite indirizzo. Passo successivo: configura la [guida TV](help:admin-tv-guide).
