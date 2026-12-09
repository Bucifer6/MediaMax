---
title: Migrer depuis Emby, Jellyfin ou Plex
summary: Importer les utilisateurs, leurs autorisations, l’historique de visionnage, les points de reprise, les favoris, les playlists et les collections depuis Emby, Jellyfin ou Plex, et envoyer à chacun un lien pour définir son mot de passe.
section: admin
audience: admin
keywords: emby, jellyfin, plex, migrer, migration, importer, import, déménager, changer, utilisateurs, vus, historique, reprise, favoris, favourites, favorites, playlists, collections, boxsets, mot de passe, clé api, api key, jeton plex, plex token, x-plex-token, correspondance de chemins, path mapping, playback reporting, import de playlists, spotify, tidal, youtube, google cloud, client id, uri de redirection
related: admin-users, admin-libraries, admin-backups, playlist-import
order: 18
---

**Administration → Importer depuis un autre serveur** copie ce dont vos utilisateurs ont besoin depuis **Emby Server 4.x**, **Jellyfin 10.8+** ou
**Plex Media Server** vers {{product}}. L’ancien serveur est seulement lu, jamais modifié : vous pouvez donc garder les deux en service pendant
la transition. Choisissez en haut de la page le serveur d’où vous venez ; chacun conserve ses propres réglages.

## Avant de commencer {#before-you-start}

1. Ajoutez vos bibliothèques à {{product}} et laissez la première analyse se terminer : les titres qui ne sont pas encore dans une bibliothèque {{product}}
   ne peuvent pas recevoir d’historique de visionnage.
2. Obtenez une clé pour l’ancien serveur :
   - **Emby** : *Settings → Advanced → API Keys*, créez une clé.
   - **Jellyfin** : *Dashboard → API Keys*, ajoutez une clé.
   - **Plex** : le jeton du **propriétaire du serveur**. Connectez-vous à Plex Web en tant que propriétaire, ouvrez n’importe quel titre, choisissez
     *⋯ → Get Info → View XML* et copiez la valeur qui suit `X-Plex-Token=` dans la barre d’adresse.

## Se connecter {#connect}

Saisissez l’adresse du serveur et la clé, puis **Tester la connexion** et **Enregistrer**. La clé (ou le jeton) est stockée sur le
serveur et n’est plus jamais affichée.

- Emby / Jellyfin : généralement `http://192.168.1.20:8096` (certaines installations Emby nécessitent `/emby` à la fin).
- Plex : le serveur de votre réseau domestique, généralement `http://192.168.1.20:32400`. {{product}} interroge aussi
  **plex.tv** (via Internet) pour obtenir vos utilisateurs, les bibliothèques que vous partagez avec eux et leurs jetons d’accès.

Si l’ancien serveur voit vos médias sous d’autres chemins que {{product}} (autre ordinateur, lettres de lecteur Windows,
conteneur), ajoutez des **Correspondances de chemins**, par exemple `D:\Movies` → `/mnt/d/Movies`. Elles servent à associer les fichiers et
les bibliothèques.

## Aperçu {#preview}

Les deux aperçus sont des simulations : ils lisent l’ancien serveur et ne modifient rien.

- **Aperçu rapide** ne demande que des totaux (vus, points de reprise, favoris, historique, playlists par utilisateur). Il prend
  quelques secondes, même avec des dizaines de milliers de titres et des dizaines d’utilisateurs.
- **Aperçu complet** lit et associe chaque titre : vous voyez combien seront trouvés et pourquoi les autres ne le seront pas.

L’aperçu affiche :

- **Bibliothèques** : à quelle bibliothèque {{product}} correspond chaque ancienne bibliothèque, par dossier (après les correspondances de chemins) ou par nom.
  Les utilisateurs n’obtiennent que les bibliothèques correspondant à une bibliothèque qu’ils pouvaient voir ; *Toutes les bibliothèques* reste *toutes*.
- **Utilisateurs** : *Créer* (nouveau compte), *Fusionner les données* (un compte avec le même nom d’utilisateur existe, ou a déjà été importé :
  seules les données de visionnage sont ajoutées), *Mettre à jour* (écrase aussi ses autorisations) ou *Ignorer*. Décochez les personnes que vous ne
  voulez pas importer. Les notes sous un nom expliquent ce qui n’a pas pu être copié à l’identique.
- **Totaux associés**. Les titres sont associés d’abord par identifiant TMDB/IMDb/TVDB (les épisodes par l’identifiant de leur série, plus les numéros de saison et
  d’épisode), puis par chemin de fichier, puis par titre et année. Quelques exemples non associés vous aident à corriger les correspondances de chemins.

