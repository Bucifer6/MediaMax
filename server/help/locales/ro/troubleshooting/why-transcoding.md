---
title: De ce se transcodează?
summary: Ce înseamnă redarea directă, remux-ul și transcodarea și ce înseamnă fiecare motiv din rândul „De ce” al playerului.
section: troubleshooting
audience: everyone
keywords: transcodare, transcode, transcoding, remux, redare directă, direct play, flux direct, direct stream, de ce, why, motiv, statistici detaliate, stats for nerds, nu este suportat, not supported, codec, container, rată de biți, bitrate, tone-mapping, hdr, dolby vision, audio, procesor, cpu, calitate
related: streaming-quality, hdr-dolby-vision, audio, admin-transcoding
order: 1
---

Apasă <kbd>I</kbd> în player (sau **Info** / **Albastru** pe telecomandă, în aplicațiile TV pentru Samsung, LG și Hisense) ca să deschizi *Statistici detaliate*. Rândul **Redare** arată cum ajunge videoclipul la tine, iar rândul **De ce** enumeră motivele. Fiecare motiv are legătură către explicația lui, de cele mai multe ori mai jos.

## Redare directă, remux și transcodare {#methods}

| Metodă | Ce se întâmplă | Calitate | Încărcarea serverului |
|---|---|---|---|
| **Redare directă** | Dispozitivul tău redă fișierul original. | Originală | Deloc |
| **Flux direct (remux)** | Videoclipul este copiat într-un format acceptat de dispozitiv; uneori se convertește doar sunetul. | Imagine originală | Foarte mică |
| **Transcodare** | Serverul convertește videoclipul. | Poate fi mai mică | Mare (dacă serverul nu are GPU) |

Un remux nu e motiv de îngrijorare. O transcodare e normală pe dispozitive mai vechi și pe conexiuni lente, dar dacă se întâmplă des, sfaturile de mai jos te pot ajuta.

## Codec video nesuportat {#video-codec}

*"codecul video hevc nu este acceptat"* (sau `av1`, `vc1`, `mpeg2video`…): dispozitivul sau browserul tău nu poate decoda acest tip de video, așa că serverul îl convertește în H.264.

- Chrome și Firefox pe unele calculatoare nu pot reda HEVC (H.265). Încearcă browserul Edge sau Safari ori aplicația de telefon sau TV.
- Televizoarele și stick-urile de streaming mai vechi adesea nu pot reda AV1.

## Video pe 10 biți nesuportat {#ten-bit}

*"hevc pe 10 biți nu este acceptat"*: dispozitivul redă video normal pe 8 biți de acest tip, dar nu și versiunea pe 10 biți (des întâlnită la HDR și anime). Serverul îl convertește la 8 biți.

## Rezoluție prea mare {#resolution}

*"rezoluția depășește 1080p"* (sau o lățime, de exemplu *"rezoluția depășește 1920 pixeli în lățime"*): videoclipul este mai mare decât suportă dispozitivul sau ecranul, de exemplu 4K pe un TV 1080p, așa că este micșorat.

## HDR are nevoie de tone-mapping {#hdr-tone-mapping}

*"HDR10 necesită tone-mapping pentru acest dispozitiv SDR"*, *"HLG necesită tone-mapping pentru acest dispozitiv"*, *"Dolby Vision profile 5 necesită tone-mapping pentru acest dispozitiv"* sau *"Dolby Vision profile 5 nu are un strat HDR10 de rezervă; se aplică tone-mapping"*: videoclipul este HDR, dar ecranul (sau browserul) tău nu poate afișa HDR, așa că serverul convertește culorile în SDR. Fără asta, imaginea ar arăta cenușie și spălăcită. Vezi [HDR și Dolby Vision pe înțelesul tuturor](help:hdr-dolby-vision).

## Dolby Vision remuxat în HDR10 {#dolby-vision-dual-layer}

*"Dolby Vision profile 7 (dublu strat) remuxat la stratul său de bază HDR10"*: un fișier în stil UHD Blu-ray ale cărui straturi Dolby Vision suplimentare îi încurcă pe majoritatea playerelor. Serverul le elimină fără recodare, așa că primești HDR10 curat, la calitate maximă.

## Dolby Vision nu poate fi remuxat {#dolby-vision-ffmpeg}

*"Dolby Vision 8 nu poate fi remuxat cu semnalizarea Dolby Vision de acest FFmpeg"*: dispozitivul tău suportă Dolby Vision, dar ffmpeg-ul serverului e prea vechi ca să-l transmită mai departe. Primești versiunea HDR10 (sau una cu tone-mapping). Administratori: actualizați ffmpeg (imaginea Docker și versiunile publicate includ unul potrivit).

## Format audio nesuportat {#audio-format}

*"codecul audio dts nu este acceptat"*, *"TrueHD Atmos → E-AC-3 5.1: dispozitivul nu poate reda TrueHD"*, *"DTS-HD MA → DTS core: dispozitivul redă DTS, dar nu DTS-HD"*: dispozitivul nu poate reda acest format de sunet, așa că se convertește doar sunetul. Imaginea este de obicei copiată neatinsă (un remux). Dolby Atmos și DTS:X devin surround obișnuit.

