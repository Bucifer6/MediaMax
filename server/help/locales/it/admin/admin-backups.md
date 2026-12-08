---
title: Backup e trasferimento su un altro server
summary: Esegui il backup del server con una pianificazione, ripristina un backup e passa a un nuovo hardware.
section: admin
audience: admin
keywords: backup, ripristino, restore, pianificazione, cartella dati, spostare, trasferire, migrare, migrazione, nuovo server, disaster recovery, configurazione, config
related: admin-updates, admin-storage
order: 14
---

## Cosa contiene un backup {#what-a-backup-contains}

Un backup è un unico file `.tar.gz` con una copia coerente del database (utenti, cronologia di visione, impostazioni, librerie) più artwork, branding, avatar, sottotitoli e plugin. I tuoi contenuti multimediali, le cache e le registrazioni **non** sono inclusi.

## Creare i backup {#making-backups}

**Amministrazione → Backup**:

- **Esegui backup ora**, oppure imposta **Backup automatici**: **Esegui il backup ogni (giorni)** e **Mantieni i più recenti** (quelli più vecchi vengono eliminati).
- **Scarica** qualsiasi backup per conservarne una copia altrove.

I backup vengono salvati nella cartella `backups` all'interno della cartella dati. Copia regolarmente quella cartella fuori dalla macchina (un altro disco, un'attività di snapshot del NAS, un cloud storage): un backup sullo stesso disco non serve a nulla se il disco si guasta.

| Installazione | Cartella dati |
|---|---|
| Docker / NAS | quella che hai mappato su `/config` |
| Windows | `C:\ProgramData\Vibe` |
| Servizio Linux | `/var/lib/vibe` |

Il database è `vibe.db` nella cartella dati. L'aggiornamento da un'installazione precedente al cambio di nome in Vibe sposta
`C:\ProgramData\Kinora` (o `\MediaMax`) in `C:\ProgramData\Vibe` e rinomina `mediamax.db` in `vibe.db`
automaticamente; non c'è bisogno di rinominare o spostare nulla a mano. I backup creati prima del cambio di nome si ripristinano normalmente.

Su Windows solo SYSTEM, gli amministratori e l'account con cui viene eseguito {{product}} possono aprire la cartella dati:
con l'app nell'area di notifica, l'account Windows che ha eseguito l'installazione; con il servizio in background, SYSTEM o
il suo account di servizio. Gli altri utenti Windows del PC non possono leggere lì il database né i suoi backup; usa
**Scarica** per tenerne una copia altrove.

## Ripristino {#restoring}

1. In **Amministrazione → Backup**, scegli **Ripristina** su un backup, oppure **Ripristina da file** per caricarne uno.
2. Riavvia il server quando richiesto. Il ripristino viene applicato all'avvio e viene conservato un backup *Prima del ripristino* di ciò che è stato sostituito.

## Passare a un'altra macchina {#moving-to-another-machine}

1. Crea e scarica un backup.
2. Installa {{product}} sulla nuova macchina e aprilo.
3. Ripristina lì il backup e riavvia.
4. Se sulla nuova macchina i tuoi contenuti si trovano in percorsi diversi, modifica le cartelle di ogni libreria in **Amministrazione → Librerie**.
