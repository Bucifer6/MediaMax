---
title: Transcodarea hardware și detectarea hardware-ului
summary: Folosește placa video (GPU) ca să convertești videoclipuri, găsește metoda potrivită cu Detectează hardware-ul și ajustează setările de transcodare.
section: admin
audience: admin
keywords: transcodare, transcoding, accelerare hardware, hardware acceleration, placă video, gpu, intel, quick sync, qsv, vaapi, amd, nvidia, nvenc, videotoolbox, raspberry pi, detectează hardware-ul, detect hardware, hevc, av1, tone mapping, hdr, transcodări simultane, presetare, preset, docker, /dev/dri
related: hwaccel-problems, admin-adaptive-streaming, why-transcoding
order: 6
---

{{product}} convertește (transcodează) un videoclip doar când un dispozitiv nu poate reda originalul. Procesorul (CPU) poate face asta, dar o placă video (GPU) e mult mai rapidă și consumă mult mai puțin curent.

## Activarea {#turning-it-on}

1. Dă-i lui {{product}} acces la GPU (vezi mai jos).
2. Deschide **Administrare → Setări server → Transcodare** și apasă **Detectează hardware-ul**.
3. Serverul afișează plăcile video pe care le vede și rulează o transcodare de test de 2 secunde cu fiecare metodă (codare H.264, HEVC și AV1, decodare hardware, decodare HEVC pe 10 biți și tone mapping HDR). Fiecare card arată ce funcționează, cu viteza obținută, sau eroarea ffmpeg.
4. Apasă **Folosește acesta** pe cardul recomandat, apoi **Salvează modificările**.

Rezultatele sunt păstrate până când se schimbă o placă video, driverul ei sau ffmpeg. {{product}} verifică asta la fiecare pornire și la fiecare 6 ore și testează doar ce este diferit (cu alt ffmpeg, totul). Verificarea de la fiecare 6 ore este sarcina programată **Detectează hardware-ul de transcodare** (Administrare → Sarcini programate); apasă **Rulează acum** acolo sau **Rulează din nou detectarea** aici ca să testezi totul din nou oricând.

## Mai multe plăci video: modul Avansat {#several-gpus-advanced-mode}

Modul **De bază** folosește o singură metodă hardware pentru toate transcodările, cu procesorul ca rezervă. Schimbă **Mod de configurare** la **Avansat** ca să afișezi mai multe intrări, în ordinea în care să fie încercate. O intrare este o placă video cu propriile setări; aceeași placă poate apărea de mai multe ori cu setări diferite, de exemplu o presetare de viteză pentru unii utilizatori sau unele biblioteci și o presetare de calitate pentru restul. În **Detectează hardware-ul**, **Adaugă în listă** adaugă o metodă funcțională ca intrare nouă.

Fiecare transcodare nouă merge la prima intrare care se potrivește și are loc:

| Pentru fiecare intrare | Ce face |
|---|---|
| **Transcodări maxime** | Câte pot rula simultan pe intrare. Intrările de pe aceeași placă video împart și limita de sesiuni a plăcii (NVIDIA GeForce: 12 pentru toate plăcile din computer împreună). |
| **Setări encoder** | Presetările *Standard*, *Mai rapid*, *Calitate mai bună* sau *Latență mică* pentru encoderul plăcii video. |
| **Decodează pe procesor când placa video nu poate** | Când placa video nu poate decoda o sursă (constatat în Detectează hardware-ul sau la o pornire eșuată), decodează pe procesor și codează în continuare pe placa video. Când e dezactivat, acele surse sar peste intrare. |
| **Dacă nu pornește** | *Încearcă intrările următoare* sau *Oprește* ca să închei încercările acolo. |
| **Condiții** | Folosește intrarea doar pentru anumite codecuri de ieșire (H.264, HEVC, AV1), pentru surse HDR sau SDR, peste sau sub o anumită înălțime a sursei, cu sau fără subtitrări încorporate ori pentru anumiți utilizatori sau anumite biblioteci. |

**Echilibrarea încărcării** decide ce intrare cu loc primește o transcodare nouă: *Umple în ordinea listei*, *Întâi cea mai puțin ocupată* sau *După procentul din fiecare limită*. **Revino la procesor** codează pe procesor când nicio intrare nu poate prelua o transcodare; când e dezactivat, intrările sunt folosite oricum, chiar dacă sunt pline sau condițiile lor nu se potrivesc. În ambele cazuri, o intrare plină poate prelua pentru un timp o transcodare peste limita ei: când *Auto* revine la o calitate anterioară a unui film, adesea doar intrarea care a creat-o o poate continua; altfel, filmul s-ar opri și s-ar încărca din nou.

