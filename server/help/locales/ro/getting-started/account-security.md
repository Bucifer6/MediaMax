---
title: Contul tău, parola și autentificarea în doi pași
summary: Schimbă-ți parola, activează autentificarea în doi pași și deconectează dispozitivele pe care nu le mai folosești.
section: getting-started
audience: everyone
keywords: parolă, password, 2fa, autentificare în doi pași, two-factor, totp, aplicație de autentificare, authenticator, coduri de recuperare, recovery codes, securitate, dispozitive, deconectare, cheie api, api key, subsonic
related: profiles, login-problems, apps-and-devices
order: 4
---

Toate acestea sunt în **Setări**. Sesiunile de profil nu au aceste opțiuni: trece mai întâi la profilul proprietarului contului.

## Schimbarea parolei {#changing-your-password}

Deschide **Setări → Securitate**, introdu parola actuală și de două ori pe cea nouă, apoi alege **Schimbă parola**. Celelalte dispozitive rămân conectate; deconectează-le din **Setări → Dispozitive** dacă bănuiești că altcineva știe parola veche.

## Autentificarea în doi pași {#two-factor-sign-in}

Autentificarea în doi pași îți cere, pe lângă parolă, un cod de 6 cifre dintr-o aplicație de autentificare (de exemplu Google Authenticator, Microsoft Authenticator, 1Password sau Aegis).

1. Mergi la **Setări → Securitate → Autentificare în doi pași** și activeaz-o.
2. Scanează codul QR cu aplicația de autentificare și scrie codul pe care îl afișează.
3. **Salvează codurile de recuperare** într-un loc sigur. Fiecare funcționează o singură dată, dacă îți pierzi telefonul.

La autentificare ți se va cere codul. Dacă ceasul telefonului e greșit, codurile sunt respinse: setează ora pe automat. Dacă pierzi și telefonul, și codurile de recuperare, roagă-l pe administratorul serverului să-ți reseteze autentificarea în doi pași.

## Dispozitive conectate {#signed-in-devices}

**Setări → Dispozitive** afișează fiecare browser și aplicație conectată la contul tău, cu data ultimei utilizări. Alege un dispozitiv ca să-l deconectezi; va trebui să se conecteze din nou.

## Aplicații de muzică și chei API {#music-apps-and-api-keys}

**Setări → Securitate** conține și **Chei API** (pentru instrumente și scripturi) și detaliile pentru aplicațiile de muzică Subsonic, precum Symfonium sau Feishin. Cu autentificarea în doi pași activată, conectează-te la aplicațiile de muzică cu o cheie API în loc de parolă.

## Prea multe parole greșite {#too-many-wrong-passwords}

După 5 parole greșite la rând, contul e blocat timp de 15 minute, indiferent de pe ce dispozitiv au venit încercările. Vezi [Nu mă pot conecta sau am fost blocat](help:login-problems).

## Ștergerea contului {#deleting-your-account}

**Setări → Securitate → Șterge-mi contul** (în aplicațiile pentru telefon și tabletă: **Setări → Securitatea contului**) șterge contul tău de pe acest server, cu profilurile, istoricul, listele, playlisturile, notele și setările lui. Introdu parola pentru confirmare; dacă te conectezi prin autentificare unică, scrie numele de utilizator. Acțiunea nu poate fi anulată.

Singurul administrator nu își poate șterge propriul cont: fă mai întâi pe altcineva administrator. Profilurile sunt șterse de contul căruia îi aparțin, în **Setări → Profiluri**. Administratorii pot șterge orice cont în **Administrare → Utilizatori**.
