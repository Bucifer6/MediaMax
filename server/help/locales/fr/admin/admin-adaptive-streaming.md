---
title: Streaming adaptatif et limites de bande passante
summary: Les niveaux de qualité des transcodages, la limite de débit à distance et les limites de flux par utilisateur.
section: admin
audience: admin
keywords: streaming adaptatif, abr, renditions, niveaux de qualité, limite de débit, bitrate, à distance, upload, envoi, bande passante, flux, limite, segment
related: streaming-quality, admin-transcoding, buffering
order: 7
---

Les réglages se trouvent dans **Administration → Paramètres du serveur → Transcodage → Streaming adaptatif**.

| Réglage | Ce qu’il fait |
|---|---|
| **Proposer des niveaux de qualité (renditions) pour les transcodages** | Les lecteurs en mode *Auto* reçoivent une échelle 1080p / 720p / 480p / 360p (jamais au-dessus de l’original) et passent de l’un à l’autre selon la connexion. Seul le niveau regardé est encodé. Activé par défaut. |
| **Limite de débit à distance (kbit/s)** | Plafonne la qualité pour les spectateurs hors de votre réseau, par exemple pour préserver votre débit montant. Vide signifie aucune limite. Les spectateurs locaux ne sont jamais plafonnés, sauf si leur propre mesure indique que leur connexion est plus lente. |
| **Arrêter les niveaux de qualité inactifs après (s)** | Durée pendant laquelle un niveau non regardé continue d’être encodé (20 s par défaut). |

## Choisir une limite à distance {#choosing-a-remote-limit}

Votre débit montant est partagé entre toutes les personnes qui regardent depuis l’extérieur. Divisez-le par le nombre de personnes que vous attendez en même temps et gardez une marge. Par exemple, avec 40 Mbit/s en upload et 3 spectateurs à distance, une limite d’environ 10000 kbit/s chacun est sûre.

## Limites par utilisateur {#per-user-limits}

Dans **Administration → Utilisateurs**, **Flux simultanés max.** limite le nombre de flux qu’un compte (avec tous ses profils) peut lire en même temps. Désactiver **Autoriser le transcodage** impose la lecture directe pour cet utilisateur : elle n’utilise pas le CPU du serveur, mais échoue sur les appareils incapables de lire le fichier.

## Autres réglages {#other-knobs}

- **Débit par défaut (kbit/s)** : la qualité utilisée lorsqu’un lecteur n’indique pas ce qu’il souhaite.
- **Durée des segments HLS (s)** : des segments plus courts démarrent et changent de qualité plus vite ; des segments plus longs supportent mieux une latence élevée. La valeur par défaut (4 s) convient à la plupart des installations.

Ce que voient les utilisateurs est expliqué dans [Qualité de streaming, Auto et consommation de données](help:streaming-quality).
