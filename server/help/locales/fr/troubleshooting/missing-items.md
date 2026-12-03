---
title: Titres manquants ou mauvaises correspondances
summary: Pourquoi un film, une série ou un album n’apparaît pas, ou affiche la mauvaise affiche et la mauvaise description.
section: troubleshooting
audience: everyone
keywords: manquant, n’apparaît pas, introuvable, mauvaise affiche, mauvaise correspondance, mauvais film, métadonnées, metadata, analyse, scan, bibliothèque, masqué, classification, épisodes manquants, doublon
related: problem-with-a-title, admin-libraries, admin-metadata
order: 7
---

## Pour tous {#for-everyone}

- **Cherchez-le.** **Rechercher** couvre toutes les bibliothèques que vous voyez.
- **Vous n’y avez peut-être pas accès.** Votre administrateur décide des bibliothèques que vous voyez, et une classification maximale masque les titres au-dessus (et, si c’est configuré, les titres sans classification). Les profils Enfants ont aussi une limite de classification.
- **Il n’a peut-être pas encore été ajouté.** Les nouveaux fichiers apparaissent après la prochaine analyse. Si votre serveur accepte les demandes, vous pouvez le demander dans **Découvrir**.
- **Mauvaise affiche ou description ?** [Prévenez votre administrateur](help:problem-with-a-title) pour qu’il corrige la correspondance.

## Pour les administrateurs {#for-admins}

### Un titre n’apparaît pas {#a-title-doesn-t-appear}

1. Vérifiez que le fichier se trouve dans l’un des dossiers de la bibliothèque et que le serveur peut le lire (avec Docker, le dossier doit être monté et l’utilisateur du conteneur doit avoir le droit de lecture).
2. Appuyez sur **Analyser** pour la bibliothèque dans **Administration → Bibliothèques**.
3. Vérifiez que le nom suit le modèle attendu, par exemple `Movies/Title (Year)/Title (Year).mkv` et `Show (Year)/Season 01/Show - S01E01.mkv`. Les dossiers nommés `Trailers`, `Extras`, `Featurettes` ou `Samples` sont traités comme des bonus, pas comme des titres.
4. Cherchez les erreurs d’analyse dans **Administration → Activité et journaux → Journal du serveur**.

### Mauvaise correspondance {#wrong-match}

Ouvrez le titre, choisissez **Modifier les métadonnées → Corriger la correspondance…** et sélectionnez la bonne entrée. Pour éviter que cela se reproduise, ajoutez l’année au nom du dossier, ou `[tmdbid-12345]`.

### Épisodes dans le mauvais ordre {#episodes-in-the-wrong-order}

Pour les séries qui utilisent la numérotation DVD ou absolue (fréquent pour les animes), activez TheTVDB dans **Administration → Paramètres du serveur → Métadonnées**, puis ouvrez la série, choisissez **Modifier les métadonnées** et réglez **Ordre des épisodes** sur *Ordre DVD* ou *Ordre absolu (anime)*.

Voir [Bibliothèques, analyse et nommage des dossiers](help:admin-libraries) et [Fournisseurs de métadonnées et Corriger la correspondance](help:admin-metadata).
