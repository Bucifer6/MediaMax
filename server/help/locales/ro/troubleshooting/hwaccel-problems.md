---
title: Transcodarea hardware nu funcționează
summary: Detectarea hardware nu găsește niciun GPU, testele eșuează sau transcodările revin la procesor.
section: troubleshooting
audience: admin
keywords: accelerare hardware, hardware acceleration, gpu, placă video, nu funcționează, not working, permission denied, permisiune refuzată, renderD128, /dev/dri, vaapi, qsv, nvenc, nvidia-smi, eșuat, failed, revenire la software, software fallback, procesor, cpu 100%, detectează hardware-ul, detect hardware
related: admin-transcoding, why-transcoding
order: 9
---

Începe cu **Administrare → Setări server → Transcodare → Detectează hardware-ul**. Fiecare card arată ce funcționează sau eroarea exactă a ffmpeg.

## Niciun GPU găsit {#no-gpu-found}

| Configurație | Ce verifici |
|---|---|
| Docker, Intel/AMD | Containerul are `devices: - /dev/dri:/dev/dri`, iar `ls -l /dev/dri` pe gazdă arată `renderD128`. |
| Docker, NVIDIA | NVIDIA Container Toolkit este instalat, containerul are acces la GPU (`--gpus all`, capabilitățile `gpu,video`) și `nvidia-smi` funcționează în el. |
| Serviciu Linux | Utilizatorul serviciului este în grupurile `render` și `video`; driverul VA-API este instalat. |
| Windows | Driverul GPU este la zi. Cu mai multe GPU-uri, setează **Index GPU**. |
| Modele Synology cu AMD Ryzen | Fără GPU: folosește software-ul. |
| Raspberry Pi 5 | Fără encoder hardware: folosește software-ul și preferă redarea directă. |

## „permission denied” pe /dev/dri/renderD128 {#permission-denied-on-dev-dri-renderd128}

Utilizatorul serverului nu poate deschide GPU-ul. În Docker cu `PUID`/`PGID`, containerul intră singur în grupul potrivit; cu `user:` din Docker, adaugă `group_add` cu numărul grupului render (`stat -c %g /dev/dri/renderD128`). Pe Synology, rulează `sudo chmod 666 /dev/dri/renderD128` (și adaug-o ca sarcină la pornire, pentru că DSM o resetează).

## Testele trec, dar transcodările folosesc procesorul {#tests-pass-but-transcodes-use-the-cpu}

- Apasă **Folosește acesta** pe card **și** apoi **Salvează modificările**.
- Panoul afișează *„Hardware transcoding failed, used software”*: GPU-ul a eșuat pentru acel video. Caută eroarea ffmpeg în **Administrare → Activitate și jurnale → Jurnalul serverului**. HEVC pe 10 biți și tone mapping-ul HDR sunt adesea părțile care eșuează; dezactivează **Tone mapping pe GPU când e posibil** ca să păstrezi GPU-ul pentru codare.
- Pagina **Transcodare** afișează *„NVIDIA GeForce RTX 4070 nu mai funcționează (14:05).”*: placa a eșuat în timpul unui film și deocamdată nu mai primește altele. {{product}} o testează din nou singur și o folosește iar imediat ce trece testul.
- HEVC și AV1 nu sunt niciodată codate pe procesor; dacă GPU-ul nu le poate coda, se folosește H.264.

## După schimbarea driverelor sau a hardware-ului {#after-changing-drivers-or-hardware}

Rezultatele testelor sunt păstrate până când se schimbă o placă video, driverul ei sau ffmpeg. {{product}} verifică asta la fiecare pornire și la fiecare 6 ore și testează ce este diferit. Apasă **Rulează din nou detectarea** dacă nu vrei să aștepți.