## Procesare audio cerută {#audio-processing}

*"AAC 2.0 → AAC 2.0: procesare audio cerută"*: ai pornit **Mod de noapte**, **Dialog mai clar**, **Normalizează volumul** sau o întârziere negativă pentru sincronizarea buzelor, iar acest dispozitiv le poate primi doar de la server. Se recodează doar sunetul. Oprește-le din **Setări → Redare → Audio** ca să ai sunetul original.

*"FLAC → AAC 2.0: transcodare cerută"* înseamnă că s-a cerut o transcodare (de exemplu **Încearcă o calitate mai mică** după o eroare), așa că sunetul se convertește împreună cu imaginea.

## Container nesuportat {#container}

*"containerul mkv nu este acceptat"* (sau `avi`, `ts`…): dispozitivul nu poate deschide acest tip de fișier, dar poate reda ce e înăuntru. Serverul îl reîmpachetează (remux) fără să atingă imaginea.

## Rată de biți prea mare {#bitrate}

*"rata de biți 45.000 kbps depășește 8.000 kbps"*: fișierul are nevoie de mai multă lățime de bandă decât permit setarea ta de calitate, conexiunea ta sau limita serverului pentru acces la distanță. Alege **Original** în meniul de calitate dacă îți permite conexiunea sau vezi [Buffering și redare lentă](help:buffering).

## Pistă audio diferită de cea implicită {#audio-track}

*"este selectată o pistă audio care nu e cea implicită"*: ai ales o altă pistă audio decât cea implicită a fișierului, iar acest player nu poate schimba pistele în fișierul original, așa că serverul îl reîmpachetează cu pista aleasă de tine.

## Transcodarea nu este permisă {#transcoding-not-permitted}

*"transcodarea nu este permisă"*: transcodarea este oprită pentru contul tău sau pentru tot serverul, așa că originalul este trimis oricum, chiar dacă dispozitivul tău s-ar putea să nu-l poată reda. Dacă nu merge, întreabă-l pe administrator.

## Subtitrări încorporate în imagine {#subtitles-burn-in}

Subtitrările bazate pe imagini (DVD, unele transmisii) pe care playerul nu le poate desena singur sunt desenate în video de server, ceea ce necesită o transcodare. Oprește subtitrările sau alege o pistă de subtitrare text ca să eviți asta. Administratorii pot transforma o dată subtitrările-imagine în piste text, ca să nu mai trebuiască niciodată încorporate: vezi [Subtitrări din imagini (OCR)](help:admin-subtitles).

## Altă copie a titlului {#another-copy}

*"Se redă versiunea 1080p: fișierul 4K ar avea nevoie de conversie"*: titlul acesta are mai multe fișiere, iar dispozitivul tău nu îl poate reda pe cel mai bun așa cum este. De aceea serverul redă o copie echivalentă: același montaj, cu limba și subtitrările tale și cu un sunet cu la fel de multe canale. Pornește mai repede și serverul nu are aproape nimic de făcut.

*"Se convertește versiunea 1080p: fișierul 4K cere mai multă muncă"*: niciun fișier al acestui titlu nu poate fi redat ca atare pe dispozitivul tău, așa că serverul îl convertește pe cel care cere mai puțină muncă.

O copie mai mică decât imaginea pe care ar da-o conversia nu este folosită niciodată. Pe un ecran 4K, 1080p este considerat suficient; alege *4K · 40 Mbps* în meniul de calitate dacă vrei ca fișierul 4K să fie totuși convertit.

În aplicația pentru telefon și TV poți alege o versiune pe pagina titlului: se redă întotdeauna aceea.

Administratori: când un titlu are copii, dar este totuși convertit, **Administrare → Prezentare generală** arată de ce nu a fost folosită fiecare copie, de exemplu *"Copia 1080p nu a fost folosită: e mai scurtă cu 14 s"* (alt montaj) sau *"Copia 1080p nu a fost folosită: nu are pista audio potrivită"*.

## Începe cu o imagine mai mică {#smaller-start}

*"Începe la 720p: serverul nu a ținut pasul la 1080p"*: acesta nu este motivul pentru care videoclipul este convertit, ci motivul pentru care imaginea lui e mai mică decât te-ai aștepta. Serverul nu a putut converti un film anterior de același fel la fel de repede cum se redă, așa că acesta începe la o rezoluție pe care serverul o poate duce. Vezi [O imagine mai mică](help:buffering#smaller-picture).

## Prea multe transcodări? {#too-many-transcodes}

O transcodare face pauză când sunt gata cam 3 minute înaintea celui care se uită și continuă din timp, înainte să se termine. Pe Windows e nevoie pentru asta de FFmpeg-ul care vine cu {{product}}, iar până când filmul este închis, fișierul lui nu poate fi mutat, înlocuit sau șters și placa video care îl convertește rămâne ocupată.

Administratori: un GPU face transcodarea ieftină. Vezi [Transcodare hardware și detectarea hardware-ului](help:admin-transcoding).
