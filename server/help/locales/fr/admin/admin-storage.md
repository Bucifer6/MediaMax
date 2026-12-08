---
title: Stockage et mise en veille des disques
summary: Laissez les disques durs du NAS dormir quand personne ne regarde, et gardez les fichiers du serveur sur un SSD.
section: admin
audience: admin
keywords: stockage, disques, nas, mise en veille, spin down, veille, sleep, standby, hdparm, smartctl, plage de maintenance, mode respectueux des disques, inotify, interrogation, polling, ssd, unraid, synology, truenas
related: admin-libraries, admin-backups
order: 13
---

**Administration → Stockage et disques** aide les disques durs d’un NAS à rester en veille quand personne ne regarde.

## 1. Gardez les fichiers de {{product}} sur un SSD {#1-keep-product-s-own-files-on-an-ssd}

Le dossier de données (base de données, cache des illustrations, miniatures, aperçus de navigation, sous-titres, sauvegardes) et le dossier de transcodage sont écrits en permanence. Placez-les sur un SSD ou un pool de cache, pas sur les disques multimédias.

- **Synology** : associez `/config` (et le dossier de transcodage) à un volume SSD.
- **Unraid** : utilisez `/mnt/cache/appdata/vibe` pour une nouvelle installation, et non `/mnt/user/appdata`. Conservez le mappage de dossier existant lors d’une mise à niveau.
- **TrueNAS SCALE** : placez les datasets de configuration et de transcodage sur un pool SSD.

## 2. Détecter les nouveaux fichiers {#2-detecting-new-files}

**Détecter les nouveaux fichiers** est sur **Automatique** par défaut : les dossiers des disques locaux utilisent les notifications de modification, qui ne réveillent jamais un disque en veille ; les dossiers des partages réseau (chemins `\\serveur\partage` et montages réseau sous Linux) sont vérifiés toutes les **Interroger toutes les (minutes)** (15 sauf si vous le changez, au moins 5). Chaque vérification ne lit que les dates des dossiers et n’analyse que les dossiers modifiés : les nouveaux films et épisodes d’un partage apparaissent dans ce délai. Si les disques de votre NAS se mettent en veille, un intervalle plus long (ou le mode respectueux des disques) les laisse se reposer. Un dossier de bibliothèque inaccessible au démarrage de Vibe (partage hors ligne, disque pas encore monté) est réessayé toutes les quelques minutes, puis analysé dès qu’il revient.

## 3. Mode respectueux des disques {#3-disk-friendly-mode}

Activez **Accéder aux disques multimédias uniquement pendant la plage de maintenance** et réglez **Début de la plage** et **Fin de la plage** (par exemple 02:00–05:00, heure du serveur). Les analyses planifiées, la génération des miniatures et des aperçus, la détection des génériques, l’analyse DJ et la détection HDR attendent alors la plage. La lecture, les analyses manuelles et les analyses déclenchées par de vraies modifications de fichiers ne sont jamais retardées.

**Profiter des disques réveillés** (activé par défaut) exécute les tâches en attente d’un disque pendant qu’il tourne de toute façon, par exemple parce que quelqu’un regarde un contenu qui s’y trouve.

## 4. État des disques (Linux, facultatif) {#4-disk-state-linux-optional}

**Vérifier si les disques sont en veille (Linux)** interroge `hdparm` ou `smartctl` sans réveiller le disque. Avec Docker, cela nécessite l’accès aux périphériques des disques. Sans ces outils, les disques affichent *Inactif* ou *Inconnu* ; rien ne casse.

La carte **Bibliothèques et disques** affiche les disques de chaque bibliothèque et leur état (*Actif*, *Inactif*, *En veille* ou *Inconnu*).
