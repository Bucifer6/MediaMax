---
title: Folosește aplicațiile Jellyfin cu {{product}}
summary: Lasă oamenii să se uite și să asculte în aplicațiile Jellyfin oficiale, conectați cu contul lor {{product}}, până când aplicațiile {{product}} ajung în magazinele lor.
section: admin
audience: admin
keywords: aplicații jellyfin, conectare rapidă, site-ul web jellyfin, jellyfin, jellyfin apps, android tv, swiftfin, findroid, streamyfin, infuse, quick connect, jellyfin web, /jellyfin, 7359
related: admin-users, admin-network, admin-live-tv, apps-and-devices
order: 21
---

{{product}} poate răspunde aplicațiilor Jellyfin oficiale, ca oamenii să se uite și să asculte pe un televizor sau un telefon cu contul lor {{product}}, până când aplicațiile {{product}} ajung în magazinele lor.

## Pornește-l {#turn-on}

Deschide **Administrare → Aplicații Jellyfin** și pornește **Permite aplicațiile Jellyfin**.

- Este oprit implicit.
- Pornirea și oprirea apar în **Administrare → Activitate**.
- Cât timp este oprit, adresa nu răspunde nimic și aplicațiile nu se pot conecta. Pornește-l din nou și aplicațiile care erau conectate continuă de unde au rămas.

## Adresa {#address}

Dă oamenilor adresa afișată la **Adresa serverului** pe pagină. Se termină în `/jellyfin`, de exemplu `https://media.example.com/jellyfin` sau `http://192.168.1.20:8484/jellyfin`.

- Aplicațiile din aceeași rețea de acasă pot găsi și singure serverul (portul UDP 7359, doar cât timp comutatorul este pornit).
- Departe de casă, aplicațiile urmează aceleași reguli de acces la distanță ca {{product}}: vezi [Rețea și HTTPS](help:admin-network).

## Ce aplicații {#apps}

Făcut pentru:

- Jellyfin pentru Android TV (și pe Fire TV)
- Jellyfin pentru Android
- Jellyfin Mobile pentru iPhone și iPad
- Swiftfin

Ar trebui să meargă și: Findroid, Streamyfin, Infuse și site-ul web Jellyfin într-un browser, la `/jellyfin/web`.

Aplicațiile Emby nu sunt acceptate.

## Site-ul web Jellyfin și aplicațiile de telefon {#website}

Aplicațiile oficiale pentru Android și iPhone încarcă site-ul web Jellyfin de pe server. {{product}} îl descarcă o singură dată de pe site-ul Jellyfin când pornești comutatorul (aproximativ 285 MB de descărcat, aproximativ 58 MB păstrați) și îl verifică înainte să-l folosească. La **Site-ul web Jellyfin**, pagina arată progresul, Gata, sau eroarea cu **Încearcă din nou**.

Un server fără internet:

1. Descarcă `jellyfin_12.4.tar.gz` pe alt calculator.
2. Pe pagină, alege **Încarcă fișierul**, sau pune fișierul, cu exact acest nume, în dosarul de date al {{product}} (pagina arată calea completă) și alege **Folosește acest fișier**.

{{product}} citește doar acel fișier și îl verifică la fel. Site-ul web Jellyfin nu este livrat niciodată cu {{product}}, din cauza licenței Jellyfin.

## Conectarea {#sign-in}

- Oamenii se conectează cu numele de utilizator și parola {{product}}.
- **Quick Connect**: aplicația arată un cod; aprobă-l pe `/link` într-o aplicație sau un browser {{product}} deja conectat și alege acolo profilul.
- Profilurile, conturile cu conectare în doi pași și conturile cu autentificare unică (single sign-on) pot folosi doar Quick Connect.
- Quick Connect are nevoie ca **Coduri de conectare** să fie pornit în **Administrare → Studio de branding**.
- Aplicațiile Jellyfin conectate apar în dispozitivele persoanei și la **Aplicații Jellyfin conectate** pe pagină. Deconectarea unui dispozitiv de acolo deconectează aplicația.

## Ce primesc oamenii {#what-works}

- Filme, seriale, colecții, Continuă vizionarea și Urmează, căutare, genuri și persoane.
- Starea de vizionare, punctele de reluare și favoritele, comune cu aplicațiile {{product}}.
- Redare directă sau transcodarea proprie a {{product}}, cu alegerea sunetului și a subtitrărilor.
- Butoane de sărit peste intro și generic acolo unde {{product}} are marcaje.
- Previzualizări pe bara de derulare când trickplay este pornit în **Administrare → Setări server → Trickplay** și a fost generat.
- Muzică: albume, artiști, playlisturi, Instant Mix din radioul {{product}} și versuri.
- TV live pentru cei care au voie la TV live: canalele în ordinea fiecăruia, ghidul, înregistrările și programarea. Doar cei care au voie să înregistreze pot înregistra.

Accesul la biblioteci, limitele parentale, etichetele blocate, programul de vizionare, limitele de fluxuri și permisiunea de transcodare ale fiecărui utilizator se aplică exact ca în {{product}}.

## Ce nu este acceptat {#not-supported}

- Administrarea serverului dintr-o aplicație Jellyfin sau din panoul Jellyfin: arată pagini doar pentru citire și „Gestionează asta în {{product}}”.
- SyncPlay.
- Controlul altui dispozitiv („Redă pe”).
- Descărcările și sincronizarea offline în aplicațiile Jellyfin.
- Opțiunea „player extern” din Jellyfin pentru Android.
- Editorul de metadate Jellyfin, căutarea de subtitrări, pluginurile și editarea versurilor.
- Schimbarea parolelor sau a imaginilor.
