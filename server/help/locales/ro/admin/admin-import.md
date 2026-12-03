---
title: Trecerea de la Emby, Jellyfin sau Plex
summary: Importă utilizatorii, permisiunile lor, istoricul de vizionare, punctele de reluare, favoritele, playlisturile și colecțiile din Emby, Jellyfin sau Plex și trimite fiecărei persoane un link de setare a parolei.
section: admin
audience: admin
keywords: emby, jellyfin, plex, migrare, migrate, migration, import, importare, mutare, trecere, schimbare, utilizatori, vizionate, watched, istoric, history, reluare, resume, favorite, favourites, favorites, playlisturi, playlists, colecții, collections, boxsets, parolă, password, cheie api, api key, plex token, x-plex-token, mapare căi, path mapping, playback reporting
related: admin-users, admin-libraries, admin-backups
order: 18
---

**Administrare → Importă de pe alt server** copiază ce le trebuie utilizatorilor tăi din **Emby Server 4.x**, **Jellyfin 10.8+** sau
**Plex Media Server** în {{product}}. Serverul vechi este doar citit, niciodată modificat, așa că le poți ține pe amândouă pornite cât timp
oamenii se mută. Alege în partea de sus a paginii serverul de pe care vii; fiecare își păstrează propriile setări.

## Înainte să începi {#before-you-start}

1. Adaugă-ți bibliotecile în {{product}} și lasă prima scanare să se termine: titlurile care nu sunt încă într-o bibliotecă {{product}}
   nu pot primi istoric de vizionare.
2. Obține o cheie pentru serverul vechi:
   - **Emby**: *Settings → Advanced → API Keys*, creează o cheie.
   - **Jellyfin**: *Dashboard → API Keys*, adaugă o cheie.
   - **Plex**: tokenul **proprietarului serverului**. Autentifică-te în Plex Web ca proprietar, deschide orice titlu, alege
     *⋯ → Get Info → View XML* și copiază valoarea de după `X-Plex-Token=` din bara de adrese.

## Conectarea {#connect}

Introdu adresa serverului și cheia, apoi **Testează conexiunea** și **Salvează**. Cheia (sau tokenul) este stocată pe
server și nu mai este afișată niciodată.

- Emby / Jellyfin: de obicei `http://192.168.1.20:8096` (unele configurații Emby au nevoie de `/emby` la final).
- Plex: serverul din rețeaua ta de acasă, de obicei `http://192.168.1.20:32400`. {{product}} cere și de la
  **plex.tv** (prin internet) utilizatorii tăi, bibliotecile pe care le partajezi cu ei și tokenurile lor de acces.

Dacă serverul vechi vede media la alte căi decât {{product}} (alt calculator, litere de unitate Windows, un
container), adaugă **mapări de căi**, de exemplu `D:\Movies` → `/mnt/d/Movies`. Ele sunt folosite pentru potrivirea fișierelor și
a bibliotecilor.

## Previzualizarea {#preview}

Ambele previzualizări sunt simulări: citesc serverul vechi și nu schimbă nimic.

- **Previzualizare rapidă** cere doar numărători (vizionate, puncte de reluare, favorite, istoric, playlisturi per utilizator). Durează
  câteva secunde chiar și cu zeci de mii de titluri și zeci de utilizatori.
- **Previzualizare completă** citește și potrivește fiecare titlu, ca să vezi câte vor fi găsite și de ce altele nu.

Previzualizarea arată:

- **Biblioteci**: cărei biblioteci {{product}} îi corespunde fiecare bibliotecă veche, după folder (după mapările de căi) sau după nume.
  Utilizatorii primesc doar bibliotecile care corespund unei biblioteci pe care o puteau vedea; *toate bibliotecile* rămâne *toate*.
- **Utilizatori**: *Creează* (cont nou), *Combină datele* (există un cont cu același nume de utilizator sau a fost importat
  înainte: se adaugă doar datele de vizionare), *Actualizează* (îi suprascrie și permisiunile) sau *Sari*. Debifează pe oricine nu
  vrei să imporți. Notele de sub un nume explică orice nu a putut fi copiat exact.
- **Numărători potrivite**. Titlurile sunt potrivite întâi după id-ul TMDB/IMDb/TVDB (episoadele după id-ul serialului plus numărul sezonului și
  al episodului), apoi după calea fișierului, apoi după titlu și an. Câteva exemple nepotrivite te ajută să corectezi mapările de căi.

## Ce se copiază {#what-is-copied}

