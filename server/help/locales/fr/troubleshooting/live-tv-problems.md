---
title: La TV en direct ne se lance pas
summary: Les chaînes qui ne démarrent pas, se figent, affichent « Chaîne indisponible », « Tous les tuners sont utilisés » ou « Pas de signal », ou n’ont pas de guide.
section: troubleshooting
audience: everyone
keywords: tv en direct, live tv, chaîne indisponible, ne se lance pas, ne démarre pas, écran noir, image figée, se fige, iptv, xtream, connexions, guide manquant, aucune information, epg, tuner, réessayer en hls, tuners utilisés, tous les tuners, pas de signal, serveur occupé, conversion, décoder la tv en direct sur cet appareil, hdhomerun
related: live-tv, admin-live-tv, admin-tv-guide
order: 8
---

## Pour tout le monde {#for-everyone}

- **« Chaîne indisponible »** : la chaîne n’émet peut-être pas, ou le fournisseur rencontre des problèmes. Essayez une autre chaîne ; si aucune ne fonctionne, prévenez votre administrateur.
- **« Tous les tuners sont utilisés »** : chaque tuner est occupé par un enregistrement, une autre personne qui regarde ou une autre application. Arrêtez une autre chaîne ou un enregistrement, puis réessayez. Si un autre tuner reçoit la même chaîne, {{product}} l’utilise de lui-même.
- **« Cette chaîne n’a pas de signal pour le moment »** : le tuner ne parvient pas à recevoir la chaîne en ce moment (signal faible, mauvais temps, l’antenne, ou une chaîne cryptée). Essayez une autre chaîne ; si aucune n’a de signal, prévenez votre administrateur.
- **« Le serveur convertit déjà d’autres flux »** : le serveur convertit déjà autant de flux qu’il le peut. Réessayez dans un instant, ou activez **Décoder la TV en direct sur cet appareil** (ci-dessous) pour que cet appareil n’ait besoin d’aucune conversion.
- **Réessayer en HLS** : si une chaîne échoue, le message d’erreur propose **Réessayer en HLS**, qui demande au serveur de réempaqueter le flux. Cela règle souvent le cas des chaînes qui se figent ou affichent une image noire dans un navigateur.
- **Se fige au bout d’un moment** : en général, c’est la connexion au fournisseur. Réessayez dans un instant.
- **Trop de personnes regardent** : les fournisseurs IPTV et les tuners autorisent un nombre limité de flux simultanés. Si d’autres personnes regardent, une nouvelle chaîne peut ne pas démarrer tant que quelqu’un n’a pas arrêté. La Multivue utilise une connexion par vignette.
- **Aucune information de guide** : la chaîne n’est pas encore associée à un guide. Votre administrateur peut corriger cela.

### Décoder la TV en direct sur cet appareil {#decode-on-device}

**Paramètres → Lecture → Cet appareil → Décoder la TV en direct sur cet appareil** (dans un navigateur, visible en mode TV) lit les chaînes du tuner telles qu’il les envoie, pour que le serveur n’ait pas à les convertir : les chaînes démarrent plus vite et le serveur garde de la place pour les autres. Ce réglage est activé par défaut dans les applications Android et Fire TV, et désactivé sur iPhone, iPad, Apple TV et dans les navigateurs des TV Samsung, LG et Hisense, dont les lecteurs ne savent souvent pas afficher l’image d’un tuner telle qu’elle arrive. Dans les navigateurs Fire TV et Android TV, il est activé au départ.

- **Désactivez-le** si les chaînes ne démarrent pas, saccadent ou présentent des lignes (de fines rayures sur les images en mouvement). Le serveur convertit alors les chaînes du tuner pour cet appareil.
- **Activez-le** si les chaînes s’affichent bien mais tardent à démarrer, ou si vous voyez souvent *Le serveur convertit déjà d’autres flux*.

Les chaînes Internet (IPTV) ne sont pas concernées.

## Pour les administrateurs {#for-admins}

1. **Testez la source.** **Administration → Sources TV en direct** : modifiez la source et appuyez sur **Tester** (Xtream affiche l’état du compte et sa date d’expiration). Les comptes expirés sont la cause la plus fréquente.
2. **Vérifiez les limites de connexions.** Indiquez sur la source le nombre maximal de connexions du fournisseur pour que {{product}} vous avertisse avant de le dépasser. La limite d’un HDHomeRun est son nombre de tuners, lu sur l’appareil à chaque actualisation.
3. **Actualiser maintenant** sur la source si les chaînes ont changé.
4. **Lisez le journal.** **Administration → Activité et journaux → Journal du serveur** affiche l’erreur du fournisseur (par exemple HTTP 403 ou 509). Une chaîne qui ne démarre pas laisse un avertissement avec la chaîne, la personne, l’appareil et la raison. Quand un HDHomeRun refuse une chaîne parce que tous ses tuners sont utilisés, le journal indique aussi sur quoi chaque tuner est réglé et vers quelle adresse il envoie le flux, pour que vous puissiez distinguer un enregistrement ou une autre application d’une personne qui regarde.
5. **Pas de signal** : une chaîne sans signal sur un HDHomeRun est essayée sur vos autres tuners qui la reçoivent. Si elle n’a de signal nulle part, vérifiez l’antenne ou le câble et relancez la recherche des chaînes dans l’application du HDHomeRun ; les chaînes cryptées ne peuvent pas être lues.
6. **Guide manquant** : **Administration → Guide TV → Correspondance du guide**, filtrez par *Sans correspondance* ou *Guide manquant*. **Administration → Chaînes** signale les chaînes par un badge *Guide manquant*.
7. **Tuners dans Docker** : la découverte HDHomeRun et SAT>IP nécessite le mode réseau hôte (host networking), ou bien ajoutez le tuner par son adresse.
