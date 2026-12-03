---
title: Sursele ghidului TV și potrivirea canalelor
summary: Adaugă surse de ghid (EPG) și potrivește-ți canalele cu ele.
section: admin
audience: admin
keywords: ghid tv, tv guide, epg, xmltv, schedules direct, ghid hdhomerun, iptv-org, epg.pw, potrivire, potrivirea canalelor, channel matching, decalaj de timp, time shift, fus orar, ghid lipsă, sugestii
related: admin-live-tv, live-tv-problems, live-tv
order: 9
---

**Administrare → Ghid TV** are două file: **Surse de ghid** și **Potrivirea ghidului**.

## Surse de ghid {#guide-sources}

| Tip | Observații |
|---|---|
| **URL XMLTV** sau **fișier** | Orice ghid XMLTV (gzip și xz sunt detectate). Fișierele au nevoie de o cale absolută pe server. |
| **Presetare din comunitate** | Ghiduri gratuite de la iptv-org și epg.pw, pe țări. Sunt întreținute de voluntari, așa că disponibilitatea variază. |
| **Schedules Direct** | Programe exacte pentru SUA/Canada și nu numai (circa 35 $ pe an). Adaugă grile după țară și cod poștal. |
| **HDHomeRun** | Ghidul SiliconDust pentru tunerul tău, gratuit pentru proprietari. |
| **Ghidul furnizorului** | Ghidul propriu al furnizorului tău IPTV sau ghidul unui receptor TVHeadend ori Enigma2. Creat automat. |

Fiecare canal își ia programele din ghidul cu cea mai mare prioritate care are date pentru el; ghidurile cu prioritate mai mică umplu golurile. Un ghid se poate aplica tuturor surselor live sau doar unora. Un ghid care nu se descarcă își păstrează datele anterioare, așa că ghidul nu rămâne niciodată gol; eroarea apare pe cardul lui.

## Potrivirea ghidului {#guide-matching}

Potrivirea rulează după fiecare reîmprospătare a ghidului. Potrivirile cu o încredere de 80 % sau mai mult sunt aplicate automat; cele între 50 % și 80 % așteaptă ca sugestii.

- Filtrează după **Nepotrivite**, **încredere scăzută** sau **Ghid lipsă**.
- **Acceptă toate sugestiile** când par corecte.
- Deschide un canal ca să cauți în lista de canale a fiecărui ghid, să previzualizezi ce rulează acum și ce urmează, să setezi un **Decalaj de timp** (± ore), să marchezi **Fără ghid** sau să revii la modul automat.

Alegerile manuale rămân după reîmprospătări.

## Orele sunt greșite {#times-are-wrong}

- Un ghid întreg e decalat cu câteva ore: setează pe ghid un fus orar personalizat (de exemplu `Europe/London`).
- Un singur canal e decalat (de exemplu un canal „+1”): setează un decalaj de timp pentru acel canal în editorul de potrivire.
