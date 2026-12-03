---
title: Streaming adaptiv și limite de lățime de bandă
summary: Niveluri de calitate pentru transcodări, limita de bitrate la distanță și limitele de fluxuri per utilizator.
section: admin
audience: admin
keywords: streaming adaptiv, adaptive streaming, abr, renditions, niveluri de calitate, limită de bitrate, bitrate, la distanță, remote, upload, lățime de bandă, bandwidth, fluxuri, streams, limită, segment
related: streaming-quality, admin-transcoding, buffering
order: 7
---

Setările se află în **Administrare → Setări server → Transcodare → Streaming adaptiv**.

| Setare | Ce face |
|---|---|
| **Oferă niveluri de calitate (renditions) pentru transcodări** | Playerele pe *Auto* primesc o scară 1080p / 720p / 480p / 360p (niciodată peste original) și comută în funcție de conexiune. Se codează doar nivelul care se vizionează. Activată implicit. |
| **Limită de bitrate la distanță (kbps)** | Limitează calitatea pentru cei care se uită din afara rețelei tale, de exemplu ca să-ți protejezi viteza de upload. Gol înseamnă fără limită. Cei din rețeaua locală nu sunt limitați niciodată, decât dacă propria lor măsurătoare arată că au o conexiune mai lentă. |
| **Oprește nivelurile de calitate inactive după (s)** | Cât timp continuă codarea unui nivel pe care nu-l mai urmărește nimeni (implicit 20 s). |

## Alegerea unei limite la distanță {#choosing-a-remote-limit}

Viteza ta de upload e împărțită între toți cei care se uită din afară. Împarte-o la numărul de persoane care crezi că se vor uita în același timp și lasă o marjă. De exemplu, cu un upload de 40 Mbps și 3 spectatori la distanță, o limită de aproximativ 10000 kbps pentru fiecare e sigură.

## Limite per utilizator {#per-user-limits}

În **Administrare → Utilizatori**, **Fluxuri simultane maxime** limitează câte fluxuri poate rula în același timp un cont (cu toate profilurile lui). Dacă dezactivezi **Permite transcodarea**, acel utilizator va folosi doar redarea directă, care nu consumă procesorul serverului, dar eșuează pe dispozitivele care nu pot reda fișierul.

## Alte reglaje {#other-knobs}

- **Bitrate implicit (kbps)**: calitatea folosită când un player nu spune ce vrea.
- **Lungimea segmentului HLS (s)**: segmentele mai scurte pornesc și comută mai repede; cele mai lungi se descurcă mai bine cu latența mare. Valoarea implicită (4 s) se potrivește pentru majoritatea configurațiilor.

Ce văd utilizatorii e explicat în [Calitatea streamingului, Auto și consumul de date](help:streaming-quality).
