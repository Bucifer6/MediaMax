---
title: Bibliothèques, analyse et nommage des dossiers
summary: Ajoutez des bibliothèques, nommez les dossiers pour que les titres soient bien reconnus et contrôlez l’analyse.
section: admin
audience: admin
keywords: bibliothèque, ajouter une bibliothèque, dossier, partage réseau, nas, smb, unc, lecteur réseau, lecteur mappé, analyse, scan, nouvelle analyse, rescan, nommage, noms de fichiers, films, séries tv, musique, livres audio, photos, vidéos personnelles, clips musicaux, nfo, illustrations, bonus, extras, bandes-annonces, éditions, actualiser les métadonnées
related: admin-metadata, missing-items, admin-storage
order: 2
---

## Ajouter une bibliothèque {#adding-a-library}

1. **Administration → Bibliothèques → Ajouter une bibliothèque**.
2. Choisissez le type : **Films**, **Séries TV**, **Musique**, **Livres audio**, **Photos**, **Vidéos personnelles** ou **Clips musicaux**.
3. Donnez-lui un nom et ajoutez un ou plusieurs **Dossiers**. Le serveur doit pouvoir les lire (avec Docker, les dossiers doivent être montés dans le conteneur).
4. Laissez **Récupérer les métadonnées en ligne** activé pour obtenir les affiches, les résumés et la distribution.

### Partages réseau (NAS, autre PC) {#network-shares-nas-another-pc}

Sous Windows, ajoutez un partage par son chemin réseau : tapez `\\nas\media\Movies` dans le champ du dossier et appuyez sur Entrée, ou dans
**Parcourir**, tapez-le en haut et appuyez sur **Aller**. **Parcourir** liste aussi les lecteurs réseau mappés sur ce PC
(`Z: \\nas\media`) et les ajoute par leur chemin réseau, car les lettres de lecteur sont propres à une session Windows.

{{product}} ouvre les partages avec le compte Windows sous lequel il s’exécute :

- **Application de la barre des tâches :** votre propre compte, avec les mots de passe que Windows a enregistrés pour vous.
- **Service d’arrière-plan :** SYSTEM par défaut, que la plupart des partages NAS refusent. Relancez l’installation, conservez **En tant que service
  d’arrière-plan**, et sur la page **Compte de service**, saisissez un compte Windows capable d’ouvrir le partage dans l’Explorateur de fichiers
  (un administrateur, pour que Administration → Mises à jour puisse toujours installer les mises à jour). Connectez-vous une fois au partage avec ce compte et
  cochez *Mémoriser mes informations d’identification*, ou utilisez les mêmes nom d’utilisateur et mot de passe sur le NAS.

Chaque bibliothèque propose **Analyser** (rechercher les fichiers nouveaux ou modifiés) et, sous **Plus**, **Modifier**, **Actualiser toutes les métadonnées** et **Supprimer**. Utilisez les flèches pour changer l’ordre dans la barre latérale. Supprimer une bibliothèque ne supprime jamais vos fichiers.

## Nommer les dossiers et les fichiers {#naming-folders-and-files}

{{product}} comprend le nommage utilisé par Plex, Jellyfin, Emby et Kodi.

**Films** — un dossier par film :

```
Movies/The Matrix (1999)/The Matrix (1999).mkv
Movies/Blade Runner (1982)/Blade Runner (1982) - Director's Cut.mkv
Movies/Heat (1995) [tmdbid-949]/Heat.mkv
```

L’année est l’élément le plus important. `{edition-Extended}` ou des mots comme *Director's Cut* signalent une édition. `[tmdbid-…]` ou un identifiant IMDb (`tt0133093`) force la correspondance.

**Séries TV** — un dossier par série, avec les saisons à l’intérieur :

```
TV Shows/Breaking Bad (2008)/Season 01/Breaking Bad - S01E01 - Pilot.mkv
TV Shows/Breaking Bad (2008)/Specials/Breaking Bad - S00E01.mkv
```

**Musique** — `Artist/Album/01 - Track.flac`. Les tags contenus dans les fichiers (artiste, album, numéro de piste) sont prioritaires.

**Clips musicaux** — `Artist - Title (Year).mp4` ou `Artist/Title.mp4`. Un `.nfo` de style Kodi (`<musicvideo>`) portant le même nom que la vidéo (titre, artiste, album, année, genre, résumé) passe en premier, puis les tags du fichier, puis son nom. `Name-thumb.jpg` ou `Name.jpg` à côté de la vidéo sert d'image. Un clip dont l'artiste (ou l'identifiant d'artiste MusicBrainz du `.nfo`) correspond à un artiste d'une bibliothèque musicale apparaît sur la page de cet artiste, et un morceau du même artiste et du même titre propose **Regarder le clip**. La bibliothèque peut être triée par artiste, et l'accueil peut afficher **Clips ajoutés récemment** (**Administration → Studio de personnalisation → Rangées de l’accueil**).

**Bonus** — les dossiers nommés `Trailers`, `Featurettes`, `Behind The Scenes`, `Deleted Scenes`, `Interviews` ou `Extras` placés à côté de la vidéo sont affichés comme bonus, et non comme des titres distincts.

## Métadonnées locales {#local-metadata}

Les fichiers `.nfo`, `poster.jpg`, `folder.jpg`, `fanart.jpg`, les tags intégrés et les paroles `.lrc` placés à côté de vos médias sont utilisés en priorité. Les bibliothèques dont **Récupérer les métadonnées en ligne** est désactivé affichent un badge *Métadonnées locales*.

Les champs d’un `.nfo` l’emportent sur les métadonnées en ligne, et les sources en ligne n’y touchent pas (un champ verrouillé l’emporte sur les deux). Les NFO et images ajoutés plus tard sont pris en compte à l’analyse suivante, ou tout de suite par **Actualiser les métadonnées** sur le titre, qui relit son dossier avant d’aller en ligne.

**Génériques et vidéos d’arrière-plan** : un `theme.mp3` (ou un dossier `theme-music`) dans le dossier d’un film ou d’une série est joué discrètement sur sa page, et les vidéos d’un dossier `backdrops` sont lues sans le son derrière elle. Chaque spectateur peut les désactiver dans **Paramètres → Affichage**.

## Quand les analyses ont lieu {#when-scans-happen}

- Les nouveaux fichiers sont détectés automatiquement quand le dossier change (sur les partages réseau, il peut falloir une interrogation périodique : voir **Administration → Stockage et disques**).
- Une analyse complète s’exécute à chaque **Intervalle d’analyse des bibliothèques** (**Administration → Paramètres du serveur → Général**, 360 minutes par défaut).
- Appuyez sur **Analyser** pour lancer une analyse immédiatement.

### « Fichiers ignorés : jeu de caractères non pris en charge » {#files-skipped-unsupported-character-set}

Les fichiers dont le nom n’est pas en UTF-8 valide sont ignorés, car ils casseraient les liens de lecture et l’association des sous-titres. Cela arrive généralement avec des fichiers copiés depuis un ancien PC Windows ou un partage Samba utilisant un ancien jeu de caractères (comme Windows-1252 ou Shift-JIS). La bibliothèque indique combien ont été ignorés et les liste (les caractères illisibles apparaissent sous la forme `\xNN`) ; le journal du serveur contient un avertissement pour chacun. Renommez-les, par exemple avec `convmv -f cp1252 -t utf8 -r --notest <folder>`, puis appuyez sur **Analyser**.

Un élément manque ou est mal reconnu ? Consultez [Titres manquants ou mauvaises correspondances](help:missing-items).
