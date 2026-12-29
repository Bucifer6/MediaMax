---
title: Aggiornare {{product}} e ottenere assistenza
summary: Come aggiornare il server su Docker, Windows e Linux e come raccogliere la diagnostica per una segnalazione di bug.
section: admin
audience: admin
keywords: aggiornamento, aggiornare, update, upgrade, versione, aggiorna ora, aggiornamenti automatici, installa automaticamente gli aggiornamenti, richiesta di autorizzazione, uac, controlla aggiornamenti, github, docker pull, release, nuova versione, pre-release, diagnostica, log, segnalazione bug, bug report, assistenza, supporto, zip
related: admin-backups, admin-setup
order: 17
---

Stai usando la versione **{{version}}**. La versione è indicata in **Amministrazione → Panoramica**.

## Trovare nuove versioni {#finding-new-versions}

{{product}} cerca una nuova release su GitHub ogni 12 ore. Quando ce n'è una, **Amministrazione → Panoramica** mostra un banner
e **Amministrazione → Aggiornamenti** mostra la nuova versione e le sue note di rilascio. Premi **Controlla ora** per cercare subito.
Disattiva **Controlla automaticamente le nuove versioni** in quella pagina per interrompere i controlli, oppure attiva **Includi
le pre-release** per ricevere anche le versioni di prova.

## Aggiornamenti automatici (Windows) {#automatic-updates-windows}

Su un server installato con il programma di installazione per Windows, **Installa automaticamente gli aggiornamenti** (in **Amministrazione → Aggiornamenti**, attivo
per impostazione predefinita) installa da solo una nuova versione appena nulla è in riproduzione o in registrazione. Non serve che qualcuno sia al server
e Windows non mostra alcuna richiesta di autorizzazione, sia in modalità app nell'area di notifica sia come servizio in background. Disattivalo per installare solo
quando premi **Aggiorna ora**. Una versione la cui installazione non riesce viene riprovata non prima di un giorno dopo; il motivo
è indicato in **Amministrazione → Aggiornamenti**.

## Aggiorna ora (Windows) {#update-now-windows}

Su un server installato con il programma di installazione per Windows, premi **Aggiorna ora** in **Amministrazione → Aggiornamenti** (da qualsiasi
browser; non serve essere al server). Il nuovo programma di installazione viene scaricato dalla release su GitHub, verificato
con il file `SHA256SUMS.txt` della release ed eseguito. Il programma di installazione arresta {{product}}, installa la nuova versione nella stessa cartella
(mantenendo la modalità app nell'area di notifica o servizio in background e la porta) e lo riavvia. La riproduzione si interrompe per un paio di minuti
e la pagina si ricarica quando il server è di nuovo disponibile.

Il programma di installazione registra un'attività pianificata **Vibe updater** che viene eseguita come SYSTEM e che gli utenti connessi possono avviare ma non
modificare. Gli aggiornamenti passano da questa attività, quindi Windows non chiede l'autorizzazione. Installa sempre e solo una release ufficiale più recente
da GitHub che corrisponde al suo checksum. Il download, il log (`setup.log`) e l'ultimo risultato si trovano nella cartella `updates`
all'interno della cartella del programma {{product}}.

- **Installato prima che esistesse l'attività di aggiornamento, in modalità app nell'area di notifica:** il primo aggiornamento fa ancora chiedere
  l'autorizzazione a Windows sul server (scegliendo **No** lo annulli). Quell'aggiornamento aggiunge l'attività e i successivi non richiedono conferme.
- **Stesso caso, in modalità servizio in background:** il programma di installazione viene eseguito senza chiedere nulla, tramite un'attività pianificata una tantum **Vibe update**.
- **La cartella del programma non si può proteggere, in modalità app nell'area di notifica** (per esempio su un'unità senza permessi, come exFAT): su un PC
  così non c'è l'attività di aggiornamento. Lì gli aggiornamenti non si installano da soli e, con **Aggiorna ora**, Windows chiede l'autorizzazione ogni volta.
  Per evitarlo, disinstalla {{product}} (conservando i tuoi dati) e installalo di nuovo in `Program Files`.
- Se il server non torna disponibile, guarda `updates\setup.log` nella cartella del programma (oppure `Setup Log *.txt` nella
  cartella temporanea di Windows), oppure esegui a mano il programma di installazione dalla pagina della release.

Le altre installazioni non possono sostituirsi da sole (un'immagine container, o file di programma che solo un amministratore può scrivere), quindi
**Amministrazione → Aggiornamenti** mostra invece i passaggi qui sotto.

## Prima di aggiornare {#before-updating}

Crea un backup in **Amministrazione → Backup** (vedi [Backup](help:admin-backups)).

## Aggiornare a mano {#updating-by-hand}

| Installazione | Come |
|---|---|
| **Kit di deploy** (`install.sh`) | `sudo /opt/vibe/install.sh --upgrade` (`/opt/vibe` per le installazioni create prima del cambio di nome). Può anche essere eseguito da solo ogni settimana (`--auto-upgrade`). |
| **Docker Compose** | `docker compose pull && docker compose up -d` |
| **Docker** | Scarica la nuova immagine, poi rimuovi e ricrea il container con gli stessi volumi. |
| **NAS** (Synology, Unraid, TrueNAS…) | Aggiorna il container dal gestore di container o di app del NAS. |
| **Windows** | Premi **Aggiorna ora** in **Amministrazione → Aggiornamenti**, oppure esegui tu stesso il nuovo `vibe-<version>-windows-x64-setup.exe`: arresta Vibe, lo aggiorna nella cartella in cui si trova già e lo riavvia. Con lo zip portatile, estrai la nuova release ed esegui di nuovo `install-service.ps1` da lì (senza il servizio, chiudilo e sostituisci i file). I tuoi dati in `C:\ProgramData\Vibe` vengono mantenuti. |
| **Binario Linux** | `sudo systemctl stop vibe`, rimuovi la vecchia cartella `web`, copia i file della nuova release sopra quelli vecchi, poi `sudo systemctl start vibe`. |

Il database viene aggiornato automaticamente al primo avvio. La web app, le app per TV Samsung e LG e questo Centro assistenza si aggiornano insieme al server. Le note di rilascio della versione in uso sul server si trovano in fondo ad **Amministrazione → Aggiornamenti**.

## Scaricare la diagnostica {#downloading-diagnostics}

Quando chiedi aiuto, **Amministrazione → Attività e log → Scarica diagnostica** crea uno ZIP con:

- versione, sistema operativo, CPU, memoria e spazio su disco;
- versione di ffmpeg e l'ultimo report di **Rileva hardware**;
- quanto velocemente questo server e altri computer convertono i film, e dove sono andati gli ultimi film (senza i loro titoli);
- modalità di rete, conteggi delle librerie e risultati delle attività pianificate;
- impostazioni, con **ogni password, chiave API, token e URL di webhook rimossi**;
- log recenti del server, con token e credenziali rimossi.

Controllalo prima di condividerlo; potrebbe contenere ancora titoli di film e nomi di spettatori (i log dicono chi ha guardato cosa), nomi di librerie e di computer, percorsi di cartelle e indirizzi IP.
