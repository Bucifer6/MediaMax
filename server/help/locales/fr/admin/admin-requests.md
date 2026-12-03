---
title: Demandes, applications *arr, téléchargements et notifications
summary: Connecter Radarr, Sonarr, Lidarr et Readarr, définir les quotas et l’approbation des demandes, suivre les téléchargements et envoyer des notifications.
section: admin
audience: admin
keywords: demandes, requests, radarr, sonarr, lidarr, readarr, bazarr, arr, automatisation des médias, quota, approbation automatique, auto-approve, téléchargements, file d’attente, calendrier, recherchés, wanted, notifications, discord, slack, telegram, ntfy, gotify, pushover, e-mail, email, smtp, webhook, overseerr, jellyseerr, liste noire, blacklist
related: requesting, admin-users, problem-with-a-title
order: 11
---

## 1. Connecter vos applications *arr {#1-connect-your-arr-apps}

**Administration → Paramètres du serveur → Automatisation des médias (*arr)** : ajoutez Radarr (films), Sonarr (séries), Lidarr (musique), Readarr (livres) ou Bazarr (sous-titres) avec son URL et sa clé API, puis choisissez le profil de qualité et le dossier racine. Marquez un second Radarr ou Sonarr comme **4K** pour les demandes en 4K. Les correspondances de chemins traduisent les chemins de l’application *arr en chemins vus par {{product}}.

{{product}} fournit un webhook à chaque application *arr, afin que les téléchargements terminés soient importés et analysés immédiatement.

## 2. Activer les demandes {#2-turn-on-requests}

**Administration → Paramètres du serveur → Demandes** :

- **Activer les demandes** (la fonctionnalité Découvrir doit aussi être activée dans **Studio de personnalisation → Fonctionnalités**).
- **Quota par défaut** : combien de demandes par type sur combien de jours, pour les utilisateurs sans quota propre.
- **Les gestionnaires de demandes n’ont pas de quota**, **Pas de quota pour les types approuvés automatiquement**.
- **Approuver automatiquement les titres bien notés** : approuve les demandes de films et de séries ayant au moins cette note sur TMDB.
- **Masquer par défaut dans Découvrir les titres déjà présents dans la bibliothèque**.

Les films et les séries nécessitent une clé API TMDB. Qui peut demander quoi, et quelles demandes sont approuvées automatiquement, se règle par utilisateur dans **Administration → Utilisateurs** (voir [Utilisateurs et autorisations](help:admin-users)).

## 3. Traiter les demandes {#3-handle-requests}

La page **Demandes** liste les demandes de tout le monde. **Approuver** ou **Refuser** (avec une raison), modifier les saisons ou les **Paramètres de téléchargement personnalisés**, utiliser les actions groupées et gérer la liste noire. Les utilisateurs disposant de **Gérer les demandes** peuvent le faire sans être administrateurs. La page **Problèmes** regroupe les problèmes signalés.

## Tableau de bord des téléchargements {#downloads-dashboard}

**Administration → Téléchargements** affiche l’état de santé de chaque application *arr, avec des onglets **File d’attente** (actualisée toutes les 10 secondes), **Calendrier** et **Recherchés**.

## Notifications {#notifications}

**Administration → Paramètres du serveur → Notifications** : ajoutez Discord, Slack, Telegram, ntfy, Gotify, Pushover, e-mail (SMTP) ou un webhook JSON, et choisissez les événements : nouvelle demande, approuvée, refusée, disponible, échec, commentaires, nouveau problème, résolu, etc. Les utilisateurs reçoivent aussi des notifications dans la cloche en haut de l’écran.
