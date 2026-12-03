---
title: Archiviazione e spin-down dei dischi
summary: Lascia dormire i dischi rigidi del NAS quando nessuno sta guardando e tieni i file del server su un SSD.
section: admin
audience: admin
keywords: archiviazione, storage, dischi, nas, spin down, sospensione, standby, hdparm, smartctl, finestra di manutenzione, modalità rispettosa dei dischi, inotify, polling, ssd, unraid, synology, truenas
related: admin-libraries, admin-backups
order: 13
---

**Amministrazione → Archiviazione e dischi** aiuta i dischi rigidi di un NAS a restare in sospensione quando nessuno sta guardando.

## 1. Tieni i file di {{product}} su un SSD {#1-keep-product-s-own-files-on-an-ssd}

La cartella dei dati (database, cache delle immagini, miniature, anteprime di scorrimento, sottotitoli, backup) e la cartella di transcodifica vengono scritte continuamente. Mettile su un SSD o su un pool di cache, non sui dischi multimediali.

- **Synology**: mappa `/config` (e la cartella di transcodifica) su un volume SSD.
- **Unraid**: usa `/mnt/cache/appdata/vibe` per una nuova installazione, non `/mnt/user/appdata`. Mantieni la mappatura della cartella esistente quando aggiorni.
- **TrueNAS SCALE**: metti i dataset di configurazione e di transcodifica su un pool SSD.

## 2. Rilevare i nuovi file {#2-detecting-new-files}

**Rileva nuovi file** usa le notifiche di modifica, che non risvegliano mai un disco in sospensione. Scegli il polling solo per le condivisioni di rete le cui modifiche non vengono segnalate, e mantieni l'intervallo lungo (**Polling ogni (minuti)**, almeno 60).

## 3. Modalità rispettosa dei dischi {#3-disk-friendly-mode}

Attiva **Usa i dischi multimediali solo nella finestra di manutenzione** e imposta **Inizio finestra** e **Fine finestra** (per esempio 02:00–05:00, ora del server). Scansioni pianificate, generazione di miniature e anteprime, rilevamento delle sigle, analisi DJ e rilevamento HDR attendono quindi la finestra. Riproduzione, scansioni manuali e scansioni causate da vere modifiche ai file non vengono mai rimandate.

**Approfitta dei dischi attivi** (attivo per impostazione predefinita) esegue il lavoro in attesa di un disco mentre è comunque in rotazione, per esempio perché qualcuno sta guardando qualcosa da quel disco.

## 4. Stato dei dischi (Linux, facoltativo) {#4-disk-state-linux-optional}

**Controlla se i dischi sono in standby (Linux)** interroga `hdparm` o `smartctl` senza risvegliare il disco. In Docker serve l'accesso ai dispositivi dei dischi. Senza questi strumenti i dischi risultano *Inattivo* o *Sconosciuto*; non si rompe nulla.

La scheda **Librerie e dischi** mostra i dischi di ogni libreria e il loro stato (*Attivo*, *Inattivo*, *Standby (in sospensione)* o *Sconosciuto*).
