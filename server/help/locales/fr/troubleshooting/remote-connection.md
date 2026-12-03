---
title: Impossible de se connecter depuis l’extérieur
summary: Pourquoi le serveur fonctionne à la maison mais pas en données mobiles ou chez un ami, et comment y remédier.
section: troubleshooting
audience: everyone
keywords: à distance, distant, extérieur, hors de chez soi, données mobiles, 4g, 5g, impossible de se connecter, impossible de joindre le serveur, hors ligne, serveur hors ligne, nouvelle tentative, redirection de port, port forward, https, certificat, domicile uniquement, vpn, tailscale
related: login-problems, admin-network, buffering
order: 5
---

## Pour tout le monde {#for-everyone}

- **Utilisez la bonne adresse.** À la maison, vous utilisez peut-être une adresse comme `192.168.1.10:8484`, qui ne fonctionne qu’à l’intérieur de votre réseau domestique. Hors de chez vous, il vous faut l’adresse publique du serveur (souvent `https://…`). Demandez-la à votre administrateur.
- **« Impossible de joindre le serveur »** : vérifiez votre propre connexion Internet, puis essayez l’adresse dans un navigateur.
- **Page « Serveur hors ligne — nouvelle tentative… »** : le navigateur n’a pas pu joindre le serveur au chargement de la page. Laissez-la ouverte : elle revérifie toutes les quelques secondes et ouvre {{product}} d’elle-même dès que le serveur répond. Rien de ce que vous regardiez n’est stocké sur l’appareil.
- **Votre compte est peut-être limité au domicile.** Si le streaming hors du réseau domestique n’est pas autorisé pour votre compte, la lecture échoue hors de chez vous. Demandez à votre administrateur.
- **Avertissements de certificat** : ne passez pas outre un avertissement de sécurité du navigateur ; prévenez votre administrateur.

## Pour les administrateurs {#for-admins}

1. **Définissez une URL publique** dans **Administration → Paramètres du serveur → Général**, et communiquez cette adresse.
2. **Rendez le serveur joignable** de l’une de ces façons (voir [Réseau et HTTPS](help:admin-network)) :
   - le HTTPS intégré avec un nom de domaine et les ports 80 et 443 redirigés ;
   - votre propre proxy inverse (Nginx, Traefik, Caddy, Nginx Proxy Manager) ;
   - Cloudflare Tunnel ou Tailscale, qui fonctionnent aussi derrière un CGNAT (fréquent sur les box 4G/5G, où la redirection de port est impossible) ;
   - une redirection du port 8484 (HTTP simple : les mots de passe ne sont pas chiffrés).
3. **Vérifiez la connexion** dans **Administration → Réseau et HTTPS → Vérification de la connexion**, en l’ouvrant via l’adresse publique.
4. **Les flux s’arrêtent au bout d’une minute derrière votre propre proxy** : désactivez la mise en mémoire tampon des réponses et allongez les délais d’expiration sur le proxy.
