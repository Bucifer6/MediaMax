---
title: Buffering e streaming lento
summary: Cosa provare quando i video si fermano a caricare, partono lentamente o sembrano sfocati.
section: troubleshooting
audience: everyone
keywords: buffering, caricamento, rotellina, lento, scatti, si blocca, si ferma, pause, lag, sfocato, bassa qualità, wifi, larghezza di banda, banda, errore di riproduzione
related: streaming-quality, why-transcoding, remote-connection
order: 2
---

## Soluzioni rapide {#quick-fixes}

1. **Usa la qualità Auto.** Nel menu della qualità del player scegli **Auto**, oppure impostala come predefinita in **Impostazioni → Riproduzione → Qualità dello streaming**. *Originale* invia il file completo anche con una connessione lenta.
2. **Controlla la connessione.** Il Wi-Fi lontano dal router è la causa più comune. Prova con un cavo, avvicinati o fai una prova su un altro dispositivo.
3. **Metti in pausa per un attimo.** Lasciar caricare qualche secondo può aiutarti a superare un momento difficile.
4. **Scegli una qualità più bassa** per questo video, per esempio *720p · 4 Mbps*.

## Trova la causa con Statistiche per nerd {#find-the-cause-with-stats-for-nerds}

Premi <kbd>I</kbd> nel player:

| Riga | Cosa guardare |
|---|---|
| **Rete** | La velocità di connessione misurata. |
| **Bitrate** | Quello che serve al video. Se è più alto di *Rete*, andrà in buffering. |
| **Buffer** | I secondi già caricati in anticipo. Vicino a 0 significa che sta per fermarsi. |
| **Fotogrammi persi** | Una percentuale alta significa che è il tuo dispositivo, non la rete, a non stare al passo. Prova una qualità più bassa oppure un'altra app o un altro browser. |
| **Riproduzione** / **Motivo** | Una transcodifica può andare in buffering quando il server è occupato. Vedi [Perché sta transcodificando?](help:why-transcoding). |

## Succede solo fuori casa {#it-only-happens-away-from-home}

La velocità di upload del server limita tutti quelli che guardano da fuori. Scegli una qualità più bassa, oppure chiedi al tuo amministratore un limite di bitrate remoto adatto alla connessione.

## Succede a tutti {#it-happens-to-everyone}

Se più persone hanno problemi di buffering nello stesso momento, il server potrebbe essere sovraccarico di transcodifiche. Avvisa il tuo amministratore: può controllare le sessioni attive in **Amministrazione → Panoramica**.

## "Errore di riproduzione" {#playback-error}

Scegli **Prova una qualità inferiore** nel messaggio di errore: chiede al server di convertire il video. Se continua a non funzionare, segnala il titolo al tuo amministratore (vedi [Segnalare un problema al tuo amministratore](help:problem-with-a-title)).
