---
title: Perché sta transcodificando?
summary: Cosa significano riproduzione diretta, remux e transcodifica, e cosa vuol dire ogni motivo nella riga "Motivo" del player.
section: troubleshooting
audience: everyone
keywords: transcodifica, transcodificare, transcode, transcoding, remux, riproduzione diretta, direct play, direct stream, streaming diretto, perché, motivo, statistiche per nerd, stats for nerds, non supportato, codec, contenitore, container, bitrate, tone mapping, tone-mapping, hdr, dolby vision, audio, cpu, qualità
related: streaming-quality, hdr-dolby-vision, audio, admin-transcoding
order: 1
---

Premi <kbd>I</kbd> nel player (oppure **Info** / **Blu** sul telecomando della TV) per aprire *Statistiche per nerd*. La riga **Riproduzione** mostra come ti arriva il video, e la riga **Motivo** elenca le ragioni. Ogni motivo rimanda alla sua spiegazione qui sotto.

## Riproduzione diretta, remux e transcodifica {#methods}

| Metodo | Cosa succede | Qualità | Carico del server |
|---|---|---|---|
| **Riproduzione diretta** | Il tuo dispositivo riproduce il file originale. | Originale | Nessuno |
| **Streaming diretto (remux)** | Il video viene copiato in un formato accettato dal tuo dispositivo; a volte viene convertito solo l'audio. | Immagine originale | Molto basso |
| **Transcodifica** | Il server converte il video. | Può essere inferiore | Alto (a meno che il server non abbia una GPU) |

Un remux non è niente di cui preoccuparsi. Una transcodifica è normale con i dispositivi più vecchi e le connessioni lente, ma se succede spesso i consigli qui sotto possono aiutarti.

## Codec video non supportato {#video-codec}

*"video codec hevc not supported"* (oppure `av1`, `vc1`, `mpeg2video`…): il tuo dispositivo o browser non sa decodificare questo tipo di video, quindi il server lo converte in H.264.

- Chrome e Firefox su alcuni computer non riproducono l'HEVC (H.265). Prova il browser Edge o Safari, oppure l'app per telefono o TV.
- Le TV e le chiavette di streaming più vecchie spesso non riproducono l'AV1.

## Video a 10 bit non supportato {#ten-bit}

*"10-bit hevc not supported"*: il dispositivo riproduce i normali video a 8 bit di questo tipo, ma non la versione a 10 bit (comune con HDR e anime). Il server lo converte a 8 bit.

## Risoluzione troppo alta {#resolution}

*"resolution exceeds 1080p"* (oppure una larghezza come *"resolution exceeds 1920"*): il video è più grande di quanto supportino il tuo dispositivo o lo schermo, per esempio un 4K su una TV 1080p, quindi viene ridimensionato.

## L'HDR richiede il tone mapping {#hdr-tone-mapping}

*"HDR10 needs tone-mapping for this SDR device"*, *"HLG needs tone-mapping…"*, *"Dolby Vision profile 5 needs tone-mapping…"* oppure *"…has no HDR10 fallback layer; tone-mapping"*: il video è HDR ma il tuo schermo (o browser) non può mostrare l'HDR, quindi il server converte i colori in SDR. Senza questo passaggio l'immagine apparirebbe grigia e slavata. Vedi [HDR e Dolby Vision spiegati](help:hdr-dolby-vision).

## Dolby Vision convertito in HDR10 con remux {#dolby-vision-dual-layer}

*"Dolby Vision profile 7 (dual-layer) remuxed to its HDR10 base layer"*: un file in stile Blu-ray UHD i cui livelli Dolby Vision aggiuntivi confondono la maggior parte dei player. Il server li rimuove senza ricodificare, così ottieni un HDR10 pulito alla massima qualità.

## Il Dolby Vision non può essere rimuxato {#dolby-vision-ffmpeg}

*"Dolby Vision 8 can't be remuxed with its Dolby Vision signalling by this FFmpeg"*: il tuo dispositivo supporta il Dolby Vision, ma l'ffmpeg del server è troppo vecchio per farlo passare. Ricevi la versione HDR10 (o una con tone mapping). Amministratori: aggiornate ffmpeg (l'immagine Docker e le release ne includono uno adatto).

## Formato audio non supportato {#audio-format}

*"audio codec dts not supported"*, *"TrueHD Atmos → E-AC-3 5.1: device can't play TrueHD"*, *"DTS-HD MA → DTS core: device plays DTS but not DTS-HD"*: il dispositivo non può riprodurre questo formato audio, quindi viene convertito solo l'audio. L'immagine di solito viene copiata intatta (un remux). Dolby Atmos e DTS:X diventano un normale surround.

## Elaborazione audio richiesta {#audio-processing}

*"… : audio processing requested"*: hai attivato **Modalità notte**, **Potenzia dialoghi**, **Normalizza volume** o un ritardo di sincronia labiale negativo, e questo dispositivo può ottenerli solo dal server. Viene ricodificato solo l'audio. Disattivali in **Impostazioni → Riproduzione → Audio** per avere l'audio originale.

*"… : transcoding requested"* significa che è stata richiesta una transcodifica (per esempio con **Prova una qualità inferiore** dopo un errore), quindi l'audio viene convertito insieme al video.

## Contenitore non supportato {#container}

*"container mkv not supported"* (oppure `avi`, `ts`…): il dispositivo non sa aprire questo tipo di file, ma può riprodurne il contenuto. Il server lo reimpacchetta (remux) senza toccare l'immagine.

## Bitrate troppo alto {#bitrate}

*"bitrate 45000k exceeds 8000k"*: il file richiede più banda di quanto consentano l'impostazione di qualità, la tua connessione o il limite remoto del server. Scegli **Originale** nel menu della qualità se la tua connessione lo regge, oppure vedi [Buffering e streaming lento](help:buffering).

## Traccia audio non predefinita {#audio-track}

*"non-default audio track selected"*: hai scelto una traccia audio diversa da quella predefinita del file, e questo player non può cambiare traccia all'interno del file originale, quindi il server lo reimpacchetta con la traccia che hai scelto.

## Transcodifica non consentita {#transcoding-not-permitted}

*"transcoding not permitted"*: la transcodifica è disattivata per il tuo account o per tutto il server, quindi viene inviato comunque l'originale, anche se il tuo dispositivo potrebbe non riprodurlo. Se non parte, chiedi al tuo amministratore.

## Sottotitoli sovraimpressi {#subtitles-burn-in}

I sottotitoli a immagini (DVD, alcune trasmissioni) che il player non sa disegnare da solo vengono disegnati nel video dal server, il che richiede una transcodifica. Per evitarlo, disattiva i sottotitoli o scegli una traccia di sottotitoli di testo. Gli amministratori possono trasformare una volta per tutte i sottotitoli a immagini in tracce di testo, così non serve mai sovraimprimerli: vedi [Sottotitoli da immagini (OCR)](help:admin-subtitles).

## Troppe transcodifiche? {#too-many-transcodes}

Amministratori: una GPU rende la transcodifica poco costosa. Vedi [Transcodifica hardware e Rileva hardware](help:admin-transcoding).
