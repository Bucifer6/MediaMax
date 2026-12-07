---
title: Votre compte, votre mot de passe et la connexion en deux étapes
summary: Changez votre mot de passe, activez la connexion en deux étapes et déconnectez les appareils que vous n’utilisez plus.
section: getting-started
audience: everyone
keywords: mot de passe, 2fa, double authentification, deux facteurs, two-factor, totp, application d’authentification, authenticator, codes de récupération, sécurité, appareils, se déconnecter, déconnexion, clé api, api key, subsonic
related: profiles, login-problems, apps-and-devices
order: 4
---

Tout cela se trouve dans **Paramètres**. Les sessions de profil n’ont pas ces options : passez d’abord au profil du titulaire du compte.

## Changer votre mot de passe {#changing-your-password}

Ouvrez **Paramètres → Sécurité**, saisissez votre mot de passe actuel puis le nouveau deux fois, et choisissez **Changer le mot de passe**. Les autres appareils restent connectés ; déconnectez-les dans **Paramètres → Appareils** si vous pensez que quelqu’un d’autre connaît l’ancien mot de passe.

## Connexion en deux étapes {#two-factor-sign-in}

La connexion en deux étapes demande, en plus de votre mot de passe, un code à 6 chiffres provenant d’une application d’authentification (comme Google Authenticator, Microsoft Authenticator, 1Password ou Aegis).

1. Allez dans **Paramètres → Sécurité → Authentification à deux facteurs** et activez-la.
2. Scannez le code QR avec votre application d’authentification et saisissez le code qu’elle affiche.
3. **Enregistrez les codes de récupération** en lieu sûr. Chacun fonctionne une seule fois si vous perdez votre téléphone.

Lors de la connexion, le code vous sera demandé. Si l’horloge de votre téléphone n’est pas à l’heure, les codes sont refusés : réglez l’heure en mode automatique. Si vous perdez à la fois votre téléphone et les codes de récupération, demandez à l’administrateur de votre serveur de réinitialiser la connexion en deux étapes de votre compte.

## Appareils connectés {#signed-in-devices}

**Paramètres → Appareils** liste tous les navigateurs et applications connectés à votre compte, avec la date de leur dernière utilisation. Choisissez un appareil pour le déconnecter ; il devra se reconnecter.

## Applications musicales et clés API {#music-apps-and-api-keys}

**Paramètres → Sécurité** contient aussi les **Clés API** (pour les outils et les scripts) et les informations pour les applications musicales Subsonic comme Symfonium ou Feishin. Quand la connexion en deux étapes est activée, connectez-vous aux applications musicales avec une clé API plutôt qu’avec votre mot de passe.

## Trop de mots de passe erronés {#too-many-wrong-passwords}

Après 5 mots de passe erronés d’affilée, le compte est bloqué pendant 15 minutes, quel que soit l’appareil d’où viennent les tentatives. Consultez [Impossible de se connecter ou compte bloqué](help:login-problems).

## Supprimer votre compte {#deleting-your-account}

**Réglages → Sécurité → Supprimer mon compte** (dans les apps pour téléphone et tablette : **Réglages → Sécurité du compte**) supprime votre compte de ce serveur, avec ses profils, son historique, ses listes, playlists, notes et réglages. Saisissez votre mot de passe pour confirmer ; si vous vous connectez avec l’authentification unique, saisissez votre nom d’utilisateur. Cette action est définitive.

Le seul administrateur ne peut pas supprimer son propre compte : nommez d’abord quelqu’un d’autre administrateur. Les profils sont supprimés par le compte auquel ils appartiennent, dans **Réglages → Profils**. Les administrateurs peuvent supprimer n’importe quel compte dans **Administration → Utilisateurs**.
