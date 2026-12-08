---
title: Sauvegardes et migration vers un autre serveur
summary: Sauvegarder le serveur selon un planning, restaurer une sauvegarde et passer à un nouveau matériel.
section: admin
audience: admin
keywords: sauvegarde, backup, restaurer, restauration, planning, dossier de données, déplacer, migrer, migration, nouveau serveur, reprise après sinistre, config
related: admin-updates, admin-storage
order: 14
---

## Contenu d’une sauvegarde {#what-a-backup-contains}

Une sauvegarde est un unique fichier `.tar.gz` contenant une copie cohérente de la base de données (utilisateurs, historique de visionnage, paramètres, bibliothèques), ainsi que les illustrations, la personnalisation, les avatars, les sous-titres et les plugins. Vos médias, caches et enregistrements ne sont **pas** inclus.

## Faire des sauvegardes {#making-backups}

**Administration → Sauvegardes** :

- **Sauvegarder maintenant**, ou configurez les **Sauvegardes automatiques** : **Sauvegarder tous les (jours)** et **Conserver les plus récentes** (les plus anciennes sont supprimées).
- **Télécharger** n’importe quelle sauvegarde pour en garder une copie ailleurs.

Les sauvegardes sont stockées dans le dossier `backups` à l’intérieur du dossier de données. Copiez régulièrement ce dossier hors de la machine (autre disque, tâche d’instantané sur un NAS, stockage cloud) : une sauvegarde sur le même disque ne servira à rien si ce disque tombe en panne.

| Installation | Dossier de données |
|---|---|
| Docker / NAS | ce que vous avez associé à `/config` |
| Windows | `C:\ProgramData\Vibe` |
| Service Linux | `/var/lib/vibe` |

La base de données est `vibe.db`, dans le dossier de données. La mise à niveau d’une installation antérieure au changement de nom en Vibe déplace
`C:\ProgramData\Kinora` (ou `\MediaMax`) vers `C:\ProgramData\Vibe` et renomme `mediamax.db` en `vibe.db`
automatiquement ; inutile de renommer ou de déplacer quoi que ce soit à la main. Les sauvegardes faites avant le changement de nom se restaurent normalement.

Sous Windows, seuls SYSTEM, les administrateurs et le compte sous lequel {{product}} s’exécute peuvent ouvrir le dossier de
données : avec l’application de la zone de notification, le compte Windows qui a lancé l’installation ; avec le service en
arrière-plan, SYSTEM ou son compte de service. Les autres utilisateurs Windows du PC ne peuvent pas y lire la base de données
ni ses sauvegardes ; utilisez **Télécharger** pour en garder une copie ailleurs.

## Restaurer {#restoring}

1. Dans **Administration → Sauvegardes**, choisissez **Restaurer** sur une sauvegarde, ou **Restaurer depuis un fichier** pour en importer une.
2. Redémarrez le serveur lorsque c’est demandé. La restauration est appliquée au démarrage, et une sauvegarde *Avant restauration* de ce qu’elle a remplacé est conservée.

## Passer à une autre machine {#moving-to-another-machine}

1. Faites une sauvegarde et téléchargez-la.
2. Installez {{product}} sur la nouvelle machine et ouvrez-le.
3. Restaurez-y la sauvegarde, puis redémarrez.
4. Si vos médias se trouvent à des chemins différents sur la nouvelle machine, modifiez les dossiers de chaque bibliothèque dans **Administration → Bibliothèques**.
