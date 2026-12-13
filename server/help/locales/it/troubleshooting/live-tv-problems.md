---
title: La TV in diretta non parte
summary: Canali che non si avviano, si bloccano, mostrano "Canale non disponibile", "Tutti i sintonizzatori sono in uso" o "Nessun segnale", o non hanno la guida.
section: troubleshooting
audience: everyone
keywords: tv in diretta, live tv, canale non disponibile, channel unavailable, non parte, non si riproduce, schermo nero, si blocca, freeze, iptv, xtream, connessioni, guida mancante, nessuna informazione, epg, sintonizzatore, tuner, riprova come hls, sintonizzatori in uso, tutti i sintonizzatori, nessun segnale, server occupato, conversione, decodifica la tv in diretta su questo dispositivo, hdhomerun
related: live-tv, admin-live-tv, admin-tv-guide
order: 8
---

## Per tutti {#for-everyone}

- **"Canale non disponibile"**: il canale potrebbe non essere in onda, oppure il provider potrebbe avere problemi. Prova un altro canale; se non funziona nessuno, avvisa l'amministratore.
- **"Tutti i sintonizzatori sono in uso"**: ogni sintonizzatore è occupato da una registrazione, da un'altra persona che guarda o da un'altra app. Ferma un altro canale o una registrazione, poi riprova. Se un altro sintonizzatore ha lo stesso canale, {{product}} lo usa da solo.
- **"Questo canale ora non ha segnale"**: il sintonizzatore in questo momento non riesce a ricevere il canale (segnale debole, maltempo, l'antenna, oppure un canale criptato). Prova un altro canale; se nessuno ha segnale, avvisa l'amministratore.
- **"Il server sta già convertendo altri flussi"**: il server sta già convertendo tutti i flussi che può. Riprova tra poco, oppure attiva **Decodifica la TV in diretta su questo dispositivo** (qui sotto), così questo dispositivo non ha bisogno di conversioni.
- **Riprova come HLS**: se un canale non funziona, il messaggio di errore offre **Riprova come HLS**, che chiede al server di reimpacchettare lo stream. Spesso risolve i canali che si bloccano o mostrano un'immagine nera nel browser.
- **Si blocca dopo un po'**: di solito dipende dalla connessione con il provider. Riprova tra un momento.
- **Troppe persone stanno guardando**: i provider IPTV e i sintonizzatori consentono un numero limitato di stream contemporanei. Se altri stanno guardando, un nuovo canale potrebbe non partire finché qualcuno non smette. Multiview usa una connessione per ogni riquadro.
- **Nessuna informazione nella guida**: il canale non è ancora abbinato a una guida. L'amministratore può sistemarlo.

### Decodifica la TV in diretta su questo dispositivo {#decode-on-device}

**Impostazioni → Riproduzione → Questo dispositivo → Decodifica la TV in diretta su questo dispositivo** (in un browser compare in modalità TV) riproduce i canali del sintonizzatore così come li invia, così il server non deve convertirli: i canali partono prima e al server resta spazio per gli altri. È attiva di default nelle app per Android e Fire TV, e disattivata su iPhone, iPad, Apple TV e nei browser delle TV Samsung, LG e Hisense, i cui lettori spesso non riescono a mostrare l'immagine del sintonizzatore così come arriva. Nei browser di Fire TV e Android TV parte attivata.

- **Disattivala** se i canali non partono, scattano o mostrano righe (sottili linee sulle immagini in movimento). Il server allora converte i canali del sintonizzatore per questo dispositivo.
- **Attivala** se i canali si vedono bene ma ci mettono un po' a partire, oppure se vedi spesso *Il server sta già convertendo altri flussi*.

I canali via internet (IPTV) non cambiano.

## Per gli amministratori {#for-admins}

1. **Prova la sorgente.** **Amministrazione → Sorgenti TV in diretta**: modifica la sorgente e premi **Prova** (Xtream mostra lo stato e la scadenza dell'account). Gli account scaduti sono la causa più comune.
2. **Controlla i limiti di connessione.** Imposta sulla sorgente il numero massimo di connessioni del provider, così {{product}} avvisa prima di superarlo. Il limite di un HDHomeRun è il suo numero di sintonizzatori, letto dal dispositivo a ogni aggiornamento.
3. **Aggiorna ora** sulla sorgente, se i canali sono cambiati.
4. **Leggi il log.** **Amministrazione → Attività e log → Log del server** mostra l'errore del provider (per esempio HTTP 403 o 509). Un canale che non parte lascia un avviso con il canale, la persona, il dispositivo e il motivo. Quando un HDHomeRun rifiuta un canale perché tutti i suoi sintonizzatori sono in uso, il log indica anche su cosa è sintonizzato ciascuno e a quale indirizzo invia il flusso, così puoi distinguere una registrazione o un'altra app da qualcuno che sta guardando.
5. **Nessun segnale**: un canale senza segnale su un HDHomeRun viene provato sugli altri sintonizzatori che lo hanno. Se non ha segnale da nessuna parte, controlla l'antenna o il cavo e ripeti la ricerca dei canali nell'app dell'HDHomeRun; i canali criptati non si possono riprodurre.
6. **Guida mancante**: **Amministrazione → Guida TV → Abbinamento della guida**, filtra per *Non abbinati* o *Guida mancante*. **Amministrazione → Canali** contrassegna i canali con un badge *Guida mancante*.
7. **Sintonizzatori in Docker**: il rilevamento di HDHomeRun e SAT>IP richiede la rete host, altrimenti aggiungi il sintonizzatore tramite il suo indirizzo.
