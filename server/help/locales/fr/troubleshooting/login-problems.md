---
title: Impossible de se connecter ou compte verrouillé
summary: Mots de passe oubliés, comptes verrouillés, codes de double authentification refusés et connexion sur une TV.
section: troubleshooting
audience: everyone
keywords: connexion, se connecter, login, sign in, mot de passe, oublié, verrouillé, bloqué, lockout, trop de tentatives, double authentification, deux facteurs, 2fa, code, code de récupération, pin, désactivé, session expirée, déconnecté, banni
related: account-security, apps-and-devices, admin-security
order: 6
---

## Mot de passe oublié {#forgot-your-password}

Il n’y a pas de réinitialisation par e-mail : demandez à l’administrateur de votre serveur de vous définir un nouveau mot de passe dans **Administration → Utilisateurs**.

## « Trop de tentatives » ou compte verrouillé {#too-many-attempts-or-locked-out}

Après 5 mauvais mots de passe d’affilée, le compte est verrouillé pendant **15 minutes**, quel que soit l’appareil d’où venaient les tentatives. Patientez et réessayez. Si cela se reproduit, quelqu’un essaie peut-être de deviner votre mot de passe : prévenez votre administrateur et activez la connexion à deux facteurs.

Si tout votre réseau ne parvient plus à joindre le serveur après de nombreuses tentatives échouées, votre adresse a peut-être été bannie par les outils de sécurité du serveur. Votre administrateur peut la débannir dans **Administration → Sécurité**.

## Code de double authentification refusé {#two-factor-code-rejected}

- Vérifiez que l’heure de votre téléphone est réglée automatiquement : les codes dépendent de l’horloge.
- Utilisez un nouveau code ; chacun dure 30 secondes.
- Vous avez perdu votre téléphone ? Utilisez plutôt l’un de vos **Codes de récupération**.
- Pas de codes de récupération non plus ? Demandez à votre administrateur de **Réinitialiser la double authentification** de votre compte.

## Code PIN de profil oublié {#forgot-a-profile-pin}

Le titulaire du compte peut modifier ou supprimer le code PIN dans **Paramètres → Profils**.

## Déconnecté sans raison apparente {#signed-out-unexpectedly}

Les sessions se terminent après une période d’inactivité définie par votre administrateur, lorsque vous changez votre mot de passe et déconnectez vos appareils, ou lorsque quelqu’un déconnecte un appareil depuis **Paramètres → Appareils**. Reconnectez-vous simplement.

## « Ce compte est désactivé » {#this-account-is-disabled}

Votre administrateur a désactivé le compte. Contactez-le.

## Se connecter sur une TV {#signing-in-on-a-tv}

Utilisez **Utiliser votre téléphone** / **Associer avec un code** plutôt que de taper un mot de passe avec la télécommande. Voir [Installer les applications et se connecter sur une TV](help:apps-and-devices).
