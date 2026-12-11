---
title: Sources TV en direct et tuners
summary: Ajouter des sources Xtream Codes, M3U, HDHomeRun, TVHeadend, SAT>IP et Enigma2, et configurer les enregistrements.
section: admin
audience: admin
keywords: tv en direct, live tv, iptv, xtream codes, m3u, playlist, hdhomerun, tvheadend, sat>ip, enigma2, tuner, connexions, replay, catch-up, vod, séries, retransmission, restream, dvr, enregistrements, marge, padding, comskip, publicités, chaînes
related: admin-tv-guide, live-tv-problems, recordings
order: 8
---

Ajoutez des sources dans **Administration → Sources TV en direct → Ajouter une source**.

| Source | Remarques |
|---|---|
| **Xtream Codes** | Saisissez l’URL du portail, le nom d’utilisateur et le mot de passe, puis appuyez sur **Tester** pour voir l’état du compte, son expiration et les totaux. Importe les chaînes en direct et crée des bibliothèques *Films* et *Séries* à partir du catalogue du fournisseur. |
| **Playlist M3U** | N’importe quelle URL M3U ou M3U8. Les attributs `url-tvg`, `tvg-*` et `catchup-source` sont lus. |
| **HDHomeRun** | Détecté automatiquement sur le réseau local, ou ajoutez-le par son adresse. |
| **TVHeadend** | Chaînes, guide et enregistrements depuis un serveur TVHeadend. |
| **SAT>IP** | Tuners satellite et câble compatibles SAT>IP. |
| **Enigma2** | Récepteurs avec OpenWebif (VU+, Dreambox…). |

## Bon à savoir {#good-to-know}

- **Retransmission** : les flux passent par le serveur, ce qui masque vos identifiants chez le fournisseur et partage une seule connexion amont par chaîne entre les spectateurs.
- **Limites de connexions** : indiquez sur la source le nombre maximal de connexions du fournisseur ; {{product}} vous avertit avant qu’il ne soit dépassé.
- Le **Replay** est activé sur les chaînes qui le prennent en charge.
- Chaque source dispose d’**Actualiser maintenant** et s’actualise selon son propre planning.
- **Administration → Chaînes** permet de renuméroter, renommer et masquer des chaînes, et affiche un badge **Guide manquant** là où il n’y a pas de données de guide.

## Enregistrements (DVR) {#recordings-dvr}

**Administration → Paramètres du serveur → DVR** :

- **Dossier des enregistrements** (placez-le sur un disque avec beaucoup d’espace).
- **Marge de début par défaut** et **Marge de fin par défaut**, en minutes.
- **Détecter les publicités** : exécute comskip sur les enregistrements terminés et ajoute des repères *Passer la pub* (comskip doit être installé).

Les utilisateurs ont aussi besoin de l’autorisation **Enregistrement DVR** (**Administration → Utilisateurs**). Seules les personnes qui l’ont voient la bibliothèque **Recordings** ; les profils enfant de leurs comptes voient les enregistrements dans la limite de leur classification.

Si le serveur redémarre pendant un enregistrement, il poursuit l’enregistrement dans une seconde partie à son retour, puis réunit les parties en un seul fichier à la fin du programme. L’enregistrement indique alors pendant combien de temps il a été interrompu. Si les parties ne peuvent pas être réunies, rien n’est supprimé : la partie supplémentaire est conservée à côté de l’enregistrement, listée avec lui, et supprimée lorsque vous supprimez l’enregistrement.

## Docker et tuners {#docker-and-tuners}

La découverte HDHomeRun et SAT>IP utilise la diffusion (broadcast) sur le réseau local, qui ne traverse pas le réseau bridge par défaut de Docker. Utilisez le mode réseau host ou ajoutez le tuner par son adresse. Étape suivante : configurer le [guide TV](help:admin-tv-guide).
