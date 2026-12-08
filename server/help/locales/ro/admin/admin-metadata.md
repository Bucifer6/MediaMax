---
title: Furnizori de metadate și corectarea potrivirii
summary: Configurează TMDB și ceilalți furnizori de metadate, alege sursele de imagini și corectează potrivirile greșite.
section: admin
audience: admin
keywords: metadate, metadata, tmdb, thetvdb, fanart.tv, theaudiodb, musicbrainz, acoustid, listenbrainz, last.fm, recunoașterea melodiilor, recunoaște muzica, audnexus, omdb, lrclib, open library, google books, imagini, artwork, postere, corectează potrivirea, fix match, potrivire greșită, editează metadatele, blocare, reîmprospătează metadatele, ordinea episoadelor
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
| AcoustID | Identifică melodiile după sunet (**Identificarea muzicii**, în partea de jos a paginii) | Obligatorie (gratuită) |
| ListenBrainz | Etichete ale melodiilor și artiști similari pentru recunoașterea melodiilor, cât timp MusicBrainz este activat | Niciuna |
| Last.fm (etichete) | Etichete ale melodiilor pentru recunoașterea melodiilor | Cheia API Last.fm din **Administrare → Setări server → Last.fm** |
| Audnexus, Open Library, Google Books | Cărți audio, capitole | Niciuna (opțională pentru Google Books) |
| LRCLIB | Versuri sincronizate | Niciuna |
| OMDb | Notele IMDb, Rotten Tomatoes și Metacritic | Obligatorie |

Furnizorii rulează de sus în jos și completează doar câmpurile goale și neblocate. **Testează** verifică o cheie. După salvare, cheile nu mai pot fi citite, doar înlocuite. Furnizorii fără cheie sunt activați implicit.

**Sursa preferată pentru imagini** alege ce furnizor poate înlocui imaginile descărcate, pentru fiecare tip. Fișierele de imagini locale și imaginile pe care le-ai încărcat sau blocat nu sunt înlocuite niciodată.

## Recunoașterea melodiilor {#song-recognition}

**Recunoașterea melodiilor** ține radioul, mixurile, **DJ-ul tău** și **Făcute pentru tine** în felul potrivit de muzică. Se află în **Administrare → Setări server → Metadate → Identificarea muzicii** și este activată implicit. La fiecare 12 ore, sau când apeși **Recunoaște acum**, caută melodiile online:

- **MusicBrainz**: genurile și etichetele fiecărei melodii, după id-ul de înregistrare MusicBrainz sau, dacă lipsește, printr-o căutare strictă după artist și titlu. Doar cât timp furnizorul MusicBrainz este activat.
- **ListenBrainz**: etichetele melodiilor care au deja un id de înregistrare MusicBrainz în biblioteca ta (o melodie găsită doar prin căutarea MusicBrainz nu primește niciuna), plus artiștii similari. Doar cât timp furnizorul MusicBrainz este activat.
- **Last.fm**: etichetele principale ale fiecărei melodii, după artist și titlu. Doar când este setată o cheie API Last.fm în **Administrare → Setări server → Last.fm**.
- **AcoustID**: melodiile fără id de înregistrare MusicBrainz sunt mai întâi identificate după sunet, doar când AcoustID are o cheie și **Identifică automat piesele fără etichete** este activat. O melodie care are deja etichete de artist și titlu primește doar id-ul (pentru potriviri cu scorul de cel puțin 0,9) și își păstrează titlul; melodiile fără etichete sunt identificate ca înainte.

Se trimite doar identitatea melodiilor: amprente audio, id-uri MusicBrainz, artist și titlu. Nimic despre utilizatorii tăi, ce ascultă sau ce le place.

Genurile afișate în bibliotecă nu se schimbă niciodată, iar fișierele nu sunt modificate niciodată: ce se găsește doar ghidează radioul, mixurile, DJ-ul tău și Făcute pentru tine. Dacă ai editat genurile unei melodii în **Editează metadatele**, ceea ce le blochează, pentru acea melodie contează doar acele genuri, iar etichetele de Crăciun găsite online sunt ignorate; marcheaz-o singur cu **Muzică de Crăciun** în fereastra de editare.

Contoarele arată piesele tale, câte sunt identificate, câte au genuri proprii de la aceste servicii, câți artiști sunt legați de artiști similari, câte piese au sunetul măsurat, câte au un stil învățat din sunet și **acuratețea învățării**, adică cât de des a avut dreptate pe piese pe care nu le văzuse, la toate predicțiile sale (*încă nu* înainte de prima rulare). Nu este pragul de 85 % de mai jos, care se judecă doar pe predicțiile sigure, așa că un învățător de încredere poate arăta un număr mai mic. Dezactivarea opțiunii **Recunoaște melodiile online** oprește toate aceste căutări. Sarcina **Identifică piesele fără etichete** și identificarea de după fiecare scanare urmează doar **Identifică automat piesele fără etichete**, nu acest comutator.

**Sunet și stiluri învățate.** Sarcina **Analizează muzica pentru modul DJ** (la fiecare 6 ore) măsoară și cum sună fiecare piesă și, pe baza asta, învață stilul pieselor fără etichete de gen utile, de exemplu fără etichete sau doar cu genul albumului. După o actualizare, îți măsoară piesele existente în fundal, câteva mii la fiecare rulare, așa că o bibliotecă mare are nevoie de mai multe rulări. Totul se întâmplă pe serverul tău și nu se trimite nimic nicăieri. Stilurile învățate doar umplu golurile: nu înlocuiesc niciodată genurile proprii ale piesei când diferă de cele ale albumului (un gen care doar repetă genul albumului se socotește ca al albumului), etichetele ei online sau genurile editate de tine. Cât timp învățarea nu s-a dovedit bună, adaugă stiluri doar pieselor care nu primesc niciun gen de la album sau artist. Are prioritate față de genurile pe care piesa doar le moștenește de la album sau artist numai după ce s-a dovedit bună pe piese nevăzute: predicțiile sigure au dreptate cel puțin 85 % din timp, la fel și predicțiile sigure care contrazic albumul sau artistul piesei.

## Corectarea unei potriviri greșite {#fixing-a-wrong-match}

1. Deschide titlul și alege **Editează metadatele → Corectează potrivirea…** (doar administratorii).
2. Caută la furnizor și alege intrarea corectă.
3. {{product}} renunță la vechea potrivire și la imaginile ei descărcate, apoi preia totul din nou. Câmpurile blocate și imaginile tale rămân.

La filme, adăugarea anului în numele folderului sau a `[tmdbid-12345]` previne de la bun început majoritatea potrivirilor greșite.

## Editarea manuală {#editing-by-hand}

**Editează metadatele** îți permite să schimbi titluri, descrieri, date și altele. Câmpurile editate sunt blocate, ca reîmprospătările să nu le suprascrie. **Încarcă imagini** înlocuiește posterele și fundalurile. **Reîmprospătează metadatele** pe un titlu sau **Reîmprospătează toate metadatele** pe o bibliotecă (**Administrare → Biblioteci → Mai multe**) preia din nou datele.
