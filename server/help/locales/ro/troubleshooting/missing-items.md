---
title: Titluri lipsă sau potriviri greșite
summary: De ce un film, un serial sau un album nu apare ori are posterul și descrierea greșite.
section: troubleshooting
audience: everyone
keywords: lipsă, lipsește, nu apare, nu găsesc, poster greșit, potrivire greșită, wrong match, film greșit, metadate, metadata, scanare, scan, bibliotecă, ascuns, clasificare, rating, episoade lipsă, duplicat
related: problem-with-a-title, admin-libraries, admin-metadata
order: 7
---

## Pentru toată lumea {#for-everyone}

- **Caută-l.** **Căutare** acoperă toate bibliotecile pe care le vezi.
- **Poate nu ai acces.** Administratorul decide ce biblioteci vezi, iar o clasificare maximă a conținutului ascunde titlurile de deasupra ei (și, dacă e setat așa, titlurile fără clasificare). Profilurile pentru copii au și ele o limită de clasificare.
- **Poate nu a fost adăugat încă.** Fișierele noi apar după următoarea scanare. Dacă serverul tău acceptă cereri, îl poți cere din **Descoperă**.
- **Poster sau descriere greșite?** [Spune-i administratorului](help:problem-with-a-title) ca să corecteze potrivirea.

## Pentru administratori {#for-admins}

### Un titlu nu apare {#a-title-doesn-t-appear}

1. Verifică dacă fișierul se află într-unul din folderele bibliotecii și dacă serverul îl poate citi (în Docker folderul trebuie montat, iar utilizatorul containerului are nevoie de drept de citire).
2. Apasă **Scanează** pe bibliotecă în **Administrare → Biblioteci**.
3. Verifică dacă numele respectă tiparul așteptat, de exemplu `Movies/Title (Year)/Title (Year).mkv` și `Show (Year)/Season 01/Show - S01E01.mkv`. Folderele numite `Trailers`, `Extras`, `Featurettes` sau `Samples` sunt tratate ca materiale extra, nu ca titluri.
4. Caută erori de scanare în **Administrare → Activitate și jurnale → Jurnalul serverului**.

### Potrivire greșită {#wrong-match}

Deschide titlul, alege **Editează metadatele → Corectează potrivirea…** și selectează intrarea corectă. Ca să nu se mai întâmple, adaugă anul în numele folderului sau `[tmdbid-12345]`.

### Episoade în ordinea greșită {#episodes-in-the-wrong-order}

Pentru serialele care folosesc numerotarea DVD sau absolută (des întâlnită la anime), activează TheTVDB în **Administrare → Setări server → Metadate**, apoi deschide serialul, alege **Editează metadatele** și setează **Ordinea episoadelor** la *Ordinea DVD* sau *Ordine absolută (anime)*.

Vezi [Biblioteci, scanare și denumirea folderelor](help:admin-libraries) și [Furnizori de metadate și Corectează potrivirea](help:admin-metadata).
