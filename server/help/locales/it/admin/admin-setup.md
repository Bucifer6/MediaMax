---
title: Prima configurazione
summary: Cosa fa la procedura guidata di configurazione e cosa configurare dopo.
section: admin
audience: admin
keywords: configurazione, setup, procedura guidata, wizard, installazione, install, primo avvio, account amministratore, nome del server, url pubblico, public url, tmdb, primi passi, per iniziare
related: admin-libraries, admin-users, admin-network
order: 1
---

La prima volta che apri un nuovo server, la procedura guidata di configurazione ti chiede:

1. **Nome del server**: mostrato in ogni app. Puoi cambiarlo in seguito in **Amministrazione → Studio di branding**.
2. **Crea il tuo account amministratore**: questo account gestisce il server, gli utenti e il branding. Usa una password sicura; gli amministratori ne hanno sempre bisogno.
3. **Aggiungi la tua prima libreria**: una cartella di film, serie, musica o foto (vedi [Librerie, scansione e nomi delle cartelle](help:admin-libraries)).
4. **TV in diretta e IPTV**: facoltativo; scegli **Salta per ora** se non ti serve.

Aperto dal suo indirizzo nella rete di casa, non chiede altro. Aperto in altro modo (dal suo dominio tramite un proxy inverso, o da fuori della tua rete), il passaggio dell'account amministratore chiede anche un **codice di configurazione** monouso: Vibe lo scrive nel suo registro all'avvio e lo conserva in `setup-code.txt` nella sua cartella dei dati finché il server non è configurato. Così nessun altro può impossessarsi di un server nuovo prima di te.

## Passi successivi {#next-steps}

| Cosa fare | Dove |
|---|---|
| Aggiungi una chiave API di TMDB per poster, trame e cast (gratuita per uso personale) | **Amministrazione → Impostazioni del server → Generale** |
| Imposta l'**URL pubblico** se le persone si collegheranno da fuori | **Amministrazione → Impostazioni del server → Generale** |
| Decidi come le persone raggiungono il server (direttamente, tramite il tuo proxy o con l'HTTPS integrato) | **Amministrazione → Rete e HTTPS** ([guida](help:admin-network)) |
| Attiva la transcodifica hardware | **Amministrazione → Impostazioni del server → Transcodifica** ([guida](help:admin-transcoding)) |
| Invita famiglia e amici | **Amministrazione → Inviti** ([guida](help:admin-users)) |
| Personalizzalo: logo, colori, righe della home | **Amministrazione → Studio di branding** ([guida](help:admin-branding)) |
| Pianifica i backup | **Amministrazione → Backup** ([guida](help:admin-backups)) |

## Il pannello di amministrazione {#the-admin-dashboard}

**Amministrazione → Panoramica** mostra chi sta guardando in questo momento (con il metodo di riproduzione e il motivo di un'eventuale transcodifica), i conteggi delle librerie, lo spazio su disco e l'attività recente. Ogni stream mostra la banda che usa e la velocità di connessione dello spettatore, misurata da quanto velocemente scarica il suo video, con un avviso quando la connessione è appena più veloce dello stream; seleziona un titolo per aprirlo. **Banda** mostra cosa sta trasmettendo ora il server, diviso tra rete di casa e spettatori remoti, con un grafico delle ultime 24 ore (o una tabella: **Mostra come tabella**). Trovi tutto anche in **Amministrazione → Attività e log**.
