---
title: Réseau et HTTPS
summary: Choisissez comment les utilisateurs accèdent au serveur — en direct, derrière votre propre proxy inverse ou avec le HTTPS intégré — et configurez l’accès à distance.
section: admin
audience: admin
keywords: réseau, https, ssl, certificat, lets encrypt, proxy inverse, reverse proxy, nginx, traefik, caddy, cloudflare tunnel, tailscale, proxys de confiance, trusted proxies, x-forwarded-for, redirection de port, port forward, upnp, accès à distance, url publique, public url
related: remote-connection, admin-security, admin-adaptive-streaming
order: 4
---

**Administration → Réseau et HTTPS** détermine comment les utilisateurs accèdent au serveur. Les modifications s’appliquent immédiatement, sans redémarrage.

## Mode de connexion {#connection-mode}

| Mode | À utiliser quand |
|---|---|
| **Direct** (par défaut) | Les utilisateurs se connectent directement au port 8484 : à la maison, via un VPN ou Tailscale, ou grâce à une redirection de port. |
| **Derrière mon proxy inverse** | Vous utilisez déjà Nginx, Traefik, Caddy, Nginx Proxy Manager, SWAG ou Cloudflare Tunnel. La page affiche une configuration prête à copier pour chacun. |
| **HTTPS intégré** | Pas de proxy, mais vous voulez un certificat. {{product}} exécute lui-même Caddy et obtient un certificat Let's Encrypt gratuit. |

### Vérification de la connexion {#connection-check}

Ce cadre indique comment votre propre requête est arrivée. S’il signale que votre requête est passée par un proxy qui n’est pas de confiance, ajoutez l’adresse de ce proxy sous **Proxys de confiance** ; sinon, tous les visiteurs semblent être le proxy, et les mots de passe erronés d’une seule personne peuvent bloquer tout le monde.

### Exemples de configuration de proxy {#proxy-configuration-examples}

Réglez **Adresse de Vibe vue par votre proxy** sur l’adresse que votre proxy peut réellement joindre. Le fichier Docker Compose
standard utilise `vibe:8484` ; le kit de déploiement conserve `mediamax:8484`. Un proxy qui tourne directement sur la même machine peut utiliser
`127.0.0.1:8484`. Ce champ modifie les exemples prêts à copier ; il ne renomme pas les conteneurs et ne change pas les paramètres du serveur.

### Ce dont le HTTPS intégré a besoin {#built-in-https-needs}

- un domaine dont le DNS pointe vers le serveur ;
- les ports 80 et 443 accessibles depuis Internet (redirigés sur votre routeur) et utilisés par rien d’autre ;
- avec Docker, les ports 80 et 443 publiés en plus du 8484.

Utilisez le **Mode test** (environnement de staging de Let's Encrypt) pendant que vous mettez au point le DNS et les ports, pour éviter les limites de fréquence.

## Accès à distance {#remote-access}

**Administration → Accès à distance** affiche l’adresse externe du serveur et peut **Rediriger un port automatiquement (UPnP)** sur les routeurs qui le permettent. Une redirection de port sans HTTPS envoie les mots de passe en clair : préférez le HTTPS intégré, votre propre proxy, un Cloudflare Tunnel ou Tailscale.

## URL publique {#public-url}

Renseignez **Administration → Paramètres du serveur → Général → URL publique** (par exemple `https://media.example.com`). Elle est utilisée dans les liens, les invitations, l’écran de code de connexion de la TV et les webhooks.

## Autres sites web {#other-websites}

Les pages web d’autres adresses ne peuvent pas utiliser l’API depuis un navigateur ; l’adresse du serveur et son URL publique le peuvent toujours. Ajoutez une application web à vous sur une autre adresse dans **Administration → Réseau et HTTPS → Autres sites web** (par exemple `https://app.example.com`). Tout autre site peut encore lire le nom du serveur (les applications TV vérifient une adresse avec), lire les liens média qui portent un jeton (Chromecast) et utiliser l’API Subsonic (lecteurs de musique web).

## Impossible de se connecter depuis l’extérieur ? {#can-t-connect-from-outside}

Consultez [Impossible de se connecter hors de chez soi](help:remote-connection). Derrière un CGNAT (courant avec les connexions mobiles), les connexions entrantes ne peuvent pas fonctionner du tout ; utilisez Cloudflare Tunnel ou Tailscale.
