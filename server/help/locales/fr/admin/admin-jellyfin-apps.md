---
title: Utiliser les applications Jellyfin avec {{product}}
summary: Permettez à chacun de regarder et d’écouter dans les applications Jellyfin officielles, connecté avec son compte {{product}}, en attendant que les applications {{product}} soient dans leurs boutiques.
section: admin
audience: admin
keywords: applications jellyfin, connexion rapide, site web de jellyfin, jellyfin, jellyfin apps, android tv, swiftfin, findroid, streamyfin, infuse, quick connect, jellyfin web, /jellyfin, 7359
related: admin-users, admin-network, admin-live-tv, apps-and-devices
order: 21
---

{{product}} peut répondre aux applications Jellyfin officielles, pour que chacun puisse regarder et écouter sur une TV ou un téléphone avec son compte {{product}}, en attendant que les applications {{product}} soient dans leurs boutiques.

## L’activer {#turn-on}

Ouvrez **Administration → Applications Jellyfin** et activez **Autoriser les applications Jellyfin**.

- C’est désactivé par défaut.
- L’activation et la désactivation sont enregistrées dans **Administration → Activité**.
- Tant que c’est désactivé, l’adresse ne répond rien et les applications ne peuvent pas se connecter. Réactivez-le et les applications qui étaient connectées reprennent là où elles en étaient.

## L’adresse {#address}

Donnez l’adresse affichée sous **Adresse du serveur** sur la page. Elle se termine par `/jellyfin`, par exemple `https://media.example.com/jellyfin` ou `http://192.168.1.20:8484/jellyfin`.

- Les applications sur le même réseau domestique peuvent aussi trouver le serveur d’elles-mêmes (port UDP 7359, uniquement tant que l’interrupteur est activé).
- Hors de chez vous, les applications suivent les mêmes règles d’accès à distance que {{product}} : voir [Réseau et HTTPS](help:admin-network).

## Quelles applications {#apps}

Conçu pour :

- Jellyfin pour Android TV (aussi sur Fire TV)
- Jellyfin pour Android
- Jellyfin Mobile pour iPhone et iPad
- Swiftfin

Devraient aussi fonctionner : Findroid, Streamyfin, Infuse, et le site web de Jellyfin dans un navigateur à `/jellyfin/web`.

Les applications Emby ne sont pas prises en charge.

## Le site web de Jellyfin et les applications pour téléphone {#website}

Les applications officielles pour Android et iPhone chargent le site web de Jellyfin depuis le serveur. {{product}} le télécharge une fois depuis le site de Jellyfin lorsque vous activez l’interrupteur (environ 285 Mo à télécharger, environ 58 Mo conservés) et le vérifie avant de l’utiliser. Sous **Le site web de Jellyfin**, la page affiche la progression, Prêt, ou l’erreur avec **Réessayer**.

Un serveur sans internet :

1. Téléchargez `jellyfin_12.4.tar.gz` sur un autre ordinateur.
2. Sur la page, choisissez **Envoyer le fichier**, ou placez le fichier, avec exactement ce nom, dans le dossier de données de {{product}} (la page affiche le chemin complet) et choisissez **Utiliser ce fichier**.

{{product}} ne lit que ce fichier et le vérifie de la même façon. Le site web de Jellyfin n’est jamais fourni avec {{product}}, en raison de la licence de Jellyfin.

## Se connecter {#sign-in}

- Chacun se connecte avec son nom d’utilisateur et son mot de passe {{product}}.
- **Quick Connect** : l’application affiche un code ; validez-le sur `/link` dans une application ou un navigateur {{product}} déjà connecté, et choisissez-y le profil.
- Les profils, les comptes avec connexion en deux étapes et les comptes à authentification unique ne peuvent utiliser que Quick Connect.
- Quick Connect nécessite que **Codes d’association** soit activé dans **Administration → Studio de personnalisation**.
- Les applications Jellyfin connectées apparaissent dans les appareils de la personne et sous **Applications Jellyfin connectées** sur la page. Y déconnecter un appareil déconnecte l’application.

## Ce que chacun obtient {#what-works}

- Films, séries, collections, Reprendre et À suivre, recherche, genres et personnes.
- Statut vu, points de reprise et favoris, partagés avec les applications {{product}}.
- Lecture directe ou transcodage propre à {{product}}, avec le choix de l’audio et des sous-titres.
- Boutons pour passer le générique de début et de fin là où {{product}} a des marqueurs.
- Aperçus dans la barre de lecture quand le trickplay est activé dans **Administration → Paramètres du serveur → Trickplay** et a été généré.
- Musique : albums, artistes, playlists, Instant Mix depuis la radio de {{product}}, et paroles.
- TV en direct pour les personnes qui y ont droit : les chaînes dans l’ordre de chacun, le guide, les enregistrements et la programmation. Seules les personnes autorisées à enregistrer peuvent enregistrer.

L’accès aux bibliothèques, les limites parentales, les étiquettes bloquées, les horaires de visionnage, les limites de flux et l’autorisation de transcodage de chaque utilisateur s’appliquent exactement comme dans {{product}}.

## Non pris en charge {#not-supported}

- Gérer le serveur depuis une application Jellyfin ou le tableau de bord de Jellyfin : il affiche des pages en lecture seule et « Gérez ceci dans {{product}} ».
- SyncPlay.
- Contrôler un autre appareil (« Lire sur »).
- Téléchargements et synchronisation hors ligne dans les applications Jellyfin.
- L’option « lecteur externe » de Jellyfin pour Android.
- L’éditeur de métadonnées de Jellyfin, la recherche de sous-titres, les plugins et la modification des paroles.
- Changer les mots de passe ou les images.
