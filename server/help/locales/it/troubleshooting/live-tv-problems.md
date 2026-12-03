---
title: La TV in diretta non parte
summary: Canali che non si avviano, si bloccano, mostrano "Canale non disponibile" o non hanno la guida.
section: troubleshooting
audience: everyone
keywords: tv in diretta, live tv, canale non disponibile, channel unavailable, non parte, non si riproduce, schermo nero, si blocca, freeze, iptv, xtream, connessioni, guida mancante, nessuna informazione, epg, sintonizzatore, tuner, riprova come hls
related: live-tv, admin-live-tv, admin-tv-guide
order: 8
---

## Per tutti {#for-everyone}

- **"Canale non disponibile"**: il canale potrebbe non essere in onda, oppure il provider potrebbe avere problemi. Prova un altro canale; se non funziona nessuno, avvisa l'amministratore.
- **Riprova come HLS**: se un canale non funziona, il messaggio di errore offre **Riprova come HLS**, che chiede al server di reimpacchettare lo stream. Spesso risolve i canali che si bloccano o mostrano un'immagine nera nel browser.
- **Si blocca dopo un po'**: di solito dipende dalla connessione con il provider. Riprova tra un momento.
- **Troppe persone stanno guardando**: i provider IPTV e i sintonizzatori consentono un numero limitato di stream contemporanei. Se altri stanno guardando, un nuovo canale potrebbe non partire finché qualcuno non smette. Multiview usa una connessione per ogni riquadro.
- **Nessuna informazione nella guida**: il canale non è ancora abbinato a una guida. L'amministratore può sistemarlo.

## Per gli amministratori {#for-admins}

1. **Prova la sorgente.** **Amministrazione → Sorgenti TV in diretta**: modifica la sorgente e premi **Prova** (Xtream mostra lo stato e la scadenza dell'account). Gli account scaduti sono la causa più comune.
2. **Controlla i limiti di connessione.** Imposta sulla sorgente il numero massimo di connessioni del provider, così {{product}} avvisa prima di superarlo.
3. **Aggiorna ora** sulla sorgente, se i canali sono cambiati.
4. **Leggi il log.** **Amministrazione → Attività e log → Log del server** mostra l'errore del provider (per esempio HTTP 403 o 509).
5. **Guida mancante**: **Amministrazione → Guida TV → Abbinamento della guida**, filtra per *Non abbinati* o *Guida mancante*. **Amministrazione → Canali** contrassegna i canali con un badge *Guida mancante*.
6. **Sintonizzatori in Docker**: il rilevamento di HDHomeRun e SAT>IP richiede la rete host, altrimenti aggiungi il sintonizzatore tramite il suo indirizzo.