Intrările țin minte placa după adresa PCI, așa că funcționează în continuare când se schimbă nodurile de randare sau numerele adaptoarelor (o placă adăugată sau mutată în alt slot). Panoul de administrare arată ce intrare rulează fiecare transcodare, iar lista arată câte rulează pe fiecare.

## Plăcile video ale altor computere: workeri la distanță {#other-computers-gpus-remote-workers}

În modul Avansat, **Workeri la distanță** permite plăcilor video ale altor computere cu Windows, Linux sau Mac să transcodeze pentru acest server:

1. Apasă **Asociază un worker**, dă-i un nume și copiază comanda afișată (cheia apare o singură dată).
2. Pe celălalt computer, instalează {{product}} și rulează acea comandă: `vibe worker --server http://your-server:port --key …` (`vibe.exe` pe Windows). Las-o să ruleze, de exemplu ca serviciu.
3. Workerul se conectează, își testează propriul hardware și apare ca *Conectat*. Plăcile lui video apar apoi în lista **Placă video / metodă** a unei intrări, cu numele workerului.

Workerul citește filmele de pe acest server și trimite fluxul înapoi, așa că nu are nevoie de foldere partajate sau de copii ale bibliotecii. TV-ul live, sursele la distanță și subtitrările text de încorporat rămân pe acest server.

Când conexiunea cu un worker se întrerupe pentru scurt timp, filmul continuă cu ce este deja gata, iar workerul își reia lucrul când revine. Dacă nu revine, preia următoarea intrare sau procesorul acestui server. Nu orice film poate schimba computerul la mijloc, de exemplu multe dintre cele cu sunet surround sau în HEVC: un astfel de film se oprește o dată pentru un moment și pornește din nou din același loc. Într-o aplicație Jellyfin se poate încheia cu o eroare.

## Subtitrări încorporate în imagine {#burned-in-subtitles}

Când un dispozitiv nu poate afișa singur o pistă de subtitrare, serverul o desenează în imagine. Cu VA-API, Quick Sync sau NVIDIA și când **Detectează hardware-ul** arată că *Subtitrări încorporate pe placa video* funcționează, asta se întâmplă pe placa video, iar videoclipul nu o părăsește niciodată, ceea ce contează la filmele 4K. Altfel, subtitrările sunt desenate pe procesor (placa video tot decodează și codează). Dacă suprapunerea pe placa video nu pornește, {{product}} trece singur pe procesor pentru acel flux. Panoul de administrare arată *Subtitrări încorporate pe placa video* sau *pe procesor*.

## Accesul serverului la placa video {#giving-the-server-the-gpu}

| Configurare | Ce trebuie să faci |
|---|---|
| **Docker, Intel sau AMD** | Adaugă dispozitivul `/dev/dri:/dev/dri`. Imaginea conține deja driverele. |
| **Docker, NVIDIA** | Instalează NVIDIA Container Toolkit și dă-i containerului placa video (`--gpus all`, capabilitățile `gpu,video`). `nvidia-smi` trebuie să funcționeze în container. |
| **Serviciu Linux** | Adaugă utilizatorul serviciului în grupurile `render` și `video` și instalează driverul VA-API. |
| **Windows** | Instalează driverul actual al plăcii video. Nu mai e nevoie de nimic altceva. |
| **Synology** | Mapează `/dev/dri`. Dacă testul spune *permission denied*, rulează `sudo chmod 666 /dev/dri/renderD128` (DSM îl resetează la pornire; adaugă-l ca sarcină de pornire). |
| **Raspberry Pi 4** | `v4l2m2m`, doar H.264, cam un flux 1080p. Pi 5 nu are encoder hardware. |

## Când serverul este prea lent {#too-slow}

