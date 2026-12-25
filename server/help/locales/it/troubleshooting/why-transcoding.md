---
title: Perché sta transcodificando?
summary: Cosa significano riproduzione diretta, remux e transcodifica, e cosa vuol dire ogni motivo nella riga "Motivo" del player.
section: troubleshooting
audience: everyone
keywords: transcodifica, transcodificare, transcode, transcoding, remux, riproduzione diretta, direct play, direct stream, streaming diretto, perché, motivo, statistiche per nerd, stats for nerds, non supportato, codec, contenitore, container, bitrate, tone mapping, tone-mapping, hdr, dolby vision, audio, cpu, qualità
related: streaming-quality, hdr-dolby-vision, audio, admin-transcoding
order: 1
---

Premi <kbd>I</kbd> nel player (oppure **Info** / **Blu** sul telecomando, nelle app TV per Samsung, LG e Hisense) per aprire *Statistiche per nerd*. La riga **Riproduzione** mostra come ti arriva il video, e la riga **Motivo** elenca le ragioni. Ogni motivo rimanda alla sua spiegazione, quasi sempre qui sotto.

## Riproduzione diretta, remux e transcodifica {#methods}

| Metodo | Cosa succede | Qualità | Carico del server |
|---|---|---|---|
| **Riproduzione diretta** | Il tuo dispositivo riproduce il file originale. | Originale | Nessuno |
| **Streaming diretto (remux)** | Il video viene copiato in un formato accettato dal tuo dispositivo; a volte viene convertito solo l'audio. | Immagine originale | Molto basso |
| **Transcodifica** | Il server converte il video. | Può essere inferiore | Alto (a meno che il server non abbia una GPU) |

Un remux non è niente di cui preoccuparsi. Una transcodifica è normale con i dispositivi più vecchi e le connessioni lente, ma se succede spesso i consigli qui sotto possono aiutarti.

## Codec video non supportato {#video-codec}

*"codec video hevc non supportato"* (oppure `av1`, `vc1`, `mpeg2video`…): il tuo dispositivo o browser non sa decodificare questo tipo di video, quindi il server lo converte in H.264.

- Chrome e Firefox su alcuni computer non riproducono l'HEVC (H.265). Prova il browser Edge o Safari, oppure l'app per telefono o TV.
- Le TV e le chiavette di streaming più vecchie spesso non riproducono l'AV1.

## Video a 10 bit non supportato {#ten-bit}

*"hevc a 10 bit non supportato"*: il dispositivo riproduce i normali video a 8 bit di questo tipo, ma non la versione a 10 bit (comune con HDR e anime). Il server lo converte a 8 bit.

## Risoluzione troppo alta {#resolution}

*"la risoluzione supera 1080p"* (oppure una larghezza come *"la risoluzione supera 1920 pixel di larghezza"*): il video è più grande di quanto supportino il tuo dispositivo o lo schermo, per esempio un 4K su una TV 1080p, quindi viene ridimensionato.

## L'HDR richiede il tone mapping {#hdr-tone-mapping}

*"HDR10 richiede il tone mapping su questo dispositivo SDR"*, *"HLG richiede il tone mapping su questo dispositivo"*, *"Dolby Vision profile 5 richiede il tone mapping su questo dispositivo"* oppure *"Dolby Vision profile 5 non ha uno strato HDR10 di riserva; tone mapping"*: il video è HDR ma il tuo schermo (o browser) non può mostrare l'HDR, quindi il server converte i colori in SDR. Senza questo passaggio l'immagine apparirebbe grigia e slavata. Vedi [HDR e Dolby Vision spiegati](help:hdr-dolby-vision).

## Dolby Vision convertito in HDR10 con remux {#dolby-vision-dual-layer}

*"Dolby Vision profile 7 (doppio strato) rimuxato sul suo strato base HDR10"*: un file in stile Blu-ray UHD i cui livelli Dolby Vision aggiuntivi confondono la maggior parte dei player. Il server li rimuove senza ricodificare, così ottieni un HDR10 pulito alla massima qualità.

## Il Dolby Vision non può essere rimuxato {#dolby-vision-ffmpeg}

*"Questo FFmpeg non può rimuxare Dolby Vision 8 con la sua segnalazione Dolby Vision"*: il tuo dispositivo supporta il Dolby Vision, ma l'ffmpeg del server è troppo vecchio per farlo passare. Ricevi la versione HDR10 (o una con tone mapping). Amministratori: aggiornate ffmpeg (l'immagine Docker e le release ne includono uno adatto).

## Formato audio non supportato {#audio-format}

*"codec audio dts non supportato"*, *"TrueHD Atmos → E-AC-3 5.1: il dispositivo non può riprodurre TrueHD"*, *"DTS-HD MA → DTS core: il dispositivo riproduce DTS ma non DTS-HD"*: il dispositivo non può riprodurre questo formato audio, quindi viene convertito solo l'audio. L'immagine di solito viene copiata intatta (un remux). Dolby Atmos e DTS:X diventano un normale surround.

