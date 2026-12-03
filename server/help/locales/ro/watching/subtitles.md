---
title: "Subtitrări: alegere, stil și sincronizare"
summary: Activează subtitrările, alege o limbă, schimbă-le aspectul, corectează sincronizarea și caută-le pe cele lipsă.
section: watching
audience: everyone
keywords: subtitrări, subtitles, titrare, captions, cc, limbă, language, forțate, forced, srt, ass, pgs, stil, style, mărime, size, culoare, colour, fundal, background, font, sincronizare, sync, întârziere, delay, timing, opensubtitles, înjurături, swear words, limbaj vulgar, profanity, cenzură, censor, înlocuire cuvinte, replace words, copii, kids, ocr
related: subtitle-problems, audio, playing-videos
order: 3
---

## Activarea subtitrărilor {#turning-subtitles-on}

În player, deschide meniul **Subtitrări** și alege o pistă sau apasă <kbd>C</kbd> ca să treci prin ele pe rând. Pe telecomanda televizorului, butonul **Roșu** face același lucru.

Ca să fie alese automat de fiecare dată, setează **Setări → Redare**:

- **Limba preferată pentru subtitrări**.
- **Subtitrări**:
  - *Inteligent* (implicit): subtitrările în limba ta preferată pentru subtitrări apar la fiecare film și episod. Dacă un titlu nu are subtitrări în acea limbă, se folosește a doua ta limbă pentru subtitrări, apoi engleza. Dacă limba ta preferată pentru subtitrări este *Niciuna*, subtitrările în engleză apar doar când audio nu e în engleză, iar altfel apar doar subtitrările forțate (indicatoare sau dialog în limbă străină).
  - *Implicit*: ce marchează fișierul drept subtitrări implicite sau forțate.
  - *Întotdeauna*: subtitrări în limba ta de fiecare dată.
  - *Doar forțate*: doar replicile destinate tuturor, cum ar fi indicatoarele sau dialogul în limbă străină.
  - *Niciuna*: fără subtitrări, decât dacă le activezi tu.

## Schimbarea aspectului {#changing-how-they-look}

**Setări → Redare → Subtitrări** afișează o previzualizare în timp real. Poți schimba:

- **Mărime**, **Culoare**, **Fundal** (fără, umbră, casetă translucidă sau opacă) și **Font**.
- **Marginea textului**: contur, umbră sau fără.
- **Poziție** și **Ridicare de jos**, ca să le muți deasupra textului imprimat în imagine.
- **Stiluri ASS/SSA**: *Automat* păstrează stilurile elaborate ale fișierului (karaoke, indicatoare, culori) acolo unde dispozitivul tău le poate desena; *Stilul meu* afișează text simplu în stilul tău.

Aceleași opțiuni se găsesc în player la **Subtitrări → Stilul subtitrărilor…**.

## Ascunderea înjurăturilor {#hiding-swear-words}

La **Reglaj fin** din **Setări → Redare → Subtitrări** (și în **Setări → Redare** din aplicație), activează **Ascunde
înjurăturile**. Limbajul vulgar din subtitrările în engleză și română este mascat ca `f***` sau ca `****` dacă alegi
*Doar steluțe*. Sunt mascate doar cuvintele întregi, așa că rămân neatinse cuvintele care doar conțin unul (cum ar fi *Scunthorpe* sau *class*).
Profilurile pentru copii au opțiunea activată de la început.

**Înlocuiri de cuvinte** schimbă orice cuvânt sau expresie cu alta, de exemplu *damn* → *darn*. Se potrivesc cuvinte întregi, indiferent
de majuscule sau minuscule, și se aplică în fiecare player, înainte ca înjurăturile să fie mascate.

Ambele funcționează pe subtitrările text. Subtitrările care sunt imagini (Blu-ray, DVD) nu pot fi modificate; alege copia lor text
(marcată *OCR*) dacă serverul tău a creat una.

## Când subtitrările apar prea devreme sau prea târziu {#when-subtitles-are-early-or-late}

Deschide **Subtitrări → Sincronizare și întârziere** în player sau apasă <kbd>G</kbd> (mai devreme) și <kbd>H</kbd> (mai târziu), în pași de 0,1 secunde. Modificarea se aplică acestui video.

## Găsirea subtitrărilor lipsă {#finding-missing-subtitles}

Dacă serverul tău are OpenSubtitles configurat, **Subtitrări → Caută online…** din player găsește și descarcă subtitrări în limba ta.

## Subtitrări bazate pe imagini {#picture-based-subtitles}

Subtitrările Blu-ray (PGS) sunt desenate de playerul web. Subtitrările DVD și unele subtitrări de la televiziuni (și cele Blu-ray în aplicații) trebuie desenate în imagine de către server („arse” în imagine), ceea ce necesită o conversie și poate dura puțin până pornește.

Este posibil ca serverul tău să le fi transformat în text cu OCR: acele piste sunt listate, de exemplu, ca **English (OCR)** și
funcționează ca orice subtitrare text, în stilul tău și fără conversie.

Încă ai probleme? Vezi [Subtitrări lipsă sau desincronizate](help:subtitle-problems).
