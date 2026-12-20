---
title: Biblioteci, scanare și denumirea folderelor
summary: Adaugă biblioteci, denumește folderele astfel încât titlurile să fie potrivite corect și controlează scanarea.
section: admin
audience: admin
keywords: bibliotecă, library, adaugă bibliotecă, folder, partajare în rețea, network share, nas, smb, unc, unitate mapată, scanare, rescanare, scan, denumire, nume fișiere, filme, seriale tv, muzică, cărți audio, fotografii, videoclipuri de familie, videoclipuri muzicale, nfo, imagini, artwork, extra, trailere, ediții, reîmprospătare metadate
related: admin-metadata, missing-items, admin-storage
order: 2
---

## Adăugarea unei biblioteci {#adding-a-library}

1. **Administrare → Biblioteci → Adaugă bibliotecă**.
2. Alege tipul: **Filme**, **Seriale TV**, **Muzică**, **Cărți audio**, **Fotografii**, **Videoclipuri de familie** sau **Videoclipuri muzicale**.
3. Dă-i un nume și adaugă unul sau mai multe **Foldere**. Serverul trebuie să le poată citi (în Docker, folderele trebuie montate în container).
4. Lasă activat **Preia metadate online** ca să primești postere, descrieri și distribuție.

### Partajări în rețea (NAS, alt PC) {#network-shares-nas-another-pc}

Pe Windows, adaugă o partajare după calea ei de rețea: scrie `\\nas\media\Movies` în caseta pentru folder și apasă Enter sau, în
**Răsfoiește**, scrie-o sus și apasă **Mergi**. **Răsfoiește** afișează și unitățile de rețea mapate pe acest PC
(`Z: \\nas\media`) și le adaugă după calea lor de rețea, pentru că literele de unitate aparțin unei singure sesiuni Windows.

{{product}} deschide partajările cu contul Windows sub care rulează:

- **Aplicația din tava de sistem:** propriul tău cont, cu parolele pe care Windows le-a salvat pentru tine.
- **Serviciu în fundal:** implicit SYSTEM, pe care majoritatea partajărilor NAS îl refuză. Rulează din nou instalarea, păstrează **Ca serviciu
  în fundal**, iar pe pagina **Cont de serviciu** introdu un cont Windows care poate deschide partajarea în File Explorer
  (un administrator, ca Administrare → Actualizări să poată instala în continuare actualizări). Conectează-te o dată la partajare cu acel cont și
  bifează *Remember my credentials* (Reține acreditările), sau folosește același nume de utilizator și aceeași parolă pe NAS.

Fiecare bibliotecă are **Scanează** (caută fișiere noi și modificate) și, sub **Mai multe**, **Editează**, **Reîmprospătează toate metadatele** și **Șterge**. Folosește săgețile ca să schimbi ordinea din bara laterală. Ștergerea unei biblioteci nu îți șterge niciodată fișierele.

## Denumirea folderelor și fișierelor {#naming-folders-and-files}

{{product}} înțelege denumirile folosite de Plex, Jellyfin, Emby și Kodi.

**Filme** — câte un folder pentru fiecare film:

```
Movies/The Matrix (1999)/The Matrix (1999).mkv
Movies/Blade Runner (1982)/Blade Runner (1982) - Director's Cut.mkv
Movies/Heat (1995) [tmdbid-949]/Heat.mkv
```

Anul contează cel mai mult. `{edition-Extended}` sau cuvinte precum *Director's Cut* marchează o ediție. `[tmdbid-…]` sau un id IMDb (`tt0133093`) forțează potrivirea.

**Seriale TV** — câte un folder pentru fiecare serial, cu sezoanele în interior:

```
TV Shows/Breaking Bad (2008)/Season 01/Breaking Bad - S01E01 - Pilot.mkv
TV Shows/Breaking Bad (2008)/Specials/Breaking Bad - S00E01.mkv
```

**Muzică** — `Artist/Album/01 - Track.flac`. Etichetele din fișiere (artist, album, numărul piesei) au prioritate.

**Videoclipuri muzicale** — `Artist - Title (Year).mp4` sau `Artist/Title.mp4`. Mai întâi se folosește un `.nfo` în stil Kodi (`<musicvideo>`) cu același nume ca videoclipul (titlu, artist, album, an, gen, descriere), apoi etichetele din fișier, apoi numele fișierului. `Name-thumb.jpg` sau `Name.jpg` de lângă videoclip este imaginea lui. Un videoclip al cărui artist (sau id de artist MusicBrainz din `.nfo`) se potrivește cu un artist dintr-o bibliotecă de muzică apare pe pagina acelui artist, iar o piesă cu același artist și titlu oferă **Vezi videoclipul**. Biblioteca se poate sorta după artist, iar ecranul principal poate afișa **Videoclipuri muzicale adăugate recent** (**Administrare → Studio de branding → Rânduri pe ecranul principal**).

**Extra** — folderele numite `Trailers`, `Featurettes`, `Behind The Scenes`, `Deleted Scenes`, `Interviews` sau `Extras` de lângă videoclip sunt afișate ca materiale extra, nu ca titluri separate.

## Metadate locale {#local-metadata}

Fișierele `.nfo`, `poster.jpg`, `folder.jpg`, `fanart.jpg`, etichetele încorporate și versurile `.lrc` de lângă fișierele media sunt folosite primele. Bibliotecile cu **Preia metadate online** dezactivat afișează insigna *Metadate locale*.

Câmpurile dintr-un `.nfo` au prioritate față de metadatele online, iar sursele online nu le ating (un câmp blocat câștigă în fața ambelor). NFO-urile și imaginile adăugate ulterior sunt preluate la scanarea următoare sau imediat cu **Reîmprospătează metadatele** pe titlu, care îi citește din nou dosarul înainte de a merge online.

**Melodii tematice și videoclipuri de fundal**: un `theme.mp3` (sau un dosar `theme-music`) din dosarul unui film sau serial se redă încet pe pagina lui, iar videoclipurile dintr-un dosar `backdrops` rulează fără sunet în spatele ei. Fiecare spectator le poate opri din **Setări → Afișare**.

## Când au loc scanările {#when-scans-happen}

- Fișierele noi sunt preluate automat când se schimbă folderul (pe partajările în rețea poate fi nevoie de interogare periodică: vezi **Administrare → Stocare și discuri**).
- O scanare completă rulează la fiecare **Interval de scanare a bibliotecii** (**Administrare → Setări server → General**, implicit 360 de minute).
- Apasă **Scanează** ca să scanezi acum.

### „Fișiere omise: set de caractere neacceptat” {#files-skipped-unsupported-character-set}

Fișierele ale căror nume nu sunt UTF-8 valid sunt omise, pentru că ar strica linkurile de redare și potrivirea subtitrărilor. De obicei se întâmplă cu fișiere copiate de pe un PC Windows vechi sau de pe o partajare Samba care folosea un set de caractere vechi (de exemplu Windows-1252 sau Shift-JIS). Biblioteca arată câte au fost omise și le afișează (caracterele care nu pot fi citite apar ca `\xNN`); jurnalul serverului conține un avertisment pentru fiecare. Redenumește-le, de exemplu cu `convmv -f cp1252 -t utf8 -r --notest <folder>`, apoi apasă **Scanează**.

Lipsește ceva sau e potrivit greșit? Vezi [Titluri lipsă sau potriviri greșite](help:missing-items).
