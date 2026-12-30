---
title: Actualizarea {{product}} și obținerea de asistență
summary: Cum actualizezi serverul pe Docker, Windows și Linux și cum colectezi informații de diagnostic pentru un raport de eroare.
section: admin
audience: admin
keywords: actualizare, update, upgrade, versiune, version, actualizează acum, update now, actualizări automate, automatic updates, instalează automat actualizările, cerere de permisiune, permission prompt, uac, caută actualizări, check for updates, github, docker pull, lansare, release, versiune nouă, versiune preliminară, pre-release, diagnostic, diagnostics, jurnale, logs, raport de eroare, bug report, asistență, suport, support, zip
related: admin-backups, admin-setup
order: 17
---

Rulezi versiunea **{{version}}**. Versiunea este afișată în **Administrare → Prezentare generală**.

## Găsirea versiunilor noi {#finding-new-versions}

{{product}} caută o versiune nouă pe GitHub la fiecare 12 ore. Când există una, **Administrare → Prezentare generală** afișează un banner,
iar **Administrare → Actualizări** arată noua versiune și notele ei de lansare. Apasă **Verifică acum** ca să cauți imediat.
Dezactivează **Caută automat versiuni noi** pe acea pagină ca să oprești verificările sau activează **Include
versiunile preliminare** ca să ți se ofere și versiunile de test.

## Actualizări automate (Windows) {#automatic-updates-windows}

Pe un server instalat cu programul de instalare pentru Windows, **Instalează automat actualizările** (în **Administrare → Actualizări**, activată
implicit) instalează singur o versiune nouă de îndată ce nu se mai redă și nu se mai înregistrează nimic. Nu trebuie să stea nimeni lângă server,
iar Windows nu afișează nicio cerere de permisiune, atât în modul aplicație în tray, cât și în modul serviciu în fundal. Dezactiveaz-o ca să instalezi doar
când apeși **Actualizează acum**. O versiune care nu reușește să se instaleze este reîncercată cel mai devreme peste o zi; motivul
este afișat în **Administrare → Actualizări**.

## Actualizează acum (Windows) {#update-now-windows}

Pe un server instalat cu programul de instalare pentru Windows, apasă **Actualizează acum** în **Administrare → Actualizări** (din orice
browser; nu trebuie să fii lângă server). Noul program de instalare este descărcat din versiunea publicată pe GitHub, verificat
cu fișierul `SHA256SUMS.txt` al versiunii și rulat. Instalarea oprește {{product}}, instalează noua versiune în același folder
(păstrând modul aplicație în tray sau serviciu în fundal și portul) și îl pornește din nou. Redarea se oprește pentru un minut sau două,
iar pagina se reîncarcă atunci când serverul revine.

Instalarea înregistrează o sarcină programată **Vibe updater** care rulează ca SYSTEM și pe care utilizatorii autentificați o pot porni, dar nu o pot
modifica. Actualizările trec prin ea, așa că Windows nu cere permisiunea. Instalează doar o versiune oficială mai nouă
de pe GitHub care corespunde sumei sale de control. Descărcarea, jurnalul (`setup.log`) și ultimul rezultat se află în folderul `updates`
din folderul programului {{product}}.

- **Instalat înainte să existe sarcina de actualizare, mod aplicație în tray:** prima actualizare tot face ca Windows de pe server
  să ceară permisiunea (dacă alegi **Nu**, actualizarea se anulează). Acea actualizare adaugă sarcina, iar cele următoare nu mai cer nimic.
- **Același caz, mod serviciu în fundal:** instalarea rulează fără să întrebe, printr-o sarcină programată unică **Vibe update**.
- **Folderul programului nu poate fi protejat, mod aplicație în tray** (de exemplu pe un disc fără permisiuni, cum este exFAT): pe un astfel de PC nu există
  sarcina de actualizare. Acolo actualizările nu se instalează singure, iar la **Actualizează acum** Windows cere permisiunea de fiecare dată.
  Ca să schimbi asta, dezinstalează {{product}} (păstrează-ți datele) și instalează-l din nou în `Program Files`.
- Dacă serverul nu revine, vezi `updates\setup.log` din folderul programului (sau `Setup Log *.txt` din
  folderul temporar Windows) ori rulează manual programul de instalare de pe pagina versiunii.

Alte instalări nu se pot înlocui singure (o imagine de container sau fișiere de program pe care doar un administrator le poate scrie), așa că
**Administrare → Actualizări** afișează în schimb pașii de mai jos.

## Înainte de actualizare {#before-updating}

Fă o copie de rezervă în **Administrare → Copii de rezervă** (vezi [Copii de rezervă](help:admin-backups)).

## Actualizarea manuală {#updating-by-hand}

| Instalare | Cum |
|---|---|
| **Kit de implementare** (`install.sh`) | `sudo /opt/vibe/install.sh --upgrade` (`/opt/vibe` pentru instalările făcute înainte de redenumire). Poate rula și singur, săptămânal (`--auto-upgrade`). |
| **Docker Compose** | `docker compose pull && docker compose up -d` |
| **Docker** | Descarcă noua imagine, apoi șterge și recreează containerul cu aceleași volume. |
| **NAS** (Synology, Unraid, TrueNAS…) | Actualizează containerul din managerul de containere sau de aplicații al NAS-ului. |
| **Windows** | Apasă **Actualizează acum** în **Administrare → Actualizări** sau rulează tu noul `vibe-<version>-windows-x64-setup.exe`: oprește Vibe, îl actualizează în folderul în care se află deja și îl pornește din nou. Cu arhiva zip portabilă, extrage noua versiune și rulează din nou `install-service.ps1` din ea (fără serviciu, închide-l și înlocuiește fișierele). Datele tale din `C:\ProgramData\Vibe` sunt păstrate. |
| **Binar Linux** | `sudo systemctl stop vibe`, șterge vechiul folder `web`, copiază fișierele noii versiuni peste cele vechi, apoi `sudo systemctl start vibe`. |

Baza de date este actualizată automat la prima pornire. Aplicația web, aplicațiile pentru televizoarele Samsung și LG și acest Centru de ajutor se actualizează odată cu serverul. Notele de lansare ale versiunii pe care o rulează serverul se află în partea de jos a paginii **Administrare → Actualizări**.

## Descărcarea informațiilor de diagnostic {#downloading-diagnostics}

Când ceri ajutor, **Administrare → Activitate și jurnale → Descarcă diagnosticul** creează un ZIP cu:

- versiunea, sistemul de operare, procesorul, memoria și spațiul pe disc;
- versiunea ffmpeg și ultimul raport **Detectează hardware-ul**;
- cât de repede convertesc filme acest server și alte calculatoare și unde au ajuns ultimele filme (fără titlurile lor);
- modul de rețea, numărul de titluri din biblioteci și rezultatele sarcinilor programate;
- setările, cu **fiecare parolă, cheie API, token și URL de webhook eliminate**;
- jurnalele recente ale serverului, cu tokenurile și datele de autentificare eliminate.

Uită-te prin el înainte să-l partajezi; poate conține totuși titluri de filme și nume de spectatori (jurnalele spun cine ce a văzut), nume de biblioteci și de calculatoare, căi de foldere și adrese IP.
