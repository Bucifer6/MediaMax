---
title: Mise en mémoire tampon et lecture lente
summary: Que faire quand les vidéos s’arrêtent pour charger, démarrent lentement ou sont floues.
section: troubleshooting
audience: everyone
keywords: mise en mémoire tampon, buffering, chargement, ça tourne, lent, saccades, s’arrête, pauses, latence, lag, flou, mauvaise qualité, wifi, wi-fi, bande passante, erreur de lecture
related: streaming-quality, why-transcoding, remote-connection
order: 2
---

## Solutions rapides {#quick-fixes}

1. **Utilisez la qualité Auto.** Dans le menu de qualité du lecteur, choisissez **Auto**, ou définissez-la par défaut dans **Paramètres → Lecture → Qualité de streaming**. *Original* envoie le fichier complet, même sur une connexion lente.
2. **Vérifiez votre connexion.** Un Wi-Fi loin du routeur est la cause la plus fréquente. Essayez un câble, rapprochez-vous ou testez sur un autre appareil.
3. **Faites une courte pause.** Laisser charger quelques secondes peut suffire à passer un moment difficile.
4. **Choisissez une qualité plus basse** pour cette vidéo, par exemple *720p · 4 Mbit/s*.

## Trouver la cause avec Statistiques pour les geeks {#find-the-cause-with-stats-for-nerds}

Appuyez sur <kbd>I</kbd> dans le lecteur :

| Ligne | À regarder |
|---|---|
| **Réseau** | La vitesse de connexion mesurée. |
| **Débit** | Ce dont la vidéo a besoin. S’il est supérieur à *Réseau*, la lecture s’arrêtera pour charger. |
| **Tampon** | Les secondes chargées d’avance. Près de 0, la lecture est sur le point de s’arrêter. |
| **Images perdues** | Un pourcentage élevé signifie que c’est votre appareil, et non le réseau, qui ne suit pas. Essayez une qualité plus basse ou une autre application ou un autre navigateur. |
| **Lecture** / **Raison** | Un transcodage peut ralentir quand le serveur est chargé. Voir [Pourquoi y a-t-il un transcodage ?](help:why-transcoding). |

## Cela n’arrive qu’en dehors de chez moi {#it-only-happens-away-from-home}

La vitesse d’envoi (upload) du serveur limite tous ceux qui regardent depuis l’extérieur. Choisissez une qualité plus basse, ou demandez à votre administrateur une limite de débit à distance adaptée à la connexion.

## Cela arrive à tout le monde {#it-happens-to-everyone}

Si plusieurs personnes ont des coupures en même temps, le serveur est peut-être surchargé par des transcodages. Prévenez votre administrateur ; il peut consulter les sessions actives dans **Administration → Vue d’ensemble**.

## « Erreur de lecture » {#playback-error}

Choisissez **Essayer une qualité inférieure** dans le message d’erreur : le serveur convertira alors la vidéo. Si l’échec persiste, signalez le titre à votre administrateur (voir [Signaler un problème à votre administrateur](help:problem-with-a-title)).
