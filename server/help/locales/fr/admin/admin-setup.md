---
title: Première configuration
summary: Ce que fait l’assistant de configuration et ce qu’il faut configurer ensuite.
section: admin
audience: admin
keywords: configuration, installation, assistant, setup, wizard, install, premier lancement, compte administrateur, nom du serveur, url publique, public url, tmdb, premiers pas, démarrer
related: admin-libraries, admin-users, admin-network
order: 1
---

La première fois que vous ouvrez un nouveau serveur, l’assistant de configuration vous demande :

1. **Nom du serveur** : affiché dans toutes les applications. Vous pourrez le modifier plus tard dans **Administration → Studio de personnalisation**.
2. **Créez votre compte administrateur** : ce compte gère le serveur, les utilisateurs et la personnalisation. Choisissez un mot de passe robuste ; les administrateurs en ont toujours besoin d’un.
3. **Ajoutez votre première bibliothèque** : un dossier de films, de séries, de musique ou de photos (voir [Bibliothèques, analyse et nommage des dossiers](help:admin-libraries)).
4. **TV en direct et IPTV** : facultatif ; choisissez **Passer pour l’instant** si vous n’en avez pas besoin.

Ouvert par son adresse sur votre réseau domestique, il ne demande rien de plus. Ouvert autrement (par son domaine via un proxy inverse, ou depuis l'extérieur de votre réseau), l'étape du compte administrateur demande aussi un **code de configuration** à usage unique : Vibe l'écrit dans son journal au démarrage et le garde dans `setup-code.txt` dans son dossier de données jusqu'à ce que le serveur soit configuré. Ainsi, personne d'autre ne peut s'approprier un nouveau serveur avant vous.

## Étapes suivantes {#next-steps}

| À faire | Où |
|---|---|
| Ajouter une clé API TMDB pour les affiches, résumés et acteurs (gratuite pour un usage personnel) | **Administration → Paramètres du serveur → Général** |
| Définir l’**URL publique** si des personnes se connecteront depuis l’extérieur | **Administration → Paramètres du serveur → Général** |
| Choisir comment on accède au serveur (en direct, via votre propre proxy ou avec le HTTPS intégré) | **Administration → Réseau et HTTPS** ([guide](help:admin-network)) |
| Activer le transcodage matériel | **Administration → Paramètres du serveur → Transcodage** ([guide](help:admin-transcoding)) |
| Inviter la famille et les amis | **Administration → Invitations** ([guide](help:admin-users)) |
| Personnaliser : logo, couleurs, rangées de l’accueil | **Administration → Studio de personnalisation** ([guide](help:admin-branding)) |
| Planifier des sauvegardes | **Administration → Sauvegardes** ([guide](help:admin-backups)) |

## Le tableau de bord d’administration {#the-admin-dashboard}

**Administration → Vue d’ensemble** montre qui regarde en ce moment (avec la méthode de lecture et la raison d’un éventuel transcodage), le nombre d’éléments des bibliothèques, l’espace disque et l’activité récente. Chaque flux indique la bande passante qu’il utilise et la vitesse de connexion du spectateur, mesurée d’après la vitesse de téléchargement de sa vidéo, avec un avertissement quand la connexion est à peine plus rapide que le flux ; sélectionnez un titre pour l’ouvrir. **Bande passante** montre ce que le serveur diffuse en ce moment, réparti entre le réseau domestique et les spectateurs à distance, avec un graphique des dernières 24 heures (ou un tableau : **Afficher en tableau**). Tout se trouve aussi dans **Administration → Activité et journaux**.
