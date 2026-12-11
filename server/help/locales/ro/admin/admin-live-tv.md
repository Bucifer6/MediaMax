---
title: Surse TV live și tunere
summary: Adaugă surse Xtream Codes, M3U, HDHomeRun, TVHeadend, SAT>IP și Enigma2 și configurează înregistrările.
section: admin
audience: admin
keywords: tv live, live tv, iptv, xtream codes, m3u, playlist, hdhomerun, tvheadend, sat>ip, enigma2, tuner, conexiuni, connections, catch-up, vod, seriale, series, restream, retransmisie, dvr, înregistrări, recordings, padding, marjă, comskip, canale, channels
related: admin-tv-guide, live-tv-problems, recordings
order: 8
---

Adaugă surse în **Administrare → Surse TV live → Adaugă sursă**.

| Sursă | Note |
|---|---|
| **Xtream Codes** | Introdu URL-ul portalului, numele de utilizator și parola și apasă **Testează** ca să vezi starea contului, data expirării și numărătorile. Importă canalele live și creează bibliotecile *Filme* și *Seriale* din catalogul furnizorului. |
| **Playlist M3U** | Orice URL M3U sau M3U8. Sunt citite atributele `url-tvg`, `tvg-*` și `catchup-source`. |
| **HDHomeRun** | Găsit automat în rețeaua locală sau adăugat după adresă. |
| **TVHeadend** | Canale, ghid și înregistrări de pe un server TVHeadend. |
| **SAT>IP** | Tunere de satelit și cablu care folosesc SAT>IP. |
| **Enigma2** | Receivere cu OpenWebif (VU+, Dreambox…). |

## Bine de știut {#good-to-know}

- **Retransmisie (restreaming)**: fluxurile trec prin server, care îți ascunde datele de acces la furnizor și împarte o singură conexiune către furnizor per canal între spectatori.
- **Limite de conexiuni**: setează la sursă numărul maxim de conexiuni al furnizorului; {{product}} te avertizează înainte să fie depășit.
- **Catch-up** este activat pe canalele care îl suportă.
- Fiecare sursă are **Reîmprospătează acum** și se reîmprospătează după propriul program.
- **Administrare → Canale** îți permite să renumerotezi, să redenumești și să ascunzi canale și afișează insigna **Ghid lipsă** acolo unde nu există date de ghid.

## Înregistrări (DVR) {#recordings-dvr}

**Administrare → Setări server → DVR**:

- **Folderul înregistrărilor** (ține-l pe un disc cu mult spațiu liber).
- **Marja implicită la început** și **Marja implicită la final**, în minute.
- **Detectează reclamele**: rulează comskip pe înregistrările terminate și adaugă marcaje *Sari peste reclame* (comskip trebuie să fie instalat).

Utilizatorii au nevoie și de permisiunea **Înregistrare DVR** (**Administrare → Utilizatori**). Doar cei care o au văd biblioteca **Recordings**; profilurile pentru copii ale conturilor lor văd înregistrările în limita clasificării lor.

Dacă serverul repornește în timpul unei înregistrări, continuă să înregistreze într-o a doua parte când revine și unește părțile într-un singur fișier când emisiunea se termină. Înregistrarea arată apoi cât timp a fost întreruptă. Dacă părțile nu pot fi unite, nu se șterge nimic: partea în plus este păstrată lângă înregistrare, listată împreună cu ea și ștearsă când ștergi înregistrarea.

## Docker și tunere {#docker-and-tuners}

Descoperirea HDHomeRun și SAT>IP folosește broadcast în rețeaua locală, care nu trece prin rețeaua bridge implicită a Docker. Folosește rețeaua host sau adaugă tunerul după adresă. Pasul următor: configurează [ghidul TV](help:admin-tv-guide).
