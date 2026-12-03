---
title: Furnizori de metadate și corectarea potrivirii
summary: Configurează TMDB și ceilalți furnizori de metadate, alege sursele de imagini și corectează potrivirile greșite.
section: admin
audience: admin
keywords: metadate, metadata, tmdb, thetvdb, fanart.tv, theaudiodb, musicbrainz, audnexus, omdb, lrclib, open library, google books, imagini, artwork, postere, corectează potrivirea, fix match, potrivire greșită, editează metadatele, blocare, reîmprospătează metadatele, ordinea episoadelor
related: admin-libraries, missing-items
order: 10
---

## Furnizori {#providers}

**TMDB** este sursa principală pentru filme și seriale: adaugă cheia API în **Administrare → Setări server → General**. Ceilalți furnizori sunt în **Administrare → Setări server → Metadate**:

| Furnizor | Completează | Cheie |
|---|---|---|
| TheTVDB | Seriale, inclusiv ordinea episoadelor de difuzare, DVD sau absolută | Obligatorie |
| fanart.tv | Logouri, clear art, fundaluri | Obligatorie (gratuită) |
| TheAudioDB | Biografii de artiști și imagini | Obligatorie |
| MusicBrainz | Id-uri de artiști și albume, genuri | Niciuna |
| Audnexus, Open Library, Google Books | Cărți audio, capitole | Niciuna (opțională pentru Google Books) |
| LRCLIB | Versuri sincronizate | Niciuna |
| OMDb | Notele IMDb, Rotten Tomatoes și Metacritic | Obligatorie |

Furnizorii rulează de sus în jos și completează doar câmpurile goale și neblocate. **Testează** verifică o cheie. După salvare, cheile nu mai pot fi citite, doar înlocuite. Furnizorii fără cheie sunt activați implicit.

**Sursa preferată pentru imagini** alege ce furnizor poate înlocui imaginile descărcate, pentru fiecare tip. Fișierele de imagini locale și imaginile pe care le-ai încărcat sau blocat nu sunt înlocuite niciodată.

## Corectarea unei potriviri greșite {#fixing-a-wrong-match}

1. Deschide titlul și alege **Editează metadatele → Corectează potrivirea…** (doar administratorii).
2. Caută la furnizor și alege intrarea corectă.
3. {{product}} renunță la vechea potrivire și la imaginile ei descărcate, apoi preia totul din nou. Câmpurile blocate și imaginile tale rămân.

La filme, adăugarea anului în numele folderului sau a `[tmdbid-12345]` previne de la bun început majoritatea potrivirilor greșite.

## Editarea manuală {#editing-by-hand}

**Editează metadatele** îți permite să schimbi titluri, descrieri, date și altele. Câmpurile editate sunt blocate, ca reîmprospătările să nu le suprascrie. **Încarcă imagini** înlocuiește posterele și fundalurile. **Reîmprospătează metadatele** pe un titlu sau **Reîmprospătează toate metadatele** pe o bibliotecă (**Administrare → Biblioteci → Mai multe**) preia din nou datele.
