---
title: La transcodifica hardware non funziona
summary: Rileva hardware non trova nessuna GPU, i test non riescono o le transcodifiche ripiegano sulla CPU.
section: troubleshooting
audience: admin
keywords: accelerazione hardware, hardware acceleration, gpu, non funziona, permesso negato, permission denied, renderD128, /dev/dri, vaapi, qsv, nvenc, nvidia-smi, non riuscito, fallback software, cpu 100%, rileva hardware, detect hardware
related: admin-transcoding, why-transcoding
order: 9
---

Inizia da **Amministrazione → Impostazioni del server → Transcodifica → Rileva hardware**. Ogni scheda mostra cosa funziona oppure l'errore esatto di ffmpeg.

## Nessuna GPU trovata {#no-gpu-found}

| Configurazione | Cosa controllare |
|---|---|
| Docker, Intel/AMD | Il container ha `devices: - /dev/dri:/dev/dri` e `ls -l /dev/dri` sull'host mostra `renderD128`. |
| Docker, NVIDIA | Il NVIDIA Container Toolkit è installato, il container ha accesso alla GPU (`--gpus all`, capabilities `gpu,video`) e `nvidia-smi` funziona al suo interno. |
| Servizio Linux | L'utente del servizio fa parte dei gruppi `render` e `video`; il driver VA-API è installato. |
| Windows | Il driver della GPU è aggiornato. Con più GPU, imposta l'**Indice GPU**. |
| Modelli Synology con AMD Ryzen | Nessuna GPU: usa il software. |
| Raspberry Pi 5 | Nessun encoder hardware: usa il software e preferisci la riproduzione diretta. |

## "permission denied" su /dev/dri/renderD128 {#permission-denied-on-dev-dri-renderd128}

L'utente del server non riesce ad aprire la GPU. In Docker con `PUID`/`PGID`, il container entra da solo nel gruppo giusto; con l'opzione `user:` di Docker, aggiungi `group_add` con il numero del gruppo render (`stat -c %g /dev/dri/renderD128`). Su Synology, esegui `sudo chmod 666 /dev/dri/renderD128` (e aggiungilo come attività all'avvio, perché DSM lo reimposta).

## I test riescono ma le transcodifiche usano la CPU {#tests-pass-but-transcodes-use-the-cpu}

- Premi **Usa questo** sulla scheda **e** poi **Salva modifiche**.
- Il pannello indica *"Hardware transcoding failed, used software"*: la GPU non è riuscita a gestire quel video. Controlla in **Amministrazione → Attività e log → Log del server** l'errore di ffmpeg. L'HEVC a 10 bit e il tone mapping HDR sono spesso le parti che falliscono; disattiva **Tone mapping sulla GPU quando possibile** per lasciare la GPU alla codifica.
- HEVC e AV1 non vengono mai codificati sulla CPU; se la GPU non riesce a codificarli, viene usato H.264.

## Dopo aver cambiato driver o hardware {#after-changing-drivers-or-hardware}

{{product}} ripete il test da solo quando una GPU viene aggiunta, rimossa o sostituita, cambia un driver o viene aggiornato il suo ffmpeg (l'attività pianificata **Rileva l'hardware di transcodifica**, Amministrazione → Attività pianificate). Per provare subito, premi **Ripeti il rilevamento**, oppure **Esegui ora** sull'attività.
