---
title: Utilizatori, permisiuni, invitații și profiluri
summary: Adaugă utilizatori, invită oameni printr-un link, setează ce poate face fiecare cont și gestionează profilurile, inclusiv pe cele pentru copii.
section: admin
audience: admin
keywords: utilizatori, users, adaugă utilizator, add user, invitație, invite, link de invitație, permisiuni, permissions, acces la biblioteci, limită de vârstă, clasificare, control parental, parental controls, copii, kids, profiluri, profiles, fluxuri, streams, transcodare, transcoding, doar acasă, home only, descărcări, downloads, tv live, live tv, dvr, manager de cereri, dezactivare, resetare autentificare în doi pași, 2fa, sso, oidc
related: profiles, admin-requests, admin-setup
order: 3
---

## Adăugarea persoanelor {#adding-people}

- **Adaugă utilizator** (**Administrare → Utilizatori**): creezi tu un cont și îi dai persoanei parola.
- **Invitații** (**Administrare → Invitații → Invitație nouă**): creezi un link pe care persoana îl deschide ca să-și facă singură contul. Alege la **Utilizatorii noi primesc** ce primesc aceștia, cât timp funcționează linkul (**Expiră după**: 1, 7, 30 sau 90 de zile ori niciodată) și **Utilizări maxime**. Apoi **Copiază linkul** și trimite-l.
- **Autentificare unică (SSO)**: **Administrare → Setări server → SSO** le permite oamenilor să se autentifice prin furnizorul tău OpenID Connect (Authentik, Authelia, Keycloak…).

## Permisiuni {#permissions}

Deschide un utilizator în **Administrare → Utilizatori** ca să setezi:

| Setare | Efect |
|---|---|
| **Administrator** | Acces complet la setările serverului, la utilizatori și la branding. |
| **Acces la biblioteci** | Ce biblioteci vede utilizatorul. |
| **Clasificare maximă de vârstă** | Titlurile cu o clasificare peste aceasta sunt ascunse. **Ascunde titlurile neclasificate** ascunde titlurile fără clasificare. |
| **TV live**, **Înregistrare DVR**, **Descărcări** | Activează sau dezactivează fiecare funcție. |
| **Permite transcodarea** | Când e dezactivată, este permisă doar redarea directă. |
| **Permite streamingul în afara rețelei de acasă** | Când e dezactivată, contul funcționează doar acasă. |
| **Fluxuri simultane maxime** | Gol pentru nelimitat. Comun pentru toate profilurile contului. |
| **Permisiuni pentru cereri** și cotă | Pe tip (filme, seriale, 4K, muzică, cărți): *Nu*, *Cere* sau *Automat* (aprobare automată). |
| **Gestionează cererile** | Aprobă și refuză cererile tuturor fără să fie administrator. |
| **Dezactivat** | Blochează autentificarea și revocă accesul. |

Selectează mai mulți utilizatori ca să folosești **Editare în masă** și folosește **Permisiuni implicite** pentru conturile noi. Meniul **Mai multe** conține **Resetează autentificarea în doi pași** pentru cineva care și-a pierdut aplicația de autentificare.

## Profiluri {#profiles}

Proprietarii conturilor își adaugă singuri profilurile (**Setări → Profiluri**). În **Administrare → Utilizatori**, profilurile sunt afișate sub proprietarul lor. **Setări profil** stabilește:

- **Profiluri per cont** (implicit 6) și dacă profilurile sunt permise deloc;
- **Limită de vârstă implicită pentru profilurile copiilor** dacă profilurile noi pentru copii ascund titlurile neclasificate și dacă **omit muzica explicită** (pornit implicit: melodiile marcate explicit sunt ascunse și nu se redau niciodată; fiecare profil are propriul comutator **Omite muzica explicită**);
- **Profilurile pentru copii pot viziona TV live** (canalele nu au clasificări de vârstă, așa că setarea e dezactivată implicit).

Un profil nu primește niciodată mai mult decât proprietarul său: câștigă limita de vârstă mai strictă, iar accesul la biblioteci este un subset al celui al proprietarului.

## Profiluri fără parolă {#passwordless-profiles}

**Administrare → Setări server → General → Permite profiluri fără parolă** permite deschiderea conturilor fără parolă care nu sunt de administrator din selectorul de profiluri, opțional cu un PIN. Administratorii au mereu nevoie de o parolă.
