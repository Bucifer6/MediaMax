---
title: Subtitrări lipsă sau desincronizate
summary: Ce să faci când subtitrările nu apar, vin prea devreme sau prea târziu, arată ciudat sau apar greu.
section: troubleshooting
audience: everyone
keywords: subtitrări, subtitles, lipsă, nu apar, desincronizate, out of sync, devreme, târziu, întârziere, delay, limbă greșită, caractere ciudate, diacritice, prea mici, încorporate, burn-in, lent, opensubtitles
related: subtitles, no-sound, why-transcoding
order: 4
---

## Subtitrările nu apar {#subtitles-don-t-appear}

1. Verifică dacă e selectată una în meniul **Subtitrări** al playerului (sau apasă <kbd>C</kbd>).
2. Dacă meniul e gol, fișierul nu are subtitrări. Încearcă **Caută online…** în meniul de subtitrări, dacă serverul tău oferă asta.
3. *Doar forțate* afișează doar indicatoarele și replicile în limbi străine. Alege o pistă completă sau schimbă **Setări → Redare → Subtitrări**.
4. Fișiere lungi: subtitrările apar imediat ce a fost citită prima parte și se completează în timp ce te uiți. Așteaptă câteva secunde.

## Vin prea devreme sau prea târziu {#they-re-early-or-late}

Folosește **Sincronizare și întârziere** din meniul de subtitrări sau apasă <kbd>G</kbd> (mai devreme) și <kbd>H</kbd> (mai târziu), în pași de 0,1 secunde. Dacă se decalează tot mai mult în timp, fișierul de subtitrare a fost făcut pentru o altă versiune a videoclipului (de exemplu cu altă rată de cadre sau alt montaj); încearcă altă pistă sau descarcă una potrivită.

## Arată ciudat {#they-look-wrong}

- **Prea mici, greu de citit**: schimbă **Mărime**, **Fundal** și **Marginea textului** în **Setări → Redare → Subtitrări**.
- **Ascunse sub textul din imagine**: setează **Poziție** la *Ridicat* sau mărește **Ridicare de jos**.
- **Stiluri elaborate lipsă sau prea multe**: setează **Stiluri ASS/SSA** la *Automat* pentru aspectul propriu al fișierului sau la *Stilul meu* pentru text simplu.
- **Caractere ciudate**: fișierul de subtitrare folosește o codificare de text neobișnuită. Raportează-i asta administratorului.

## Alegerea subtitrărilor face ca videoclipul să repornească sau să se reîncarce {#picking-subtitles-makes-the-video-restart-or-reload}

Subtitrările de pe DVD și unele subtitrări de televiziune sunt imagini pe care playerul nu le poate desena, așa că serverul le desenează în video. Asta necesită o conversie, care repornește fluxul și consumă mai multă putere a serverului. Alege o pistă text, dacă există: o pistă marcată *(OCR)* este o copie text a imaginilor. Administratorii pot crea una cu [Subtitrări din imagini (OCR)](help:admin-subtitles).

## Înjurăturile apar ca f*** sau **** {#swear-words-show-as-f-or}

**Ascunde înjurăturile** este activat (e activat implicit pentru profilurile pentru copii). Dezactivează-l din **Setări → Redare → Subtitrări → Reglaj fin**.
