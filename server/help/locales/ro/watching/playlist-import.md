---
title: Adu-ți playlisturile din Spotify, Tidal, YouTube și altele
summary: Importă playlisturile din Spotify, Tidal, YouTube / YouTube Music, Deezer, Plex sau dintr-un fișier de export, vezi ce a fost găsit în biblioteca ta și completează-le mai târziu.
section: watching
audience: everyone
keywords: playlist, listă de redare, import, importă, transfer, mută, spotify, tidal, youtube, youtube music, deezer, plex, melodii apreciate, csv, m3u, xspf, exportify, tunemymusic, soundiiz, takeout, melodii lipsă, de verificat
related: music, my-list, admin-import
order: 17
---

**Playlisturi → Importă playlisturi** aduce playlisturile tale de la alt serviciu de muzică în {{product}}. Fiecare melodie este căutată printre melodiile bibliotecilor la care ai acces, iar potrivirile devin un playlist {{product}} obișnuit, în ordinea inițială. Melodiile pe care serverul nu le are sunt omise și îți sunt listate. La celălalt serviciu nu se schimbă nimic.

Pagina nu este disponibilă pe profilurile de copii și nici pentru nimeni dacă administratorul a dezactivat-o.

## Cum poți începe {#ways-in}

Alege unde se află playlisturile tale:

- **Spotify**, **Tidal**, **YouTube / YouTube Music** și **Plex**: autentifică-te și bifează playlisturile dorite. Spotify și Tidal deschid propria pagină de autentificare. YouTube afișează un cod pe care îl introduci la google.com/device. Plex afișează un cod pentru pagina lui de autentificare. Dacă un serviciu e estompat, roagă administratorul să-l configureze.
- **Link Deezer sau YouTube**: lipește linkul unui playlist **public** (un playlist YouTube poate fi și nelistat). Un playlist Deezer privat trebuie făcut mai întâi public.
- **Fișier de export**: încarcă un fișier când nu te poți autentifica. Sunt recunoscute: datele de cont Spotify (fișierele `.json` ale playlisturilor și `YourLibrary.json` pentru melodiile apreciate), CSV de la Exportify, TuneMyMusic sau Soundiiz, un CSV de playlist YouTube din Google Takeout, orice CSV cu coloane de artist și titlu, plus playlisturi M3U, M3U8, XSPF sau JSPF.

Limite: 25 MB și 500 de playlisturi pe fișier (pagina spune când un fișier avea mai multe), 50 de playlisturi la un import și 10.000 de melodii pe playlist (rezultatul spune când un playlist era mai lung). Melodiile dintr-un fișier Google Takeout sunt căutate pe YouTube în timpul importului, așa că unul lung poate dura câteva minute. Fără o cheie API Google sunt căutate cel mult 2.500 de videoclipuri pe playlist (aproximativ 10 minute; rezultatul spune când un playlist a fost tăiat): o cheie API Google setată de administratorul serverului ridică această limită și face căutările mult mai rapide.

**Melodii apreciate** apare primul în listă când te autentifici cu Spotify, Tidal sau YouTube și se importă ca orice alt playlist. Devine un playlist numit *Melodii apreciate (Spotify)* (sau Tidal, YouTube), ca să nu fie confundat cu propriile tale Melodii apreciate. Plex nu are listă de melodii apreciate.

## Spotify: doar playlisturi proprii sau la care colaborezi {#spotify-limits}

Din 2026, Spotify permite ca {{product}} să citească doar playlisturile pe care le **deții sau la care colaborezi**. Playlisturile altora pe care le urmărești și cele făcute de Spotify apar ca *Nu poate fi citit*. Ca să aduci unul, copiază melodiile lui într-un playlist al tău din Spotify sau exportă-l cu TuneMyMusic ori Exportify și încarcă fișierul. Dacă Spotify nu partajează melodiile tale apreciate, descarcă datele contului din Spotify (Cont → Setări de confidențialitate) și încarcă `YourLibrary.json`.

## Ce înseamnă rezultatele {#results}

Pentru fiecare playlist vezi câte melodii au fost găsite, apoi:

- **Deschide playlistul**: playlistul nou.
- **Nu sunt în biblioteca ta**: melodiile omise, cu artist și album. Sunt căutate doar în bibliotecile la care ai acces.
- **De verificat**: melodii adăugate, dar fără o potrivire sigură, așa că aruncă o privire. Nota de sub fiecare spune motivul:
  - *O altă versiune (live, remix, …) a melodiei*: biblioteca are doar altă versiune.
  - *Se potrivesc doar unii dintre artiști*.
  - *Titlul se potrivește doar aproximativ*.
  - *De pe alt album, fără durată care să confirme*.
  - *Durata diferă cu mai mult de 10 secunde*.
  - *S-au potrivit mai multe copii ale acestei melodii*: a fost ales unul.
- **Descarcă lista (CSV)**: listele complete, de exemplu ca să vezi ce să adaugi în bibliotecă. Listele lungi sunt scurtate pe ecran.

Rezultatele te așteaptă până le închizi, deci poți părăsi pagina cât timp rulează importul.

## Importul repetat {#re-import}

Poți rula același import oricând, de exemplu după ce biblioteca a primit muzică nouă:

- Se adaugă doar melodiile noi la sursă, la sfârșitul playlistului. Se adaugă și cele care lipseau data trecută și acum sunt în bibliotecă.
- Melodiile pe care le-ai scos din playlistul {{product}} nu revin.
- Ordinea și numele playlistului rămân cum le-ai lăsat. Melodiile scoase la sursă nu sunt scoase aici.
- Dacă ai șters playlistul, se creează unul nou.
- Fiecare fel de sursă este separat: o autentificare Spotify și un fișier Spotify cu același playlist dau două playlisturi.

## Confidențialitatea ta {#privacy}

Autentificările sunt păstrate doar în memoria serverului cât timp imporți (cel mult 30 de minute) și nu sunt salvate niciodată. {{product}} citește doar playlisturile tale (și melodiile apreciate), nimic altceva din contul tău.

## Probleme la autentificare {#trouble}

Pornește autentificarea și termin-o în același browser, la adresa obișnuită a serverului. Dacă ți se spune că s-a încheiat sau a expirat, începe din nou.
