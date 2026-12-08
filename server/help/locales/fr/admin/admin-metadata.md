---
title: Fournisseurs de métadonnées et correction des correspondances
summary: Configurez TMDB et les autres fournisseurs de métadonnées, choisissez les sources d’illustrations et corrigez les mauvaises correspondances.
section: admin
audience: admin
keywords: métadonnées, metadata, tmdb, thetvdb, fanart.tv, theaudiodb, musicbrainz, acoustid, listenbrainz, last.fm, reconnaissance des morceaux, reconnaître la musique, audnexus, omdb, lrclib, open library, google books, illustrations, affiches, posters, corriger la correspondance, fix match, mauvaise correspondance, modifier les métadonnées, verrouiller, actualiser les métadonnées, ordre des épisodes
related: admin-libraries, missing-items
order: 10
---

## Fournisseurs {#providers}

**TMDB** est la source principale pour les films et les séries : ajoutez sa clé API dans **Administration → Paramètres du serveur → Général**. Les autres fournisseurs se trouvent dans **Administration → Paramètres du serveur → Métadonnées** :

| Fournisseur | Fournit | Clé |
|---|---|---|
| TheTVDB | Séries, y compris l’ordre de diffusion, DVD ou absolu des épisodes | Obligatoire |
| fanart.tv | Logos, clear art, arrière-plans | Obligatoire (gratuite) |
| TheAudioDB | Biographies et illustrations des artistes | Obligatoire |
| MusicBrainz | Identifiants d’artistes et d’albums, genres | Aucune |
| AcoustID | Identifie les morceaux par le son (**Identification musicale**, en bas de la page) | Obligatoire (gratuite) |
| ListenBrainz | Tags des morceaux et artistes similaires pour la reconnaissance des morceaux, tant que MusicBrainz est activé | Aucune |
| Last.fm (tags) | Tags des morceaux pour la reconnaissance des morceaux | La clé API Last.fm dans **Administration → Paramètres du serveur → Last.fm** |
| Audnexus, Open Library, Google Books | Livres audio, chapitres | Aucune (facultative pour Google Books) |
| LRCLIB | Paroles synchronisées | Aucune |
| OMDb | Notes IMDb, Rotten Tomatoes et Metacritic | Obligatoire |

Les fournisseurs s’exécutent de haut en bas et ne remplissent que les champs vides et non verrouillés. **Tester** vérifie une clé. Une fois enregistrées, les clés sont en écriture seule. Les fournisseurs sans clé sont activés par défaut.

**Source d’illustrations préférée** détermine, pour chaque type, quel fournisseur peut remplacer les illustrations téléchargées. Les fichiers d’illustrations locaux et les illustrations que vous avez importées ou verrouillées ne sont jamais remplacés.

## Reconnaissance des morceaux {#song-recognition}

La **Reconnaissance des morceaux** garde la radio, les mix, **Votre DJ** et **Fait pour vous** dans le bon type de musique. Elle se trouve dans **Administration → Paramètres du serveur → Métadonnées → Identification musicale** et elle est activée par défaut. Toutes les 12 heures, ou quand vous appuyez sur **Reconnaître maintenant**, elle recherche les morceaux en ligne :

- **MusicBrainz** : les genres et tags de chaque morceau, par son identifiant d’enregistrement MusicBrainz ou, à défaut, par une recherche stricte sur l’artiste et le titre. Seulement tant que le fournisseur MusicBrainz est activé.
- **ListenBrainz** : les tags des morceaux qui ont déjà un identifiant d’enregistrement MusicBrainz dans votre bibliothèque (un morceau trouvé seulement par la recherche MusicBrainz n’en reçoit pas), ainsi que les artistes similaires. Seulement tant que le fournisseur MusicBrainz est activé.
- **Last.fm** : les tags principaux de chaque morceau, par artiste et titre. Seulement quand une clé API Last.fm est définie dans **Administration → Paramètres du serveur → Last.fm**.
- **AcoustID** : les morceaux sans identifiant d’enregistrement MusicBrainz sont d’abord identifiés par le son, seulement quand AcoustID a une clé et que **Identifier automatiquement les pistes sans tags** est activé. Un morceau qui a déjà des tags d’artiste et de titre reçoit seulement l’identifiant (pour les correspondances de 0,9 ou plus) et garde son titre ; les morceaux sans tags sont identifiés comme avant.