| | Emby | Jellyfin | Plex |
|---|---|---|---|
| Nume de utilizator, nume afișat | ✓ | ✓ | Numele de utilizator Plex (utilizatori gestionați: numele lor) și titlul |
| Administrator | ✓ | ✓ | Proprietarul serverului |
| Dezactivat | ✓ | ✓ | — |
| Afișat pe ecranul de autentificare | Dacă nu e *hidden from login screens* | Dacă nu e *hidden* | Membrii Plex Home |
| Streaming în afara casei | *Allow remote connections* | *Allow remote connections* | Permis mereu |
| Fluxuri simultane maxime | *Simultaneous stream limit* | *Maximum active sessions* | Nelimitat |
| TV live / DVR | ✓ | ✓ | *Allow Live TV* |
| Descărcări | ✓ | ✓ | *Allow downloads (sync)* |
| Clasificare maximă de vârstă | Parental rating | Parental rating | Filtrul de clasificare al partajării; utilizatorii restricționați fără unul primesc PG |
| Acces la biblioteci | ✓ | ✓ | Bibliotecile partajate (niciuna când plex.tv nu spune care) |
| Vizionat, număr de redări, ultima redare | ✓ | ✓ | ✓ (ale fiecărui utilizator) |
| Poziția de reluare | ✓ | ✓ | ✓ (utilizatorii cu token de partajare) |
| Favorite | ✓ | ✓ | Plex nu are |
| Istoric de redare | Pluginul Playback Reporting | Pluginul Playback Reporting | Istoricul de vizionare al serverului |
| Playlisturi | ✓ | ✓ | Playlisturi video (utilizatorii cu token de partajare) |
| Colecții | ✓ | ✓ | ✓ |
| Metadate și imagini (opțional) | ✓ | ✓ | ✓ (primele câteva genuri și distribuția) |

Titlurile vizionate nu devin niciodată nevizionate aici, numărul de redări doar crește, iar un punct de reluare este sărit când titlul
e deja vizionat în {{product}} sau are o poziție mai nouă. *Blocked tags* din Jellyfin nu pot fi copiate; rezultatele îți spun asta.

**Metadate și imagini** copiază descrieri, genuri, distribuție, note, date de lansare, postere, fundaluri, logouri, postere de
sezon și imagini de episod pentru titlurile potrivite. Completează doar ce îi lipsește lui {{product}}, cu excepția cazului în care activezi
*Înlocuiește metadatele pe care {{product}} le are deja*, și nu schimbă niciodată un câmp pe care l-ai blocat la un titlu. Imaginile sunt copiate
pe acest server, așa că funcționează în continuare după ce oprești serverul vechi. Ca să aduci doar metadatele, debifează toți
utilizatorii înainte să începi.

### Utilizatorii Plex {#plex-users}

- **Prietenii** cu care partajezi serverul: {{product}} folosește tokenul de acces pe care plex.tv îl păstrează pentru fiecare partajare ca să citească
  marcajele de vizionare, punctele de reluare și playlisturile fiecărei persoane.
- **Utilizatorii Plex Home gestionați** de obicei nu au un astfel de token. Pentru ei, titlurile vizionate (cu data) vin din
  istoricul de vizionare al serverului; punctele de reluare și playlisturile nu pot fi citite.
- Plex nu are limite de acces la distanță sau de fluxuri per utilizator, așa că utilizatorii Plex importați nu au niciuna. Adresele de e-mail Plex
  nu sunt stocate.

### Istoricul de redare {#play-history}

Rândurile de istoric alimentează statisticile utilizatorilor și *Anul în revistă*. Plex le păstrează pe server. Emby și Jellyfin le au
doar cu pluginul **Playback Reporting**; fără el, importul pur și simplu sare peste istoric și îți spune asta.

## Parole și linkuri de setare a parolei {#passwords-and-set-password-links}

Serverul vechi nu dezvăluie parolele, așa că noile conturi primesc o parolă aleatorie pe care n-o știe nimeni și un **link
de setare a parolei, de unică folosință**. După import, rezultatele listează fiecare link: **Copiază linkul** pentru fiecare persoană, **Copiază toate linkurile**
sau **Descarcă CSV**. Linkurile funcționează o singură dată și expiră după numărul de zile ales de tine. Tratează-le ca pe niște parole.

Dacă rulezi importul din nou, se emit linkuri noi pentru oricine nu și l-a folosit încă pe al său (linkurile mai vechi nu mai funcționează).
Conturile care existau deja își păstrează parola. Utilizatorii dezactivați nu primesc link.

## Rularea din nou {#running-it-again}

Importul rulează în fundal, cu progres pentru fiecare pas; poți părăsi pagina. Îl poți rula în siguranță de câte ori
vrei, de exemplu după o scanare a bibliotecii ca să preia titlurile care lipseau: conturile nu sunt duplicate, playlisturile și
colecțiile sunt completate, nu copiate de două ori, rândurile de istoric nu sunt adăugate de două ori și nimic deja vizionat nu este
resetat vreodată. Rulează un singur import odată. Fiecare rulare este înregistrată în **Administrare → Activitate și jurnale**.
