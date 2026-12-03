---
title: Fournisseurs de métadonnées et correction des correspondances
summary: Configurez TMDB et les autres fournisseurs de métadonnées, choisissez les sources d’illustrations et corrigez les mauvaises correspondances.
section: admin
audience: admin
keywords: métadonnées, metadata, tmdb, thetvdb, fanart.tv, theaudiodb, musicbrainz, audnexus, omdb, lrclib, open library, google books, illustrations, affiches, posters, corriger la correspondance, fix match, mauvaise correspondance, modifier les métadonnées, verrouiller, actualiser les métadonnées, ordre des épisodes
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
| Audnexus, Open Library, Google Books | Livres audio, chapitres | Aucune (facultative pour Google Books) |
| LRCLIB | Paroles synchronisées | Aucune |
| OMDb | Notes IMDb, Rotten Tomatoes et Metacritic | Obligatoire |

Les fournisseurs s’exécutent de haut en bas et ne remplissent que les champs vides et non verrouillés. **Tester** vérifie une clé. Une fois enregistrées, les clés sont en écriture seule. Les fournisseurs sans clé sont activés par défaut.

**Source d’illustrations préférée** détermine, pour chaque type, quel fournisseur peut remplacer les illustrations téléchargées. Les fichiers d’illustrations locaux et les illustrations que vous avez importées ou verrouillées ne sont jamais remplacés.

## Corriger une mauvaise correspondance {#fixing-a-wrong-match}

1. Ouvrez le titre et choisissez **Modifier les métadonnées → Corriger la correspondance…** (administrateurs uniquement).
2. Cherchez chez le fournisseur et choisissez la bonne entrée.
3. {{product}} abandonne l’ancienne correspondance et ses illustrations téléchargées, puis récupère tout à nouveau. Les champs verrouillés et vos propres illustrations sont conservés.

Pour les films, ajouter l’année au nom du dossier, ou `[tmdbid-12345]`, évite d’emblée la plupart des mauvaises correspondances.

## Modifier à la main {#editing-by-hand}

**Modifier les métadonnées** vous permet de changer les titres, les résumés, les dates et plus encore. Les champs modifiés sont verrouillés pour que les actualisations ne les écrasent pas. **Importer une illustration** remplace les affiches et les arrière-plans. **Actualiser les métadonnées** sur un titre, ou **Actualiser toutes les métadonnées** sur une bibliothèque (**Administration → Bibliothèques → Plus**), relance la récupération.
