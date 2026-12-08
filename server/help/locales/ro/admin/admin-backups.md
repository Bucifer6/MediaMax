---
title: Copii de rezervă și mutarea pe alt server
summary: Fă copii de rezervă ale serverului după un program, restaurează o copie și mută-te pe hardware nou.
section: admin
audience: admin
keywords: copie de rezervă, backup, restaurare, restore, program, folder de date, mutare, migrare, server nou, recuperare în caz de dezastru, configurație, config
related: admin-updates, admin-storage
order: 14
---

## Ce conține o copie de rezervă {#what-a-backup-contains}

O copie de rezervă este un singur fișier `.tar.gz` cu o copie consecventă a bazei de date (utilizatori, istoric de vizionare, setări, biblioteci), plus imagini, branding, avataruri, subtitrări și pluginuri. Media, cache-urile și înregistrările tale **nu** sunt incluse.

## Crearea copiilor de rezervă {#making-backups}

**Administrare → Copii de rezervă**:

- **Fă o copie acum** sau setează **Copii de rezervă automate**: **Copie de rezervă la fiecare (zile)** și **Păstrează cele mai noi** (cele mai vechi sunt șterse).
- **Descarcă** orice copie de rezervă ca să păstrezi un exemplar în altă parte.

Copiile de rezervă sunt stocate în folderul `backups` din folderul de date. Copiază regulat acest folder în afara mașinii (alt disc, o sarcină de snapshot pe NAS, stocare în cloud): o copie de rezervă pe același disc nu te ajută dacă discul se strică.

| Instalare | Folder de date |
|---|---|
| Docker / NAS | ce ai mapat la `/config` |
| Windows | `C:\ProgramData\Vibe` |
| Serviciu Linux | `/var/lib/vibe` |

Baza de date este `vibe.db` din folderul de date. Actualizarea unei instalări făcute înainte de redenumirea în Vibe mută
`C:\ProgramData\Kinora` (sau `\MediaMax`) în `C:\ProgramData\Vibe` și redenumește `mediamax.db` în `vibe.db`
automat; nu e nevoie să redenumești sau să muți nimic de mână. Copiile de rezervă făcute înainte de redenumire se restaurează normal.

Pe Windows doar SYSTEM, administratorii și contul sub care rulează {{product}} pot deschide folderul de date: cu aplicația
din zona de notificare, contul Windows care a rulat instalarea; cu serviciul în fundal, SYSTEM sau contul lui de serviciu.
Ceilalți utilizatori Windows ai PC-ului nu pot citi acolo baza de date sau copiile ei; folosește **Descarcă** ca să păstrezi
o copie în altă parte.

## Restaurarea {#restoring}

1. În **Administrare → Copii de rezervă**, alege **Restaurează** la o copie de rezervă sau **Restaurează din fișier** ca să încarci una.
2. Repornește serverul când ți se cere. Restaurarea se aplică la pornire și se păstrează o copie *Înainte de restaurare* cu ce a fost înlocuit.

## Mutarea pe altă mașină {#moving-to-another-machine}

1. Fă și descarcă o copie de rezervă.
2. Instalează {{product}} pe mașina nouă și deschide-l.
3. Restaurează acolo copia de rezervă și repornește.
4. Dacă media se află la alte căi pe mașina nouă, editează folderele fiecărei biblioteci în **Administrare → Biblioteci**.
