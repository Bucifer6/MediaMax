---
title: Mettre à jour {{product}} et obtenir de l’aide
summary: Comment mettre à jour le serveur sous Docker, Windows et Linux, et comment rassembler des diagnostics pour un rapport de bug.
section: admin
audience: admin
keywords: mise à jour, mettre à jour, update, upgrade, version, mettre à jour maintenant, mises à jour automatiques, installer automatiquement les mises à jour, demande d’autorisation, uac, rechercher des mises à jour, github, docker pull, release, nouvelle version, préversion, pre-release, diagnostics, journaux, logs, rapport de bug, assistance, support, zip
related: admin-backups, admin-setup
order: 17
---

Vous utilisez la version **{{version}}**. La version est affichée dans **Administration → Vue d’ensemble**.

## Trouver les nouvelles versions {#finding-new-versions}

{{product}} recherche une nouvelle version sur GitHub toutes les 12 heures. Lorsqu’il y en a une, **Administration → Vue d’ensemble** affiche une bannière
et **Administration → Mises à jour** affiche la nouvelle version et ses notes de version. Appuyez sur **Vérifier maintenant** pour vérifier immédiatement.
Désactivez **Rechercher automatiquement les nouvelles versions** sur cette page pour arrêter les vérifications, ou activez **Inclure
les préversions** pour que des versions de test vous soient aussi proposées.

## Mises à jour automatiques (Windows) {#automatic-updates-windows}

Sur un serveur installé avec le programme d’installation Windows, **Installer automatiquement les mises à jour** (dans **Administration → Mises à jour**, activé
par défaut) installe une nouvelle version tout seul dès que rien n’est en cours de lecture ou d’enregistrement. Personne n’a besoin d’être devant le serveur
et Windows n’affiche aucune demande d’autorisation, en mode application de la zone de notification comme en mode service d’arrière-plan. Désactivez-le pour n’installer
que lorsque vous appuyez sur **Mettre à jour maintenant**. Une version dont l’installation échoue est retentée au plus tôt un jour plus tard ; la raison
est affichée dans **Administration → Mises à jour**.

## Mettre à jour maintenant (Windows) {#update-now-windows}

Sur un serveur installé avec le programme d’installation Windows, appuyez sur **Mettre à jour maintenant** dans **Administration → Mises à jour** (depuis n’importe quel
navigateur ; inutile d’être devant le serveur). Le nouveau programme d’installation est téléchargé depuis la release GitHub, vérifié
avec le fichier `SHA256SUMS.txt` de la release, puis exécuté. Il arrête {{product}}, installe la nouvelle version dans le même dossier
(en conservant le mode application de la zone de notification ou service d’arrière-plan, ainsi que le port) et le redémarre. La lecture s’interrompt une minute ou deux,
et la page se recharge lorsque le serveur est de retour.

L’installation enregistre une tâche planifiée **Vibe updater** qui s’exécute en tant que SYSTEM et que les utilisateurs connectés peuvent lancer mais pas
modifier. Les mises à jour passent par elle : Windows ne demande donc pas d’autorisation. Elle n’installe jamais qu’une version officielle plus récente
depuis GitHub dont la somme de contrôle correspond. Son téléchargement, son journal (`setup.log`) et son dernier résultat se trouvent dans le dossier `updates`
du dossier du programme {{product}}.

- **Installé avant l’existence de la tâche de mise à jour, mode application de la zone de notification :** la première mise à jour fait encore demander une autorisation
  par Windows sur le serveur (choisir **Non** l’annule). Cette mise à jour ajoute la tâche, et les suivantes ne demandent plus rien.
- **Même cas, mode service d’arrière-plan :** l’installation s’exécute sans rien demander, via une tâche planifiée ponctuelle **Vibe update**.
- **Le dossier du programme ne peut pas être protégé, mode application de la zone de notification** (par exemple sur un disque sans autorisations, comme exFAT) :
  il n’y a pas de tâche de mise à jour sur un tel PC. Les mises à jour ne s’y installent pas toutes seules, et avec **Mettre à jour maintenant**, Windows demande
  une autorisation à chaque fois. Pour changer cela, désinstallez {{product}} (en gardant vos données), puis réinstallez-le dans `Program Files`.
- Si le serveur ne revient pas, consultez `updates\setup.log` dans le dossier du programme (ou `Setup Log *.txt` dans le
  dossier temporaire de Windows), ou lancez à la main le programme d’installation depuis la page de la release.

Les autres installations ne peuvent pas se remplacer elles-mêmes (une image de conteneur, ou des fichiers de programme que seul un administrateur peut modifier) :
**Administration → Mises à jour** affiche donc plutôt les étapes ci-dessous.

## Avant de mettre à jour {#before-updating}

Faites une sauvegarde dans **Administration → Sauvegardes** (voir [Sauvegardes](help:admin-backups)).

## Mettre à jour à la main {#updating-by-hand}

| Installation | Comment |
|---|---|
| **Kit de déploiement** (`install.sh`) | `sudo /opt/vibe/install.sh --upgrade` (`/opt/vibe` pour les installations antérieures au changement de nom). Il peut aussi s’exécuter tout seul chaque semaine (`--auto-upgrade`). |
| **Docker Compose** | `docker compose pull && docker compose up -d` |
| **Docker** | Récupérez la nouvelle image, puis supprimez et recréez le conteneur avec les mêmes volumes. |
| **NAS** (Synology, Unraid, TrueNAS…) | Mettez à jour le conteneur depuis le gestionnaire de conteneurs ou d’applications du NAS. |
| **Windows** | Appuyez sur **Mettre à jour maintenant** dans **Administration → Mises à jour**, ou lancez vous-même le nouveau `vibe-<version>-windows-x64-setup.exe` : il arrête Vibe, le met à niveau dans le dossier où il se trouve déjà et le redémarre. Avec le zip portable, extrayez la nouvelle version et relancez `install-service.ps1` depuis celle-ci (sans le service, fermez-le et remplacez les fichiers). Vos données dans `C:\ProgramData\Vibe` sont conservées. |
| **Binaire Linux** | `sudo systemctl stop vibe`, supprimez l’ancien dossier `web`, copiez les fichiers de la nouvelle version par-dessus les anciens, puis `sudo systemctl start vibe`. |

La base de données est mise à niveau automatiquement au premier démarrage. L’application web, les applications TV Samsung et LG et ce Centre d’aide se mettent à jour avec le serveur. Les notes de version de la version exécutée par le serveur se trouvent en bas de **Administration → Mises à jour**.

## Télécharger les diagnostics {#downloading-diagnostics}

Lorsque vous demandez de l’aide, **Administration → Activité et journaux → Télécharger les diagnostics** crée un ZIP contenant :

- la version, le système d’exploitation, le CPU, la mémoire et l’espace disque ;
- la version de ffmpeg et le dernier rapport **Détecter le matériel** ;
- la vitesse à laquelle ce serveur et d’autres ordinateurs convertissent des films, et où sont allés les derniers films (sans leurs titres) ;
- le mode réseau, le nombre d’éléments des bibliothèques et les résultats des tâches planifiées ;
- les paramètres, avec **tous les mots de passe, clés API, jetons et URL de webhook supprimés** ;
- les journaux récents du serveur, avec les jetons et identifiants supprimés.

Parcourez-le avant de le partager ; il peut encore contenir des titres de films et des noms de spectateurs (les journaux indiquent qui a regardé quoi), des noms de bibliothèques et d’ordinateurs, des chemins de dossiers et des adresses IP.