## Ce qui est copié {#what-is-copied}

| | Emby | Jellyfin | Plex |
|---|---|---|---|
| Nom d’utilisateur, nom affiché | ✓ | ✓ | Nom d’utilisateur Plex (utilisateurs gérés : leur nom) et titre |
| Administrateur | ✓ | ✓ | Le propriétaire du serveur |
| Désactivé | ✓ | ✓ | — |
| Affiché sur l’écran de connexion | Sauf *hidden from login screens* | Sauf *hidden* | Membres de Plex Home |
| Streaming hors du domicile | *Allow remote connections* | *Allow remote connections* | Toujours autorisé |
| Flux simultanés max. | *Simultaneous stream limit* | *Maximum active sessions* | Illimité |
| TV en direct / DVR | ✓ | ✓ | *Allow Live TV* |
| Téléchargements | ✓ | ✓ | *Allow downloads (sync)* |
| Classification maximale | Classification parentale | Classification parentale | Filtre de classification du partage ; les utilisateurs restreints sans filtre reçoivent PG |
| Accès aux bibliothèques | ✓ | ✓ | Bibliothèques partagées (aucune quand plex.tv ne précise pas lesquelles) |
| Vu, nombre de lectures, dernière lecture | ✓ | ✓ | ✓ (ceux de chaque utilisateur) |
| Position de reprise | ✓ | ✓ | ✓ (utilisateurs avec un jeton de partage) |
| Favoris | ✓ | ✓ | Plex n’en a pas |
| Historique de lecture | Plugin Playback Reporting | Plugin Playback Reporting | Historique de visionnage du serveur |
| Playlists | ✓ | ✓ | Playlists vidéo (utilisateurs avec un jeton de partage) |
| Collections | ✓ | ✓ | ✓ |
| Métadonnées et illustrations (facultatif) | ✓ | ✓ | ✓ (premiers genres et acteurs) |

Les titres vus ne redeviennent jamais non vus ici, les nombres de lectures ne font qu’augmenter, et un point de reprise est ignoré lorsque le titre est
déjà vu dans {{product}} ou a une position plus récente. Les *blocked tags* de Jellyfin ne peuvent pas être copiés ; les résultats le signalent.

**Métadonnées et illustrations** copie les descriptions, genres, acteurs, notes, dates de sortie, affiches, arrière-plans, logos, affiches de
saison et images d’épisode des titres associés. Seul ce qui manque à {{product}} est complété, sauf si vous activez
*Remplacer les métadonnées que {{product}} possède déjà*, et aucun champ que vous avez verrouillé sur un titre n’est jamais modifié. Les illustrations sont copiées
sur ce serveur : elles continuent donc de fonctionner après l’arrêt de l’ancien serveur. Pour ne transférer que les métadonnées, décochez tous
les utilisateurs avant de commencer.

### Utilisateurs Plex {#plex-users}

- **Amis** avec qui vous partagez le serveur : {{product}} utilise le jeton d’accès que plex.tv conserve pour chaque partage afin de lire
  les marqueurs « vu », les points de reprise et les playlists propres à cette personne.
- **Utilisateurs gérés de Plex Home** : ils n’ont généralement pas ce jeton. Pour eux, les titres vus (avec la date) proviennent de
  l’historique de visionnage du serveur ; les points de reprise et les playlists ne peuvent pas être lus.
- Plex n’a ni accès à distance ni limite de flux par utilisateur : les utilisateurs Plex importés n’en ont donc pas. Les adresses e-mail Plex
  ne sont pas enregistrées.

### Historique de lecture {#play-history}

Les lignes d’historique alimentent les statistiques de vos utilisateurs et leur *Bilan de l’année*. Plex les conserve sur le serveur. Emby et Jellyfin ne les ont
qu’avec le plugin **Playback Reporting** ; sans lui, l’import ignore simplement l’historique et le signale.

## Mots de passe et liens de définition du mot de passe {#passwords-and-set-password-links}

L’ancien serveur ne révèle pas les mots de passe : les nouveaux comptes reçoivent donc un mot de passe aléatoire que personne ne connaît et un **lien
à usage unique pour définir le mot de passe**. Après l’import, les résultats listent chaque lien : **Copier le lien** pour chaque personne, **Copier tous les liens**,
ou **Télécharger le CSV**. Les liens ne fonctionnent qu’une fois et expirent après le nombre de jours choisi. Traitez-les comme des mots de passe.