Seule l’identité des morceaux est envoyée : empreintes acoustiques, identifiants MusicBrainz, artiste et titre. Rien sur vos utilisateurs, ce qu’ils écoutent ou ce qu’ils aiment.

Les genres affichés dans votre bibliothèque ne changent jamais et les fichiers ne sont jamais modifiés : ce qui est trouvé guide seulement la radio, les mix, Votre DJ et Fait pour vous. Si vous avez modifié les genres d’un morceau dans **Modifier les métadonnées**, ce qui les verrouille, seuls ces genres comptent pour ce morceau et les tags de Noël trouvés en ligne sont ignorés pour lui ; marquez-le vous-même avec **Musique de Noël** dans la fenêtre de modification.

Les compteurs indiquent vos pistes, combien sont identifiées, combien ont leurs propres genres venant de ces services, combien d’artistes sont liés à des artistes similaires, combien de vos morceaux ont leur son mesuré (*X sur Y*), combien de morceaux utilisent un style appris à partir du son et la **précision de l’apprentissage**, c’est-à-dire la fréquence à laquelle il a eu raison sur des morceaux qu’il n’avait pas vus, sur l’ensemble de ses prédictions. Elle affiche *pas encore* tant que l’apprentissage n’a pas assez de quoi apprendre et se vérifier : au moins 200 morceaux étiquetés dont le son est mesuré, dans au moins deux familles de genres, dont certains avec leurs propres genres ou des genres en ligne. Ce n’est pas le seuil de 85 % ci-dessous, jugé uniquement sur les prédictions sûres, donc un apprentissage fiable peut afficher un chiffre plus bas. Désactiver **Reconnaître les morceaux en ligne** arrête toutes ces recherches. La tâche **Identifier les morceaux sans tags** et l’identification après chaque analyse suivent seulement **Identifier automatiquement les pistes sans tags**, pas cet interrupteur.

**Son et styles appris.** La tâche **Analyser la musique pour le mode DJ** (toutes les 6 heures) mesure aussi le son de chaque morceau et, à partir de là, donne un style aux morceaux qui n’ont aucun genre : ni le leur, ni celui de leur album ou de leur artiste, ni en ligne. Après une mise à jour, elle mesure vos morceaux existants en arrière-plan, quelques milliers par exécution, donc une grande bibliothèque demande plusieurs exécutions. Tout se passe sur votre serveur et rien n’est envoyé nulle part. Les genres définis par vous ou par vos tags ne changent jamais : un style appris ne remplace et ne dépasse jamais les genres propres du morceau, ceux de son album ou de son artiste (modifiés ou non) ni ses tags en ligne ; il comble seulement le manque. L’apprentissage peut aussi reconnaître les chansons de Noël à leur son, mais seulement une fois qu’il s’est montré précis sur des morceaux qu’il n’avait pas vus (ses prédictions sûres justes au moins 85 % du temps, sur au moins 50 morceaux), seulement pour des morceaux sans genre, et jamais contre le réglage **Musique de Noël** du morceau ou de son album.

## Corriger une mauvaise correspondance {#fixing-a-wrong-match}

1. Ouvrez le titre et choisissez **Modifier les métadonnées → Corriger la correspondance…** (administrateurs uniquement).
2. Cherchez chez le fournisseur et choisissez la bonne entrée.
3. {{product}} abandonne l’ancienne correspondance et ses illustrations téléchargées, puis récupère tout à nouveau. Les champs verrouillés et vos propres illustrations sont conservés.

Pour les films, ajouter l’année au nom du dossier, ou `[tmdbid-12345]`, évite d’emblée la plupart des mauvaises correspondances.

## Modifier à la main {#editing-by-hand}

**Modifier les métadonnées** vous permet de changer les titres, les résumés, les dates et plus encore. Les champs modifiés sont verrouillés pour que les actualisations ne les écrasent pas. **Importer une illustration** remplace les affiches et les arrière-plans. **Actualiser les métadonnées** sur un titre, ou **Actualiser toutes les métadonnées** sur une bibliothèque (**Administration → Bibliothèques → Plus**), relance la récupération.
