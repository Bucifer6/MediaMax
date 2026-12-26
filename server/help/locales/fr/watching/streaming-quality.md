---
title: Qualité de streaming, Auto et consommation de données
summary: Comment fonctionne la qualité Auto, comment choisir une qualité fixe et comment consommer moins de données mobiles.
section: watching
audience: everyone
keywords: qualité, auto, débit, bitrate, résolution, 4k, 1080p, 720p, données, données mobiles, forfait, bande passante, original, lecture directe, direct play, qualité abaissée
related: buffering, why-transcoding, playing-videos
order: 2
---

## Auto {#auto-the-default}

Les nouveaux comptes commencent avec *Original*. Choisissez **Auto** dans le menu de qualité du lecteur, ou définissez-la par défaut dans **Paramètres → Lecture → Qualité de streaming**.

Avec **Auto**, le lecteur mesure votre connexion au démarrage d’une vidéo et continue de la mesurer pendant que vous regardez :

- Si le fichier d’origine passe sur votre connexion et que votre appareil sait le lire, il est lu tel quel (**lecture directe**), en pleine qualité.
- Sinon, une copie équivalente du titre qui convient est lue à sa place (voir [Une autre copie du titre](help:why-transcoding#another-copy)). S’il n’y en a pas, le serveur convertit la vidéo dans une qualité adaptée.
- Quand la connexion se dégrade, la qualité baisse rapidement pour que la vidéo ne s’arrête pas. Un message l’indique, par exemple *« Qualité abaissée à 720p en raison de la vitesse de connexion »*. Quand c’est le serveur qui est lent, le message le dit (voir [Une image plus petite](help:buffering#smaller-picture)).
- Quand la connexion s’améliore, la qualité remonte d’un cran à la fois, jusqu’au fichier d’origine quand il passe de nouveau.

## Choisir une qualité fixe {#choosing-a-fixed-quality}

- **Pour une vidéo** : ouvrez le menu de qualité dans le lecteur et choisissez un niveau, comme *Original* ou *1080p · 8 Mbit/s*.
- **Par défaut** : **Paramètres → Lecture → Qualité de streaming**.

Un choix fixe désactive Auto. *Original* signifie sans conversion, même sur une connexion lente : le meilleur fichier du titre tel quel ou, si votre appareil ne sait pas le lire, une copie équivalente. Le serveur ne convertit la vidéo que si ni l’un ni l’autre ne convient.

| Qualité | Données par heure (environ) |
|---|---|
| 4K · 40 Mbit/s | 18 Go |
| 1080p · 8 Mbit/s | 3,6 Go |
| 720p · 4 Mbit/s | 1,8 Go |
| 480p · 1,5 Mbit/s | 0,7 Go |
| 360p · 720 kbit/s | 0,3 Go |

## Économiser les données mobiles {#saving-mobile-data}

Choisissez **720p · 3 Mbit/s** ou moins comme qualité par défaut sur votre téléphone, ou téléchargez des titres en Wi-Fi pour les regarder plus tard (voir [Téléchargements et lecture hors ligne](help:downloads)).

## Pourquoi n’est-ce pas en pleine qualité ? {#why-isn-t-it-in-full-quality}

Votre administrateur a peut-être fixé une limite pour les flux hors du réseau domestique, ou votre compte n’est peut-être pas autorisé à utiliser la conversion. Appuyez sur <kbd>I</kbd> dans le lecteur : la ligne *Qualité* indique le niveau actuel et la bande passante mesurée.

Cela peut aussi venir du serveur. Quand il n’a pas pu convertir un film au rythme de la lecture, les suivants du même type peuvent démarrer avec une image plus petite, et la ligne *Raison* le dit, par exemple *"Démarrage en 720p : ce serveur n’arrivait pas à suivre en 1080p"*. Avec Auto, le lecteur choisit lui-même la résolution. Voir [Une image plus petite](help:buffering#smaller-picture).
