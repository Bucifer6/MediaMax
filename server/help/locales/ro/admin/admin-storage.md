---
title: Stocare și oprirea discurilor
summary: Lasă hard diskurile din NAS să doarmă cât nu se uită nimeni și păstrează fișierele serverului pe un SSD.
section: admin
audience: admin
keywords: stocare, storage, discuri, nas, oprire discuri, spin down, repaus, sleep, standby, hdparm, smartctl, fereastră de întreținere, maintenance window, mod prietenos cu discurile, inotify, interogare, polling, ssd, unraid, synology, truenas
related: admin-libraries, admin-backups
order: 13
---

**Administrare → Stocare și discuri** ajută hard diskurile dintr-un NAS să rămână adormite cât nu se uită nimeni.

## 1. Păstrează fișierele {{product}} pe un SSD {#1-keep-product-s-own-files-on-an-ssd}

Folderul de date (baza de date, cache-ul de imagini, miniaturile, previzualizările pentru derulare, subtitrările, copiile de rezervă) și folderul de transcodare sunt scrise tot timpul. Pune-le pe un SSD sau pe un cache pool, nu pe discurile media.

- **Synology**: mapează `/config` (și folderul de transcodare) pe un volum SSD.
- **Unraid**: folosește `/mnt/cache/appdata/vibe` pentru o instalare nouă, nu `/mnt/user/appdata`. Păstrează maparea folderului existent când faci upgrade.
- **TrueNAS SCALE**: pune dataseturile de configurare și de transcodare pe un pool SSD.

## 2. Detectarea fișierelor noi {#2-detecting-new-files}

**Detectează fișiere noi** este implicit pe **Automat**: folderele de pe discurile locale folosesc notificări de modificare, care nu trezesc niciodată un disc adormit; folderele de pe partajări de rețea (căi `\\server\partajare` și mount-uri de rețea pe Linux) sunt verificate la fiecare **Interoghează la fiecare (minute)** (15 dacă nu schimbi, cel puțin 5). Fiecare verificare citește doar datele folderelor și scanează doar folderele care s-au schimbat, așa că filmele și episoadele noi de pe o partajare apar în acest interval. Dacă discurile NAS-ului intră în repaus, un interval mai lung (sau modul prietenos cu discurile) le lasă să se odihnească. Un folder de bibliotecă care nu poate fi accesat la pornirea Vibe (partajare offline, disc încă nemontat) este încercat din nou la câteva minute și scanat când revine.

## 3. Modul prietenos cu discurile {#3-disk-friendly-mode}

Activează **Atinge discurile media doar în fereastra de întreținere** și setează **Fereastra începe** și **Fereastra se termină** (de exemplu 02:00–05:00, ora serverului). Scanările programate, generarea miniaturilor și a previzualizărilor, detectarea intro-urilor, analiza DJ și detectarea HDR așteaptă apoi fereastra. Redarea, scanările manuale și scanările declanșate de modificări reale ale fișierelor nu sunt niciodată amânate.

**Profită de discurile treze** (activat implicit) rulează lucrul în așteptare al unui disc atunci când acesta se învârte oricum, de exemplu pentru că cineva se uită la ceva de pe el.

## 4. Starea discurilor (Linux, opțional) {#4-disk-state-linux-optional}

**Verifică dacă discurile dorm (Linux)** interoghează `hdparm` sau `smartctl` fără să trezească discul. În Docker, asta necesită acces la dispozitivele de disc. Fără aceste instrumente, discurile apar ca *Inactiv* sau *Necunoscut*; nu se strică nimic.

Cardul **Biblioteci și discuri** arată discurile fiecărei biblioteci și starea lor (*Activ*, *Inactiv*, *Standby (adormit)* sau *Necunoscut*).