Relancer l’import génère de nouveaux liens pour les personnes qui n’ont pas encore utilisé le leur (les anciens liens cessent de fonctionner).
Les comptes qui existaient déjà conservent leur mot de passe. Les utilisateurs désactivés ne reçoivent pas de lien.

## Relancer l’import {#running-it-again}

L’import s’exécute en arrière-plan avec une progression par étape ; vous pouvez quitter la page. Vous pouvez le relancer autant de fois que vous
le souhaitez sans risque, par exemple après une analyse de bibliothèque pour récupérer des titres qui manquaient : les comptes ne sont pas dupliqués, les playlists et
les collections sont complétées plutôt que copiées deux fois, les lignes d’historique ne sont pas ajoutées deux fois, et rien de déjà vu n’est
jamais réinitialisé. Un seul import s’exécute à la fois. Chaque exécution est consignée dans **Administration → Activité et journaux**.

## Import de playlists {#playlist-import}

Indépendamment de l’import de serveur ci-dessus, chaque utilisateur peut importer ses propres playlists depuis
Spotify, Tidal, YouTube / YouTube Music, Deezer, Plex ou un fichier d’export (**Playlists → Importer des
playlists**, voir *Importer vos playlists*). **Paramètres du serveur → Import de playlists** contient son
interrupteur et les identifiants de connexion. **Import de playlists** (activé par défaut) est indépendant de
l’interrupteur de l’import d’historique ; les profils enfants ne le voient jamais.

Deezer, Plex et les fichiers d’export n’exigent aucune configuration (les liens Deezer doivent être des playlists
publiques). Se connecter avec Spotify, Tidal ou Google demande une application à vous chez ce service. Renseignez
d’abord l’**URL publique** du serveur (**Général**) : c’est la base des adresses de redirection ci-dessous. À défaut,
l’adresse utilisée par le navigateur est reprise. Les connexions doivent être lancées et terminées dans le même
navigateur, à cette adresse.

### Spotify {#playlist-import-spotify}

Depuis février 2026, une application Spotify en Development Mode doit appartenir à un compte **Spotify Premium** et
accepte **5 utilisateurs au maximum**.

1. Ouvrez **developer.spotify.com/dashboard** avec le compte Premium et créez une application. Choisissez
   **Web API**.
2. Ajoutez exactement l’URI de redirection `<votre URL publique>/api/v1/playlist-import/callback/spotify`. Spotify
   exige https (sauf pour les adresses de bouclage).
3. Dans **User Management**, ajoutez l’e-mail du compte Spotify de chaque personne.
4. Copiez le **Client ID** dans {{product}}. Le secret est facultatif : la connexion utilise PKCE.

On ne peut importer que les playlists dont on est propriétaire ou collaborateur, plus les titres likés. Pour les
autres, on peut copier les morceaux dans une playlist à soi, ou l’exporter avec TuneMyMusic ou Exportify et envoyer
le fichier.

### Tidal {#playlist-import-tidal}

1. Créez une application sur **developer.tidal.com**.
2. Ajoutez l’URI de redirection `<votre URL publique>/api/v1/playlist-import/callback/tidal` et les portées
   `playlists.read collection.read`.
3. Copiez le **client id** et le **client secret** dans {{product}}.

### Google : YouTube et YouTube Music {#playlist-import-google}

1. Dans la **console Google Cloud**, créez un nouveau projet.
2. Activez **YouTube Data API v3**.
3. Configurez l’**écran de consentement OAuth** en *Externe*, en *Test*, et ajoutez le compte Google de chaque
   personne comme **utilisateur de test** (jusqu’à 100).
4. Dans **Identifiants**, créez un **ID client OAuth** de type **Téléviseurs et périphériques à entrée limitée** et
   copiez le **client id** et le **client secret** dans {{product}}.
5. Facultatif : créez une **clé API** (Identifiants → Clé API), limitez-la à YouTube Data API v3 et collez-la aussi.
   Elle sert de solution de repli pour lire les liens YouTube publics et recherche les vidéos des fichiers Google
   Takeout des utilisateurs par lots de 50 : sans elle, 2 500 vidéos au plus sont recherchées par playlist, une par une
   (environ 10 minutes).

Les personnes se connectent en saisissant un code sur google.com/device.

### Confidentialité {#playlist-import-privacy}

Les jetons de connexion restent dans la mémoire du serveur pendant l’import (30 minutes au plus) et ne sont jamais
enregistrés. Les secrets saisis ici sont stockés sur le serveur et ne sont plus jamais affichés.