## Elaborazione audio richiesta {#audio-processing}

*"AAC 2.0 → AAC 2.0: elaborazione audio richiesta"*: hai attivato **Modalità notte**, **Potenzia dialoghi**, **Normalizza volume** o un ritardo di sincronia labiale negativo, e questo dispositivo può ottenerli solo dal server. Viene ricodificato solo l'audio. Disattivali in **Impostazioni → Riproduzione → Audio** per avere l'audio originale.

*"FLAC → AAC 2.0: transcodifica richiesta"* significa che è stata richiesta una transcodifica (per esempio con **Prova una qualità inferiore** dopo un errore), quindi l'audio viene convertito insieme al video.

## Contenitore non supportato {#container}

*"contenitore mkv non supportato"* (oppure `avi`, `ts`…): il dispositivo non sa aprire questo tipo di file, ma può riprodurne il contenuto. Il server lo reimpacchetta (remux) senza toccare l'immagine.

## Bitrate troppo alto {#bitrate}

*"il bitrate di 45.000 kbps supera 8000 kbps"*: il file richiede più banda di quanto consentano l'impostazione di qualità, la tua connessione o il limite remoto del server. Scegli **Originale** nel menu della qualità se la tua connessione lo regge, oppure vedi [Buffering e streaming lento](help:buffering).

## Traccia audio non predefinita {#audio-track}

*"selezionata una traccia audio non predefinita"*: hai scelto una traccia audio diversa da quella predefinita del file, e questo player non può cambiare traccia all'interno del file originale, quindi il server lo reimpacchetta con la traccia che hai scelto.

## Transcodifica non consentita {#transcoding-not-permitted}

*"transcodifica non consentita"*: la transcodifica è disattivata per il tuo account o per tutto il server, quindi viene inviato comunque l'originale, anche se il tuo dispositivo potrebbe non riprodurlo. Se non parte, chiedi al tuo amministratore.

## Sottotitoli sovraimpressi {#subtitles-burn-in}

I sottotitoli a immagini (DVD, alcune trasmissioni) che il player non sa disegnare da solo vengono disegnati nel video dal server, il che richiede una transcodifica. Per evitarlo, disattiva i sottotitoli o scegli una traccia di sottotitoli di testo. Gli amministratori possono trasformare una volta per tutte i sottotitoli a immagini in tracce di testo, così non serve mai sovraimprimerli: vedi [Sottotitoli da immagini (OCR)](help:admin-subtitles).

## Un'altra copia del titolo {#another-copy}

*"Riproduzione della versione 1080p: il file 4K andrebbe convertito"*: questo titolo ha più di un file e il tuo dispositivo non può riprodurre il migliore così com'è. Il server riproduce quindi una copia equivalente: lo stesso montaggio, con la tua lingua e i tuoi sottotitoli, e un audio con altrettanti canali. Parte prima e al server non costa quasi nulla.

*"Conversione della versione 1080p: il file 4K richiede più lavoro"*: nessun file di questo titolo si riproduce così com'è sul tuo dispositivo, quindi il server converte quello che richiede meno lavoro.

Una copia più piccola dell'immagine che darebbe la conversione non viene mai usata. Su uno schermo 4K, 1080p è considerato sufficiente; scegli *4K · 40 Mbps* nel menu della qualità per far convertire comunque il file 4K.

Nell'app per telefono e TV puoi scegliere una versione nella pagina del titolo: viene riprodotta sempre quella.

Amministratori: quando un titolo ha delle copie ma viene comunque convertito, **Amministrazione → Panoramica** dice perché ogni copia non è stata usata, per esempio *"Copia 1080p non usata: dura 14 s in meno"* (un altro montaggio) o *"Copia 1080p non usata: nessuna traccia audio corrispondente"*.

## Parte con un'immagine più piccola {#smaller-start}

*"Parte in 720p: questo server non riusciva a stare al passo in 1080p"*: non è il motivo per cui il video viene convertito, ma quello per cui la sua immagine è più piccola di quanto ti aspetteresti. Il server non è riuscito a convertire un film precedente dello stesso tipo al ritmo della riproduzione, quindi questo parte da una risoluzione che il server riesce a gestire. Vedi [Un'immagine più piccola](help:buffering#smaller-picture).

## Troppe transcodifiche? {#too-many-transcodes}

Una transcodifica va in pausa quando ci sono circa 3 minuti già pronti davanti a chi guarda, e riprende in tempo, prima che finiscano. Su Windows serve per questo l'FFmpeg fornito con {{product}} e, finché il film non viene chiuso, il suo file non può essere spostato, sostituito o eliminato e la scheda video che lo converte resta in uso.

Amministratori: una GPU rende la transcodifica poco costosa. Vedi [Transcodifica hardware e Rileva hardware](help:admin-transcoding).
