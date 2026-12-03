---
title: Cereri, aplicații *arr, descărcări și notificări
summary: Conectează Radarr, Sonarr, Lidarr și Readarr, setează cote și aprobarea cererilor, urmărește descărcările și trimite notificări.
section: admin
audience: admin
keywords: cereri, requests, radarr, sonarr, lidarr, readarr, bazarr, arr, automatizare media, media automation, cotă, quota, aprobare automată, auto-approve, descărcări, downloads, coadă, queue, calendar, dorite, wanted, notificări, notifications, discord, slack, telegram, ntfy, gotify, pushover, email, e-mail, smtp, webhook, overseerr, jellyseerr, listă neagră, blacklist
related: requesting, admin-users, problem-with-a-title
order: 11
---

## 1. Conectează aplicațiile *arr {#1-connect-your-arr-apps}

**Administrare → Setări server → Automatizare media (*arr)**: adaugă Radarr (filme), Sonarr (seriale), Lidarr (muzică), Readarr (cărți) sau Bazarr (subtitrări) cu URL-ul și cheia API, apoi alege profilul de calitate și folderul rădăcină. Marchează un al doilea Radarr sau Sonarr ca **4K** pentru cererile 4K. Mapările de căi traduc căile aplicației *arr în căile pe care le vede {{product}}.

{{product}} îi dă fiecărei aplicații *arr un webhook, astfel încât descărcările terminate să fie importate și scanate imediat.

## 2. Activează cererile {#2-turn-on-requests}

**Administrare → Setări server → Cereri**:

- **Activează cererile** (funcția Descoperă trebuie să fie și ea activă în **Studio de branding → Funcții**).
- **Cotă implicită**: câte cereri pe tip în câte zile, pentru utilizatorii care nu au o cotă proprie.
- **Managerii de cereri nu au cotă**, **Fără cotă pentru tipurile aprobate automat**.
- **Aprobă automat titlurile bine cotate**: aprobă cererile de filme și seriale cu cel puțin această notă pe TMDB.
- **Ascunde implicit în Descoperă titlurile aflate deja în bibliotecă**.

Filmele și serialele au nevoie de o cheie API TMDB. Cine poate cere ce și ale cui cereri sunt aprobate automat se setează pentru fiecare utilizator în **Administrare → Utilizatori** (vezi [Utilizatori și permisiuni](help:admin-users)).

## 3. Gestionează cererile {#3-handle-requests}

Pagina **Cereri** listează cererile tuturor. **Aprobă** sau **Refuză** (cu un motiv), schimbă sezoanele sau **Setări de descărcare personalizate**, folosește acțiunile în masă și gestionează lista neagră. Utilizatorii cu **Gestionează cererile** pot face asta fără să fie administratori. Pagina **Probleme** conține problemele raportate de oameni.

## Panoul de descărcări {#downloads-dashboard}

**Administrare → Descărcări** arată starea fiecărei aplicații *arr și file pentru **Coadă** (reîmprospătată la fiecare 10 secunde), **Calendar** și **Dorite**.

## Notificări {#notifications}

**Administrare → Setări server → Notificări**: adaugă Discord, Slack, Telegram, ntfy, Gotify, Pushover, Email (SMTP) sau un webhook JSON și alege evenimentele: cerere nouă, aprobată, refuzată, disponibilă, eșuată, comentarii, problemă nouă, rezolvată și așa mai departe. Utilizatorii primesc notificări și în clopoțelul din partea de sus a ecranului.
