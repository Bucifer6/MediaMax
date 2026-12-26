---
title: Qualità dello streaming, Auto e consumo di dati
summary: Come funziona la qualità Auto, come scegliere una qualità fissa e come consumare meno dati mobili.
section: watching
audience: everyone
keywords: qualità, quality, auto, bitrate, risoluzione, 4k, 1080p, 720p, dati, dati mobili, traffico, giga, larghezza di banda, banda, originale, riproduzione diretta, direct play, qualità ridotta
related: buffering, why-transcoding, playing-videos
order: 2
---

## Auto {#auto-the-default}

I nuovi account partono con *Originale*. Scegli **Auto** nel menu della qualità del player, oppure impostala come predefinita in **Impostazioni → Riproduzione → Qualità dello streaming**.

Con **Auto**, il player misura la tua connessione quando parte un video e continua a misurarla mentre guardi:

- Se il file originale è adatto alla tua connessione e il tuo dispositivo può riprodurlo, viene riprodotto così com'è (**Riproduzione diretta**), alla massima qualità.
- Altrimenti, al suo posto parte una copia equivalente del titolo che sia adatta (vedi [Un'altra copia del titolo](help:why-transcoding#another-copy)). Se non ce n'è una, il server converte il video in una qualità adatta.
- Quando la connessione peggiora, la qualità scende rapidamente così il video non si ferma. Un messaggio te lo segnala, per esempio *"Qualità ridotta a 720p per la velocità della connessione"*. Quando è il server a essere lento, il messaggio lo dice (vedi [Un'immagine più piccola](help:buffering#smaller-picture)).
- Quando la connessione migliora, la qualità risale un livello alla volta, fino a tornare al file originale quando è di nuovo adatto.

## Scegliere una qualità fissa {#choosing-a-fixed-quality}

- **Per un solo video**: apri il menu della qualità nel player e scegli un livello, come *Originale* o *1080p · 8 Mbps*.
- **Come impostazione predefinita**: **Impostazioni → Riproduzione → Qualità dello streaming**.

Una scelta fissa disattiva Auto. *Originale* significa senza conversione, anche con una connessione lenta: il file migliore del titolo così com'è o, se il tuo dispositivo non può riprodurlo, una copia equivalente. Il server converte il video solo quando non va bene nessuno dei due.

| Qualità | Dati all'ora (circa) |
|---|---|
| 4K · 40 Mbps | 18 GB |
| 1080p · 8 Mbps | 3,6 GB |
| 720p · 4 Mbps | 1,8 GB |
| 480p · 1.5 Mbps | 0,7 GB |
| 360p · 720 kbps | 0,3 GB |

## Risparmiare dati mobili {#saving-mobile-data}

Sul telefono scegli come predefinita **720p · 3 Mbps** o una qualità inferiore, oppure scarica i titoli con il Wi-Fi per guardarli in seguito (vedi [Download e visione offline](help:downloads)).

## Perché non è alla massima qualità? {#why-isn-t-it-in-full-quality}

Il tuo amministratore potrebbe aver impostato un limite per gli stream fuori dalla rete di casa, oppure il tuo account potrebbe non essere autorizzato a usare la conversione. Premi <kbd>I</kbd> nel player: la riga *Qualità* mostra il livello attuale e la banda misurata.

Il motivo può essere anche il server. Quando non è riuscito a convertire un film al ritmo della riproduzione, i successivi dello stesso tipo possono partire con un'immagine più piccola, e la riga *Motivo* lo dice, per esempio *"Parte in 720p: questo server non riusciva a stare al passo in 1080p"*. Con Auto è il player a scegliere la risoluzione. Vedi [Un'immagine più piccola](help:buffering#smaller-picture).
