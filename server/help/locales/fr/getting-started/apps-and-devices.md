---
title: Installer les applications et se connecter sur une TV
summary: Utilisez {{product}} dans un navigateur, sur téléphone, sur les TV Samsung et LG, Android TV, Fire TV et Apple TV, et connectez-vous avec un code.
section: getting-started
audience: everyone
keywords: application, app, installer, iphone, ipad, android, samsung, tizen, lg, webos, android tv, fire tv, apple tv, code d’association, se connecter avec un code, adresse du serveur, carplay, android auto
related: tv-navigation, remote-buttons, account-security
order: 5
---

## Dans un navigateur {#in-a-browser}

Ouvrez l’adresse du serveur dans n’importe quel navigateur récent (Chrome, Edge, Firefox, Safari). Cela fonctionne sur ordinateur, tablette et téléphone. Demandez l’adresse à votre administrateur si vous ne l’avez pas.

## Téléphones et tablettes (iOS, Android) {#phones-and-tablets-ios-android}

Installez l’application que votre administrateur vous indique, ouvrez-la, saisissez l’adresse du serveur (par exemple `https://media.example.com`), puis connectez-vous. L’application propose aussi les **Téléchargements** hors ligne, Chromecast et AirPlay, ainsi que CarPlay et Android Auto pour la musique.

## TV {#tvs}

| TV ou boîtier | Comment |
|---|---|
| **Samsung (Tizen)**, **LG (webOS)** | Installez l’application TV fournie par votre administrateur, saisissez une fois l’adresse du serveur, puis connectez-vous. |
| **Android TV, Google TV, Fire TV** | Installez l’application TV (ou ouvrez l’adresse du serveur dans le navigateur de la TV). |
| **Apple TV** | Installez l’application Apple TV, si votre administrateur en publie une. |
| **N’importe quel navigateur de TV ou boîtier** | Ouvrez l’adresse du serveur avec `?tv=1` à la fin, par exemple `http://192.168.1.10:8484/?tv=1`. Le mode TV est mémorisé. |

## Se connecter avec un code {#signing-in-with-a-code}

Saisir un mot de passe avec une télécommande est fastidieux, alors les TV peuvent se connecter avec un code court :

1. Sur la TV, choisissez **Utiliser votre téléphone** (ou **Associer avec un code**). Un code de 4 lettres et chiffres ou plus s’affiche.
2. Sur un téléphone ou un ordinateur déjà connecté, allez dans **Paramètres → Associer l’appareil** (dans le menu du compte : **Associer un appareil**), ou ouvrez l’adresse affichée sur la TV, qui se termine par `/link`. Dans l’application pour téléphone, c’est **Paramètres → Associer une TV**.
3. Saisissez le code et choisissez **Associer l’appareil**. La TV se connecte toute seule en quelques secondes.

Si le code a expiré, choisissez **Nouveau code** sur la TV. Les profils ne peuvent pas associer d’appareils : passez d’abord sur le titulaire du compte.

## Déconnecter un appareil {#signing-out-a-device}

Vous avez perdu un téléphone ou vendu une TV ? Déconnectez-le depuis **Paramètres → Appareils** sur n’importe quel autre appareil.
