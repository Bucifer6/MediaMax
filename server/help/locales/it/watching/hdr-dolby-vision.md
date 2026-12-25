---
title: HDR e Dolby Vision spiegati
summary: Cosa significano HDR10, HDR10+, HLG e Dolby Vision e cosa succede quando il tuo schermo non li supporta.
section: watching
audience: everyone
keywords: hdr, hdr10, hdr10+, hlg, dolby vision, dv, sdr, tone mapping, slavato, sbiadito, grigio, colori, verde viola, 4k, lg, profilo
related: why-transcoding, streaming-quality, audio
order: 5
---

I video **HDR** (high dynamic range, alta gamma dinamica) hanno luci più brillanti e colori più ricchi rispetto ai normali video (**SDR**), ma appaiono corretti solo su uno schermo che li supporta.

| Badge | Cos'è |
|---|---|
| **HDR10** | Il formato HDR più diffuso. La maggior parte di TV, telefoni e monitor HDR lo supporta. |
| **HDR10+** | HDR10 con regolazioni scena per scena. Gli schermi senza HDR10+ lo mostrano come HDR10. |
| **HLG** | HDR usato dalle emittenti televisive e dalle fotocamere dei telefoni. |
| **Dolby Vision** | Il formato HDR di Dolby. La maggior parte dei file Dolby Vision contiene anche una versione HDR10 per gli altri schermi. |

## Cosa succede sul tuo schermo {#what-happens-on-your-screen}

- **Il tuo schermo supporta il formato**: il video viene riprodotto così com'è.
- **Il tuo schermo supporta HDR10 ma non Dolby Vision**: ricevi la versione HDR10 contenuta nel file, di solito senza alcuna conversione.
- **Il tuo schermo è solo SDR**: il server converte il video in SDR ("tone mapping") in modo che i colori appaiano naturali anziché spenti e grigi.

Alcuni file Dolby Vision (profilo 5, comune nei download dai servizi di streaming) non hanno una versione HDR10 e richiedono sempre una conversione sugli schermi senza Dolby Vision.

## Verificare cosa supporta il tuo dispositivo {#checking-what-your-device-supports}

**Impostazioni → Riproduzione → Questo dispositivo** elenca i formati HDR segnalati dal tuo dispositivo. Nel player, premi <kbd>I</kbd> (oppure **Info** / **Blu** sul telecomando, nelle app TV per Samsung, LG e Hisense): la riga *Gamma dinamica* mostra il formato di origine e come arriva al tuo schermo.

## TV LG e Dolby Vision {#lg-tvs-and-dolby-vision}

Molte TV LG dal 2018 in poi riproducono il Dolby Vision ma non lo comunicano alle app. Se la tua TV mostra il Dolby Vision nelle proprie app ma {{product}} riproduce in HDR10, imposta **Impostazioni → Riproduzione → Questo dispositivo → Dolby Vision** su *Sì*. Se i video Dolby Vision appaiono sbagliati (verdi e viola), impostalo su *No*.

## I colori sembrano sbagliati? {#colours-look-wrong}

- **Slavati o grigi**: lo schermo potrebbe non essere in modalità HDR. Controlla le impostazioni dell'immagine della TV, oppure che l'HDR sia attivo nelle impostazioni dello schermo del computer.
- **Verdi e viola**: un file Dolby Vision sta arrivando a uno schermo che non può mostrarlo. Imposta l'opzione Dolby Vision qui sopra su *No*.
