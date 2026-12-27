---
title: Le transcodage matériel ne fonctionne pas
summary: Détecter le matériel ne trouve aucun GPU, les tests échouent ou les transcodages basculent sur le CPU.
section: troubleshooting
audience: admin
keywords: accélération matérielle, hardware acceleration, gpu, ne fonctionne pas, permission refusée, permission denied, renderD128, /dev/dri, vaapi, qsv, nvenc, nvidia-smi, échec, basculement logiciel, software fallback, cpu 100%, détecter le matériel
related: admin-transcoding, why-transcoding
order: 9
---

Commencez par **Administration → Paramètres du serveur → Transcodage → Détecter le matériel**. Chaque carte indique ce qui fonctionne ou l’erreur exacte de ffmpeg.

## Aucun GPU trouvé {#no-gpu-found}

| Installation | À vérifier |
|---|---|
| Docker, Intel/AMD | Le conteneur a `devices: - /dev/dri:/dev/dri`, et `ls -l /dev/dri` sur l’hôte affiche `renderD128`. |
| Docker, NVIDIA | Le NVIDIA Container Toolkit est installé, le conteneur a accès au GPU (`--gpus all`, capacités `gpu,video`) et `nvidia-smi` fonctionne à l’intérieur. |
| Service Linux | L’utilisateur du service fait partie des groupes `render` et `video` ; le pilote VA-API est installé. |
| Windows | Le pilote du GPU est à jour. Avec plusieurs GPU, réglez l’**Index du GPU**. |
| Modèles Synology AMD Ryzen | Pas de GPU : utilisez le logiciel. |
| Raspberry Pi 5 | Pas d’encodeur matériel : utilisez le logiciel et privilégiez la lecture directe. |

## « permission denied » sur /dev/dri/renderD128 {#permission-denied-on-dev-dri-renderd128}

L’utilisateur du serveur ne peut pas ouvrir le GPU. Sous Docker avec `PUID`/`PGID`, le conteneur rejoint tout seul le bon groupe ; avec le `user:` propre à Docker, ajoutez `group_add` avec le numéro du groupe render (`stat -c %g /dev/dri/renderD128`). Sur Synology, exécutez `sudo chmod 666 /dev/dri/renderD128` (et ajoutez-le comme tâche au démarrage, car DSM le réinitialise).

## Les tests réussissent mais les transcodages utilisent le CPU {#tests-pass-but-transcodes-use-the-cpu}

- Appuyez sur **Utiliser** sur la carte, **puis** sur **Enregistrer les modifications**.
- Le tableau de bord indique *« Hardware transcoding failed, used software »* : le GPU a échoué pour cette vidéo. Consultez **Administration → Activité et journaux → Journal du serveur** pour voir l’erreur de ffmpeg. Le HEVC 10 bits et le tone mapping HDR sont souvent les étapes qui échouent ; désactivez **Tone mapping sur le GPU si possible** pour réserver le GPU à l’encodage.
- La page **Transcodage** indique *« NVIDIA GeForce RTX 4070 ne fonctionne plus depuis 14:05. »* : la carte a échoué pendant un film et n’en reçoit pas de nouveaux pour l’instant. {{product}} la teste à nouveau de lui-même et l’utilise de nouveau dès qu’elle réussit le test.
- Le HEVC et l’AV1 ne sont jamais encodés sur le CPU ; si le GPU ne peut pas les encoder, c’est le H.264 qui est utilisé.

## Après un changement de pilotes ou de matériel {#after-changing-drivers-or-hardware}

Les résultats des tests sont conservés jusqu’à ce qu’une carte, son pilote ou ffmpeg change. {{product}} le vérifie à chaque démarrage et toutes les 6 heures, et teste ce qui est différent. Appuyez sur **Relancer la détection** si vous ne voulez pas attendre.
