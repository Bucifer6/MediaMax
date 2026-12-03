---
title: La TV en direct ne se lance pas
summary: Les chaînes qui ne démarrent pas, se figent, affichent « Chaîne indisponible » ou n’ont pas de guide.
section: troubleshooting
audience: everyone
keywords: tv en direct, live tv, chaîne indisponible, ne se lance pas, ne démarre pas, écran noir, image figée, se fige, iptv, xtream, connexions, guide manquant, aucune information, epg, tuner, réessayer en hls
related: live-tv, admin-live-tv, admin-tv-guide
order: 8
---

## Pour tout le monde {#for-everyone}

- **« Chaîne indisponible »** : la chaîne n’émet peut-être pas, ou le fournisseur rencontre des problèmes. Essayez une autre chaîne ; si aucune ne fonctionne, prévenez votre administrateur.
- **Réessayer en HLS** : si une chaîne échoue, le message d’erreur propose **Réessayer en HLS**, qui demande au serveur de réempaqueter le flux. Cela règle souvent le cas des chaînes qui se figent ou affichent une image noire dans un navigateur.
- **Se fige au bout d’un moment** : en général, c’est la connexion au fournisseur. Réessayez dans un instant.
- **Trop de personnes regardent** : les fournisseurs IPTV et les tuners autorisent un nombre limité de flux simultanés. Si d’autres personnes regardent, une nouvelle chaîne peut ne pas démarrer tant que quelqu’un n’a pas arrêté. La Multivue utilise une connexion par vignette.
- **Aucune information de guide** : la chaîne n’est pas encore associée à un guide. Votre administrateur peut corriger cela.

## Pour les administrateurs {#for-admins}

1. **Testez la source.** **Administration → Sources TV en direct** : modifiez la source et appuyez sur **Tester** (Xtream affiche l’état du compte et sa date d’expiration). Les comptes expirés sont la cause la plus fréquente.
2. **Vérifiez les limites de connexions.** Indiquez sur la source le nombre maximal de connexions du fournisseur pour que {{product}} vous avertisse avant de le dépasser.
3. **Actualiser maintenant** sur la source si les chaînes ont changé.
4. **Lisez le journal.** **Administration → Activité et journaux → Journal du serveur** affiche l’erreur du fournisseur (par exemple HTTP 403 ou 509).
5. **Guide manquant** : **Administration → Guide TV → Correspondance du guide**, filtrez par *Sans correspondance* ou *Guide manquant*. **Administration → Chaînes** signale les chaînes par un badge *Guide manquant*.
6. **Tuners dans Docker** : la découverte HDHomeRun et SAT>IP nécessite le mode réseau hôte (host networking), ou bien ajoutez le tuner par son adresse.
