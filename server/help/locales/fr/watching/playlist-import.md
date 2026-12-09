---
title: Importer vos playlists depuis Spotify, Tidal, YouTube et d’autres
summary: Importez vos playlists depuis Spotify, Tidal, YouTube / YouTube Music, Deezer, Plex ou un fichier d’export, voyez ce qui a été trouvé dans votre bibliothèque et complétez-les plus tard.
section: watching
audience: everyone
keywords: playlist, liste de lecture, importer, transférer, déplacer, spotify, tidal, youtube, youtube music, deezer, plex, titres likés, csv, m3u, xspf, exportify, tunemymusic, soundiiz, takeout, titres manquants, à vérifier
related: music, my-list, admin-import
order: 17
---

**Playlists → Importer des playlists** transfère vos playlists d’un autre service de musique vers {{product}}. Chaque morceau est recherché parmi les morceaux des bibliothèques auxquelles vous avez accès, et les correspondances forment une playlist {{product}} ordinaire, dans l’ordre d’origine. Les morceaux que le serveur n’a pas sont ignorés et listés pour vous. Rien n’est modifié chez l’autre service.

La page n’est pas disponible sur les profils enfants, ni pour personne si votre administrateur l’a désactivée.

## Les façons de commencer {#ways-in}

Choisissez où se trouvent vos playlists :

- **Spotify**, **Tidal**, **YouTube / YouTube Music** et **Plex** : connectez-vous et cochez les playlists voulues. Spotify et Tidal ouvrent leur propre page de connexion. YouTube affiche un code à saisir sur google.com/device. Plex affiche un code pour sa page de connexion. Si un service est grisé, demandez à votre administrateur de le configurer.
- **Lien Deezer ou YouTube** : collez le lien d’une playlist **publique** (une playlist YouTube peut aussi être non répertoriée). Une playlist Deezer privée doit d’abord être rendue publique.
- **Fichier d’export** : envoyez un fichier quand vous ne pouvez pas vous connecter. Sont compris : les données de compte Spotify (les `.json` de playlists, et `YourLibrary.json` pour vos titres likés), les CSV Exportify, TuneMyMusic ou Soundiiz, un CSV de playlist YouTube de Google Takeout, tout CSV avec des colonnes artiste et titre, et les playlists M3U, M3U8, XSPF ou JSPF.

Limites : 25 Mo et 500 playlists par fichier (la page indique quand un fichier en contenait plus), 50 playlists par import et 10 000 morceaux par playlist (le résultat indique quand une playlist était plus longue). Les titres d’un fichier Google Takeout sont recherchés sur YouTube pendant l’import : pour un long fichier, cela peut prendre quelques minutes. Sans clé d’API Google, 2 500 vidéos au plus sont recherchées par playlist (environ 10 minutes ; le résultat indique quand une playlist a été coupée) : une clé d’API Google configurée par l’administrateur du serveur lève cette limite et rend les recherches bien plus rapides.

**Titres likés** apparaît en premier dans la liste quand vous vous connectez avec Spotify, Tidal ou YouTube, et s’importe comme n’importe quelle playlist. Elle devient une playlist nommée *Titres likés (Spotify)* (ou Tidal, YouTube), pour ne pas la confondre avec vos propres titres likés. Plex n’a pas de liste de titres likés.

## Spotify : seulement vos playlists et celles où vous collaborez {#spotify-limits}

Depuis 2026, Spotify ne laisse {{product}} lire que les playlists que vous **possédez ou auxquelles vous collaborez**. Les playlists d’autres personnes que vous suivez, et celles de Spotify, sont indiquées *Illisible*. Pour en importer une, copiez ses morceaux dans une playlist à vous sur Spotify, ou exportez-la avec TuneMyMusic ou Exportify puis envoyez le fichier. Si Spotify ne partage pas vos titres likés, téléchargez vos données de compte chez Spotify (Compte → Paramètres de confidentialité) et envoyez `YourLibrary.json`.

## Ce que signifient les résultats {#results}

Pour chaque playlist, vous voyez combien de morceaux ont été trouvés, puis :

- **Ouvrir la playlist** : la nouvelle playlist.
- **Absents de votre bibliothèque** : les morceaux ignorés, avec artiste et album. Ils ne sont cherchés que dans les bibliothèques auxquelles vous avez accès.
- **À vérifier** : morceaux ajoutés, mais sans correspondance sûre ; jetez-y un œil. La note sous chacun en donne la raison :
  - *Une autre version (live, remix, …) de ce titre* : la bibliothèque n’a qu’une autre version.
  - *Seuls certains artistes correspondent*.
  - *Le titre ne correspond qu'à peu près*.
  - *D'un autre album, sans durée pour le confirmer*.
  - *La durée diffère de plus de 10 secondes*.
  - *Plusieurs exemplaires de ce titre correspondent* : l’un a été choisi.
- **Télécharger la liste (CSV)** : les listes complètes, par exemple pour savoir quoi ajouter à votre bibliothèque. Les longues listes sont tronquées à l’écran.

Les résultats vous attendent jusqu’à ce que vous les fermiez : vous pouvez quitter la page pendant l’import.

## Importer à nouveau {#re-import}

Relancez le même import quand vous voulez, par exemple quand la bibliothèque s’est enrichie :

- Seuls les morceaux nouveaux à la source sont ajoutés, à la fin de la playlist. Ceux qui manquaient la dernière fois et sont maintenant dans la bibliothèque sont ajoutés aussi.
- Les morceaux que vous avez retirés de la playlist {{product}} ne reviennent pas.
- L’ordre et le nom de la playlist restent ceux que vous avez choisis. Les morceaux retirés à la source ne sont pas retirés ici.
- Si vous avez supprimé la playlist, une nouvelle est créée.
- Chaque type de source est distinct : une connexion Spotify et un fichier Spotify de la même playlist donnent deux playlists.

## Votre vie privée {#privacy}

Les connexions ne sont gardées que dans la mémoire du serveur pendant l’import (30 minutes au plus) et ne sont jamais enregistrées. {{product}} ne lit que vos playlists (et vos titres likés), rien d’autre de votre compte.

## Problèmes de connexion {#trouble}

Lancez la connexion et terminez-la dans le même navigateur, à l’adresse habituelle du serveur. Si on vous dit qu’elle est terminée ou expirée, recommencez.
