---
title: Buffering e streaming lento
summary: Cosa provare quando i video si fermano a caricare, partono lentamente o sembrano sfocati.
section: troubleshooting
audience: everyone
keywords: buffering, caricamento, rotellina, lento, scatti, si blocca, si ferma, pause, lag, sfocato, bassa qualità, wifi, larghezza di banda, banda, errore di riproduzione, immagine più piccola, risoluzione più bassa, server lento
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

Quando il computer che converte un film non è più disponibile, alcuni film si fermano una volta per un momento e riprendono dallo stesso punto.

## Quando il server non sta al passo: un'impostazione più veloce {#faster-setting}

Quando il server non riesce a convertire un film al ritmo della riproduzione, prova a rimediare da solo:

1. **Gli altri film fanno posto.** La conversione dei film che sono già molto avanti va in pausa per un momento, così il server ha più tempo per quello che sta partendo o sta per fermarsi. La loro riproduzione continua con ciò che è già pronto, e la conversione resta in pausa al massimo 20 secondi al minuto per ogni spettatore che ha bisogno di quel tempo.
2. **Un'impostazione più veloce.** Se a convertire è il processore, il film continua con un'impostazione più veloce. L'immagine resta quasi uguale. Se un film non può cambiare impostazione durante la riproduzione, il successivo dello stesso tipo parte con quella più veloce.
3. **Un altro computer.** Quando [altri computer](help:admin-transcoding#other-computers) aiutano il tuo server, un film che è ancora troppo lento continua su uno che lo converte più velocemente, oppure torna al server da uno troppo lento. I film che non possono cambiare computer senza fermarsi restano dove sono. Può farlo qualsiasi PC Windows di casa: vedi [Fai aiutare altri computer](help:admin-other-computers).
4. **Un'immagine più piccola**, ma solo se nient'altro aiuta: vedi [Un'immagine più piccola](help:buffering#smaller-picture).

Amministratori: con un'impostazione più veloce, **Amministrazione → Panoramica** mostra per quel film *"Impostazione più veloce in uso: questo server non riusciva a stare al passo"*. Non devi fare nulla, ma la [transcodifica hardware](help:admin-transcoding) toglie questo lavoro al processore.

## Un'immagine più piccola {#smaller-picture}

Quando tutto questo non basta, il server riduce l'immagine: per esempio 720p invece di 1080p, poi 480p se serve, ma mai sotto 360p.

- **In Chrome, Edge e browser simili**, con *Originale* o una qualità scelta da te, può succedere a metà film. L'immagine resta poi più piccola fino alla fine del film.
- **Negli altri browser, in qualsiasi browser su iPhone o iPad, sulle TV e nelle app per telefono e TV** il film mantiene la sua risoluzione e il successivo dello stesso tipo parte da una più bassa.
- **Con Auto** è il player a scegliere la risoluzione, su qualsiasi dispositivo. Nel browser e nelle app TV per Samsung, LG e Hisense aspetta un momento quando un'impostazione più veloce è in arrivo. Se niente rende più veloce il server, scende di un livello e lo dice: *"Qualità ridotta a 720p perché il server converte troppo lentamente"*. Risale quando il server ha mostrato di avere margine in abbondanza, e ci vogliono alcuni minuti. Le app per telefono e le altre app TV non distinguono un server lento da una connessione lenta, quindi lì la risoluzione può cambiare prima. Il film successivo dello stesso tipo di solito parte con quello che il server riesce a gestire, qualunque app tu usi.

I film dello stesso tipo partono poi da una risoluzione che il server riesce a gestire, e **Motivo** in Statistiche per nerd lo dice: *"Parte in 720p: questo server non riusciva a stare al passo in 1080p"*. Lo vedi nel browser e nelle app TV per Samsung, LG e Hisense; le altre app non lo mostrano. Quando un film mostra che il server ha margine in abbondanza, quelli dopo ripartono da una risoluzione più alta.

I film che arrivano da un provider IPTV fanno eccezione: se uno va a rilento, l'immagine non cambia, né in quel film né nei successivi. Forse è il provider a essere lento, e allora un'immagine più piccola non aiuterebbe.

Amministratori: ecco che cosa significano le note in **Amministrazione → Panoramica**. La riga *Parte in* è solo nella Panoramica dell'app web, non in quella dell'app per telefono.

| Nota | Che cosa significa |
|---|---|
| *"Impostazione più veloce in uso: Garage PC non riusciva a stare al passo"* | Il computer indicato nella nota era troppo lento per questo film con l'impostazione abituale. Il film continua con una più veloce, anche se ora viene convertito altrove. L'immagine resta quasi la stessa. |
| *"Immagine ridotta a 720p: questo server non riusciva a convertire in 1080p al ritmo della riproduzione"* | Il film continua con un'immagine più piccola. |
| *"Immagine ridotta a 720p: Garage PC non riusciva a convertire in 1080p al ritmo della riproduzione"* | Il computer che converte questo film era troppo lento e nessun altro farebbe meglio. Il film continua lì con un'immagine più piccola. |
| *"Parte in 720p: questo server non riusciva a stare al passo in 1080p"* | Un film precedente era troppo per il server in 1080p, quindi questo è partito da una risoluzione più bassa. |
| *"Parte in 720p: Garage PC non riusciva a stare al passo in 1080p"* | Un film precedente era troppo per quel computer in 1080p, quindi questo è partito lì da una risoluzione più bassa. |
| *"Il file viene letto più lentamente di quanto viene riprodotto: controlla il disco o la condivisione di rete"* | Il file del film arriva troppo lentamente. Un'immagine più piccola non aiuterebbe, quindi la risoluzione resta la stessa. Controlla il disco, la condivisione di rete o lo spazio cloud in cui si trova. |
| *"Il 4K HDR è troppo per il processore di questo server: attiva l'accelerazione hardware"* | Il processore è troppo lento per questo film e il server non ha altro da cambiare. Serve una GPU, in questo server o in un altro computer che aiuta. |
| *"Spostato da Garage PC: era troppo lento per questo film"* | Un altro computer convertiva questo film, ma il computer o la sua connessione andava troppo lentamente. Il film continua dove viene convertito più in fretta. |
| *"Spostato da questo server: era troppo lento per questo film"* | Questo server era troppo lento per il film, che continua su un altro computer che lo converte più in fretta. |
| *"Spostato da Garage PC: al momento non accetta film"* | Il computer che convertiva questo film al momento non ne accetta, per esempio perché è in pausa. Il film continua su un altro computer o su questo server. |

Che cosa aiuta:

- La [transcodifica hardware](help:admin-transcoding): una GPU converte molto più in fretta del processore.
- Meno conversioni nello stesso momento.
- Una copia 1080p accanto a un film 4K: molti dispositivi la riproducono così com'è, e allora non c'è nulla da convertire (vedi [Un'altra copia del titolo](help:why-transcoding#another-copy)).

## Un attimo di attesa dopo un salto {#after-a-skip}

Quando il server converte il video, ciò che ha già convertito resta pronto finché guardi. Un salto indietro di solito parte subito, e così uno in avanti fino a circa 3 minuti. Oltre, il server deve ripartire dal nuovo punto: ci vogliono più o meno 2 secondi o di più, e ancora di più quando converte anche per altre persone.

## "Il disco di transcodifica è pieno" {#segment-disk-full}

Amministratori: **Amministrazione → Panoramica** lo mostra per un film quando il disco dei video convertiti non ha più spazio. Il film conserva ciò che è già convertito, si ferma a caricare e riprende da solo appena c'è spazio. Se ci vuole troppo, il player può mostrare un errore: riproduci di nuovo il film.

- È il disco su cui si trova la cartella di transcodifica: `/transcode` in Docker, altrimenti `transcodes` nella cartella dei dati, oppure la cartella impostata con `VIBE_TRANSCODE_DIR`.
- In Docker questa cartella è spesso un piccolo disco in memoria. Dalle più spazio con `size=`, sotto `tmpfs` in `docker-compose.yml`, oppure mettila su un disco vero.
- Un film convertito ha bisogno di spazio finché non viene chiuso, anche per la parte già vista: circa 4 GB per un'ora a 8 Mbps. Chiudi i film che nessuno sta guardando o scegli una qualità più bassa.

## "Errore di riproduzione" {#playback-error}

Scegli **Prova una qualità inferiore** nel messaggio di errore: chiede al server di convertire il video. Se continua a non funzionare, segnala il titolo al tuo amministratore (vedi [Segnalare un problema al tuo amministratore](help:problem-with-a-title)).
