---
title: Utilisateurs, autorisations, invitations et profils
summary: Ajouter des utilisateurs, inviter des personnes avec un lien, définir ce que chaque compte peut faire, et gérer les profils et profils enfants.
section: admin
audience: admin
keywords: utilisateurs, ajouter un utilisateur, inviter, invitation, lien d’invitation, autorisations, permissions, accès aux bibliothèques, limite de classification, contrôle parental, enfants, profils, flux, transcodage, domicile uniquement, téléchargements, tv en direct, dvr, gestionnaire de demandes, désactiver, réinitialiser la double authentification, 2fa, sso, oidc
related: profiles, admin-requests, admin-setup
order: 3
---

## Ajouter des personnes {#adding-people}

- **Ajouter un utilisateur** (**Administration → Utilisateurs**) : créez vous-même un compte et donnez le mot de passe à la personne.
- **Invitations** (**Administration → Invitations → Nouvelle invitation**) : créez un lien que la personne ouvre pour créer son propre compte. Choisissez ce que **Les nouveaux utilisateurs obtiennent**, la durée de validité du lien (**Expire après** : 1, 7, 30 ou 90 jours, ou jamais) et le nombre d’**Utilisations max.** Ensuite, **Copier le lien** et envoyez-le.
- **Authentification unique (SSO)** : **Administration → Paramètres du serveur → SSO** permet de se connecter avec votre fournisseur OpenID Connect (Authentik, Authelia, Keycloak…).

## Autorisations {#permissions}

Ouvrez un utilisateur dans **Administration → Utilisateurs** pour régler :

| Réglage | Effet |
|---|---|
| **Administrateur** | Accès complet aux paramètres du serveur, aux utilisateurs et à la personnalisation. |
| **Accès aux bibliothèques** | Les bibliothèques que l’utilisateur voit. |
| **Classification maximale** | Les titres classés au-dessus sont masqués. **Masquer les titres non classés** masque les titres sans classification. |
| **TV en direct**, **Enregistrement DVR**, **Téléchargements** | Active ou désactive chaque fonctionnalité. |
| **Autoriser le transcodage** | Désactivé, seule la lecture directe est autorisée. |
| **Autoriser le streaming hors du réseau domestique** | Désactivé, le compte ne fonctionne qu’à la maison. |
| **Flux simultanés max.** | Vide pour illimité. Partagé entre tous les profils du compte. |
| **Autorisations de demande** et quota | Par type (films, séries, 4K, musique, livres) : *Non*, *Demander* ou *Auto* (approbation automatique). |
| **Gérer les demandes** | Approuver et refuser les demandes de tout le monde sans être administrateur. |
| **Désactivé** | Bloque la connexion et révoque l’accès. |

Sélectionnez plusieurs utilisateurs pour une **Modification groupée**, et utilisez **Autorisations par défaut** pour les nouveaux comptes. Le menu **Plus** contient **Réinitialiser la double authentification** pour quelqu’un qui a perdu son application d’authentification.

## Profils {#profiles}

Les titulaires de compte ajoutent eux-mêmes leurs profils (**Paramètres → Profils**). Dans **Administration → Utilisateurs**, les profils sont affichés sous leur propriétaire. **Paramètres des profils** permet de régler :

- **Profils par compte** (6 par défaut) et si les profils sont autorisés ;
- **Limite de classification par défaut des profils Enfants** si les nouveaux profils enfants masquent les titres non classés, et s’ils **ignorent la musique explicite** (activé par défaut : les titres marqués explicites sont masqués et jamais lus ; chaque profil a son propre interrupteur **Ignorer la musique explicite**) ;
- **Les profils Enfants peuvent regarder la TV en direct** (les chaînes n’ont pas de classification par âge, c’est donc désactivé par défaut).

Un profil n’obtient jamais plus que son propriétaire : la limite de classification la plus stricte l’emporte et l’accès aux bibliothèques est un sous-ensemble de celui du propriétaire.

## Profils sans mot de passe {#passwordless-profiles}

**Administration → Paramètres du serveur → Général → Autoriser les profils sans mot de passe** permet d’ouvrir depuis le sélecteur de profils les comptes non administrateurs sans mot de passe, éventuellement avec un code PIN. Les administrateurs ont toujours besoin d’un mot de passe.
