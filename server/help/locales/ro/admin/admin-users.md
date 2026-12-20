---
title: Utilizatori, permisiuni, invitații și profiluri
summary: Adaugă utilizatori, invită oameni printr-un link, setează ce poate face fiecare cont și gestionează profilurile, inclusiv pe cele pentru copii.
section: admin
audience: admin
keywords: utilizatori, users, adaugă utilizator, add user, invitație, invite, link de invitație, permisiuni, permissions, acces la biblioteci, limită de vârstă, clasificare, etichete blocate, etichete permise, program de vizionare, control parental, parental controls, copii, kids, profiluri, profiles, fluxuri, streams, transcodare, transcoding, doar acasă, home only, descărcări, downloads, tv live, live tv, dvr, manager de cereri, dezactivare, resetare autentificare în doi pași, 2fa, sso, oidc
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

## Control parental {#parental-controls}

Pe lângă limita de vârstă, **Controlul parental** al unui utilizator (îl deschizi din **Administrare → Utilizatori**; fiecare profil îl are pe al său, setat de administrator sau de proprietarul contului din **Setări → Profiluri**) cuprinde:

- **Etichete blocate**: titlurile cu oricare dintre aceste etichete sunt ascunse peste tot (navigare, căutare, Acasă, pagina lor) și nu pornesc niciodată. Etichetele unui serial sau album se aplică și sezoanelor, episoadelor și melodiilor sale.
- **Etichete permise**: imediat ce adaugi una, utilizatorul vede doar titlurile care au cel puțin una dintre ele (sau al căror serial sau album are una). Colecțiile și playlisturile rămân, arătând doar ce este permis.
- **Program de vizionare**: zilele și orele în care poate porni redarea, după ora serverului. În afara oricărui interval orar, utilizatorul se poate conecta și poate naviga, dar orice încearcă să redea este refuzat cu *Vizionarea nu este permisă la această oră*, iar un flux care rulează deja se oprește în cel mult un minut după ce se termină intervalul. Fără intervale orare, oricând. Un interval care trece de miezul nopții înseamnă două intervale (de exemplu de la 18:00 la 24:00, apoi de la 00:00 la 01:00 a doua zi).

Etichetele sunt genurile afișate pe titluri (Horror, Animație, Familie…), indiferent de majuscule. Etichetele blocate au prioritate față de cele permise. Administratorii nu sunt niciodată limitați de aceste setări.

## Profiluri {#profiles}

Proprietarii conturilor își adaugă singuri profilurile (**Setări → Profiluri**). În **Administrare → Utilizatori**, profilurile sunt afișate sub proprietarul lor. **Setări profil** stabilește:

- **Profiluri per cont** (implicit 6) și dacă profilurile sunt permise deloc;
- **Limită de vârstă implicită pentru profilurile copiilor** dacă profilurile noi pentru copii ascund titlurile neclasificate și dacă **omit muzica explicită** (pornit implicit: melodiile marcate explicit sunt ascunse și nu se redau niciodată; fiecare profil are propriul comutator **Omite muzica explicită**);
- **Profilurile pentru copii pot viziona TV live** (canalele nu au clasificări de vârstă, așa că setarea e dezactivată implicit).

Un profil nu primește niciodată mai mult decât proprietarul său: câștigă limita de vârstă mai strictă, accesul la biblioteci este un subset al celui al proprietarului, iar etichetele blocate, etichetele permise și programul de vizionare ale proprietarului se aplică profilului pe lângă ale sale.

## Profiluri fără parolă {#passwordless-profiles}

**Administrare → Setări server → General → Permite profiluri fără parolă** permite deschiderea conturilor fără parolă care nu sunt de administrator din selectorul de profiluri, opțional cu un PIN. Administratorii au mereu nevoie de o parolă.
