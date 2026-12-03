---
title: Subtitrări din imagini (OCR)
summary: Transformă subtitrările-imagine de pe Blu-ray, DVD și din transmisii în piste text cu Tesseract, ca telefoanele și televizoarele să afișeze text în loc să le încorporeze în imagine.
section: admin
audience: admin
keywords: subtitrări, ocr, tesseract, pgs, sup, vobsub, dvd, dvb, bitmap, subtitrări imagine, burn-in, încorporare, transformă în text, pistă text, sarcină programată
related: admin-transcoding, admin-ai, subtitles, why-transcoding
order: 20
---

Subtitrările Blu-ray (PGS), DVD (VobSub) și din transmisiile DVB sunt **imagini**, nu text. Playerul web desenează
singur PGS, dar subtitrările DVD și DVB, precum și PGS în aplicațiile de telefon și TV, trebuie desenate în video de
către server („încorporate în imagine”), ceea ce costă o transcodare. {{product}} poate citi aceste imagini cu programul
OCR gratuit **Tesseract** și poate salva ce citește ca pistă text obișnuită. Spectatorii o văd apoi în fiecare player
ca, de exemplu, **English (OCR)**: desenată în propriul stil de subtitrare, căutabilă, cu filtru pentru înjurături și
fără transcodare.

## Instalarea Tesseract {#installing-tesseract}

Tesseract este opțional și nu face parte din {{product}}. Instalează-l cu managerul de pachete, împreună cu datele de
limbă de care ai nevoie:

- Debian / Ubuntu: `apt install tesseract-ocr tesseract-ocr-eng tesseract-ocr-ron`
- macOS: `brew install tesseract tesseract-lang`
- Windows: programul de instalare de la proiectul Tesseract (versiunile UB Mannheim), cu limbile de care ai nevoie
  bifate.
- Docker: Tesseract nu e în imagine; construiește-ți propria imagine `FROM` ea, cu `apt-get install tesseract-ocr`
  adăugat.

{{product}} găsește `tesseract` în PATH. Dacă e în altă parte, setează variabila de mediu `VIBE_TESSERACT` la calea lui
completă și repornește {{product}} (din motive de securitate, paginile de administrare nu pot alege un program de
rulat). **Setări server → Subtitrări** arată dacă a fost găsit, versiunea lui și limbile instalate.

Fiecare pistă este citită cu datele de limbă corespunzătoare (româna cu `ron`, germana cu `deu`, …). Când acele date nu
sunt instalate, pista este citită cu engleza, iar lucrarea spune ce date de limbă lipsesc; instalează-le și transformă
din nou pista pentru rezultate mai bune.

## Transformarea subtitrărilor {#converting-subtitles}

- **Un singur titlu**: deschide căutarea de subtitrări a titlului (**Caută online…**). Administratorii văd pistele lui
  de subtitrare-imagine la **Subtitrări bitmap**, fiecare cu **Transformă în text**. Citirea începe imediat, câte o
  pistă, cu prioritate scăzută, iar pista text apare când e gata (un film durează de obicei câteva minute).
- **Toată biblioteca**: pornește **Citește zilnic subtitrările bitmap** în **Setări server → Subtitrări**. Sarcina
  **Recunoaștere text (OCR) în subtitrările bitmap** pune apoi în coadă fiecare pistă-imagine fără copie text, întâi
  titlurile cele mai noi. Ia doar limbile pentru care Tesseract are date și, dacă ai setat **Limbi** în aceeași pagină,
  doar pe acelea. Citește fișiere media, așa că modul prietenos cu discurile (Administrare → Stocare) o limitează la
  fereastra de întreținere.

Coada, cu progresul, erorile și **Oprește**, se află în partea de jos a paginii **Setări server → Subtitrări**. O pistă
oprită pornește din nou de la început la următoarea rulare.

## Text în loc de încorporare {#text-instead-of-burn-in}

**Afișează copia text în loc de încorporarea în imagine** (pornit implicit): unui player care nu poate desena o pistă
imagine i se oferă în schimb copia ei text, iar pista imagine nu mai apare în listă pentru încorporare. Playerele care
desenează singure imaginile (playerul web cu PGS) le afișează în continuare pe amândouă.

## Cât de bine merge? {#how-good-is-it}

Subtitrările sunt imagini curate, cu contrast mare, așa că OCR-ul este de obicei foarte precis. Greșelile obișnuite se
corectează automat (`|` citit în loc de `I` sau `l`, semne rătăcite din contururi). Rândurile afișate în partea de sus
a imaginii (indicatoare, inscripții) rămân sus. Cursivele nu se păstrează. O copie text poate fi ștearsă din căutarea de
subtitrări, la fel ca o descărcare.
