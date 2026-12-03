---
title: Plugins
summary: Installez des plugins depuis des dépôts pour ajouter des notifications, des fournisseurs de métadonnées, des tâches planifiées et plus encore.
section: admin
audience: admin
keywords: plugins, extensions, dépôt, repository, catalogue, installer, mettre à jour, mise à jour, paramètres, développeur
related: admin-metadata, admin-home-assistant
order: 15
---

**Administration → Plugins** comporte trois onglets :

| Onglet | À quoi il sert |
|---|---|
| **Installé** | Les plugins de ce serveur : ouvrez-en un pour modifier ses paramètres, le mettre à jour, le désactiver ou le supprimer. |
| **Catalogue** | Les plugins proposés par vos dépôts. Installation en un clic. |
| **Dépôts** | Les URL des dépôts de plugins dont provient le catalogue. |

Les plugins peuvent ajouter des services de notification, des fournisseurs de métadonnées, des tâches planifiées, des routes d’API supplémentaires et des pages de paramètres.

## Sécurité {#safety}

Un plugin s’exécute à l’intérieur du serveur avec les mêmes accès que {{product}} lui-même : il peut lire vos bibliothèques et vos paramètres. N’installez que des plugins provenant de sources de confiance, et n’ajoutez que des dépôts de confiance.

## Écrire le vôtre {#writing-your-own}

Les plugins sont de petits paquets JavaScript. Consultez `docs/PLUGINS.md` et les exemples dans `plugins/examples` dans le code source de {{product}}.