{{product}} face singur tot ce poate; nu trebuie să activezi nimic. Când un film este convertit mai încet decât se redă, filmele care au un avans mare îi fac loc. Apoi primește o setare mai rapidă și, după aceea, o imagine mai mică. [Buffering și redare lentă](help:buffering#faster-setting) explică ce observă cei care se uită și ce înseamnă notele din **Administrare → Prezentare generală**.

- Filmele încep cu setarea ta **Presetare encoder** (mai jos). Când procesorul nu ține pasul, se folosește *superfast*, dacă nu ai ales deja o presetare la fel de rapidă. Cu o presetare mai lentă decât *veryfast*, unele filme nu o pot schimba în timpul redării, de multe ori cele cu sunet surround: un astfel de film continuă așa cum este până la sfârșit, iar următorul de același fel începe cu *superfast*.
- Serverul ține minte de ce a avut nevoie un film. Altele de același fel (același codec de ieșire, peste 1080p sau nu, HDR sau nu, cu sau fără subtitrări încorporate în imagine) încep cu asta când rulează cel puțin la fel de multe conversii, inclusiv cele pentru TV live și descărcări. Când unul dintre ele arată, pe cel puțin cinci minute de film, că serverul are putere din plin, următoarele primesc înapoi o imagine mai mare sau presetarea ta. Cu *Automat*, playerul scade adesea singur rezoluția înainte. Serverul poate avea atunci nevoie de câteva minute dintr-un film ca să învețe ceva din el, iar uneori nu învață nimic.
- Serverul uită toate acestea când repornește, când schimbi setările de transcodare și după un nou test al hardware-ului.
- Când un film merge prea încet pe alt computer, trece pe unul mai rapid, dacă există; altfel, imaginea este micșorată și acolo. Pentru asta e nevoie de un worker cu una dintre ultimele versiuni: el spune dacă lentă este conexiunea sau conversia lui.
- Filmele care vin de la un furnizor IPTV primesc și ele setarea mai rapidă, dar imaginea lor nu este micșorată când merg încet: o conexiune lentă poate arăta ca o conversie lentă. Serverul nu reține ce i-a trebuit unui astfel de film. În schimb, un astfel de film începe cu ce le-a trebuit celorlalte filme ale serverului, adică uneori cu o imagine mai mică.

## Alte setări {#other-settings}

| Setare | Ce face |
|---|---|
| **Activează transcodarea** | Când e dezactivată, dispozitivele trebuie să redea originalul sau un remux. |
| **Codecuri de ieșire preferate**, **Permite codarea HEVC**, **Permite codarea AV1** | Cu un encoder hardware, dispozitivele care redau HEVC sau AV1 le primesc la aproximativ două treimi din bitrate-ul H.264. Nu se codează niciodată pe procesor. |
| **Transcodări simultane maxime** | Transcodările în plus așteaptă sau sunt refuzate. |
| **Presetare encoder** | Doar pentru codarea pe procesor: presetările mai rapide folosesc mai puțin procesorul, dar dau o imagine mai puțin clară. Când conversia unui film nu ține pasul, filmul acela sau următorul de același fel primește o presetare mai rapidă (vezi [mai sus](help:admin-transcoding#too-slow)). |
| **Tone mapping HDR la SDR** și **Tone mapping pe GPU când e posibil** | Păstrează culorile corecte pe ecranele SDR. |
| **Curbă de tone mapping** | Cum e comprimată luminozitatea HDR în SDR: BT.2390, BT.2446 Method A, Spline, SMPTE ST 2094-40 și ST 2094-10, Hable, Reinhard, Möbius, Clip, Linear sau Gamma. *Automat* păstrează valoarea implicită a fiecărei căi. libplacebo (Vulkan) are toate curbele; căile CPU și OpenCL au Hable, Reinhard, Möbius, Clip, Linear și Gamma (și BT.2390 cu jellyfin-ffmpeg); VA-API și Quick Sync folosesc întotdeauna curba driverului. O cale care nu are curba aleasă o folosește pe cea implicită. **Curbă pentru fiecare format HDR** setează una diferită pentru HDR10, HDR10+, HLG sau Dolby Vision. |
| **Tone mapping pentru previzualizări și miniaturi** | Filmele HDR primesc culori corecte în previzualizările din bara de derulare și în miniaturile episoadelor, în loc de culori gri, spălăcite. Previzualizările făcute înainte sunt refăcute la următoarea rulare a **Generează previzualizări pentru derulare**. |

Dacă o curbă de tone mapping aleasă eșuează (o versiune mai veche de libplacebo poate să nu aibă toate curbele), {{product}} reîncearcă cu curba implicită. Dacă o transcodare hardware nu pornește, {{product}} reîncearcă automat în software și afișează *„Transcodarea hardware a eșuat, s-a folosit software-ul”* în panoul de administrare. Vezi [Transcodarea hardware nu funcționează](help:hwaccel-problems).
