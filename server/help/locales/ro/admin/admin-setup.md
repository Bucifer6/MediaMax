---
title: Configurarea inițială
summary: Ce face asistentul de configurare și ce să configurezi în continuare.
section: admin
audience: admin
keywords: configurare, setup, asistent, wizard, instalare, install, prima pornire, first run, cont de administrator, admin account, numele serverului, server name, url public, public url, tmdb, primii pași, getting started
related: admin-libraries, admin-users, admin-network
order: 1
---

Prima dată când deschizi un server nou, asistentul de configurare îți cere:

1. **Numele serverului**: afișat în fiecare aplicație. Îl poți schimba mai târziu în **Administrare → Studio de branding**.
2. **Creează contul de administrator**: acest cont gestionează serverul, utilizatorii și brandingul. Folosește o parolă puternică; administratorii au mereu nevoie de una.
3. **Adaugă prima bibliotecă**: un folder cu filme, seriale, muzică sau fotografii (vezi [Biblioteci, scanare și denumirea folderelor](help:admin-libraries)).
4. **TV live și IPTV**: opțional; alege **Sari deocamdată** dacă nu ai nevoie.

Deschis prin adresa lui din rețeaua de acasă, asta e tot ce cere. Deschis altfel (prin domeniul lui, printr-un proxy invers, sau din afara rețelei), pasul contului de administrator cere și un **cod de configurare** de unică folosință: Vibe îl scrie în jurnal la pornire și îl păstrează în `setup-code.txt` în dosarul lui de date până când serverul e configurat. Așa nimeni altcineva nu poate revendica un server nou înaintea ta.

## Pașii următori {#next-steps}

| Ce faci | Unde |
|---|---|
| Adaugă o cheie API TMDB pentru postere, rezumate și distribuție (gratuită pentru uz personal) | **Administrare → Setări server → General** |
| Setează **URL public** dacă oamenii se vor conecta din afară | **Administrare → Setări server → General** |
| Decide cum ajung oamenii la server (direct, prin propriul proxy sau cu HTTPS integrat) | **Administrare → Rețea și HTTPS** ([ghid](help:admin-network)) |
| Activează transcodarea hardware | **Administrare → Setări server → Transcodare** ([ghid](help:admin-transcoding)) |
| Invită familia și prietenii | **Administrare → Invitații** ([ghid](help:admin-users)) |
| Personalizează-l: logo, culori, rânduri pe pagina principală | **Administrare → Studio de branding** ([ghid](help:admin-branding)) |
| Programează copiile de rezervă | **Administrare → Copii de rezervă** ([ghid](help:admin-backups)) |

## Panoul de administrare {#the-admin-dashboard}

**Administrare → Prezentare generală** arată cine se uită acum (cu metoda de redare și motivul pentru care ceva se transcodează), numărul de titluri din biblioteci, spațiul pe disc și activitatea recentă. Fiecare stream arată lățimea de bandă pe care o folosește și viteza conexiunii spectatorului, măsurată după cât de repede se descarcă videoclipul, cu un avertisment când conexiunea e abia mai rapidă decât streamul; selectează un titlu ca să-l deschizi. **Lățime de bandă** arată ce transmite serverul acum, împărțit între rețeaua de acasă și spectatorii de la distanță, cu un grafic al ultimelor 24 de ore (sau un tabel: **Afișează ca tabel**). Totul se găsește și în **Administrare → Activitate și jurnale**.
