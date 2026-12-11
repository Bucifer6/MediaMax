---
title: Tableau de bord de sécurité, CrowdSec et fail2ban
summary: Surveiller les tentatives de connexion et le trafic du proxy, vérifier le certificat, et bannir ou débannir des adresses.
section: admin
audience: admin
keywords: sécurité, tableau de bord, tentatives de connexion, force brute, brute force, bannir, débannir, ban, unban, crowdsec, fail2ban, verrouillage, lockout, certificat, journal du proxy, scanners, clés api
related: admin-network, login-problems, admin-users
order: 5
---

**Administration → Sécurité** rassemble tout au même endroit :

| Carte | Affiche |
|---|---|
| **Tentatives de connexion** | Connexions échouées par heure (mot de passe, PIN, code 2FA, clé API, application musicale), principales adresses avec un bouton **Bannir**, comptes ciblés et verrouillages. |
| **Proxy inverse** | Trafic Caddy ou Nginx des dernières 24 heures : adresses les plus actives et erreurs les plus fréquentes. Les scanners qui sondent `/wp-login.php` apparaissent ici. |
| **Certificat HTTPS** | Jours restants avant expiration, l’émetteur et s’il est approuvé. |
| **CrowdSec** | Décisions actives (avec **Débannir**) et alertes récentes. |
| **fail2ban** | Échecs et adresses bannies de chaque jail, avec **Débannir**. |

Vous pouvez bannir une adresse via CrowdSec (de 1 heure à 1 an) ou via une jail fail2ban. {{product}} refuse de bannir l’adresse que vous utilisez. Les bannissements et débannissements sont consignés dans **Activité et journaux**.

## Connecter CrowdSec et fail2ban {#connecting-crowdsec-and-fail2ban}

L’installateur en une commande (`deploy/install.sh`) connecte tout pour vous. Installation manuelle ? Saisissez les informations dans **Administration → Sécurité → Connexions**. Pour CrowdSec, enregistrez d’abord une machine :

```
docker exec crowdsec cscli machines add mediamax-dashboard --password '<choose one>' -f /dev/null
```

## Protection intégrée {#built-in-protection}

- Après 5 connexions échouées, un compte est verrouillé pendant 15 minutes pour l’adresse d’où viennent les tentatives (les adresses IPv6 comptent par leur /64) : personne ne peut donc vous bloquer depuis ailleurs. Les codes de validation en deux étapes erronés le verrouillent partout après 50 essais. Il se déverrouille tout seul (ou redémarrez le serveur).
- Les connexions échouées sont écrites dans `logs/security.log`, que fail2ban et CrowdSec lisent.
- Les clés API des intégrations sont en écriture seule dans les pages d’administration.

## Vous vous êtes bloqué dehors ? {#locked-yourself-out}

Depuis la console du serveur :

| Outil | Commande |
|---|---|
| CrowdSec | `cscli decisions delete --ip 203.0.113.9` |
| fail2ban | `fail2ban-client set mediamax unbanip 203.0.113.9` |

Avec le kit de déploiement, exécutez-les avec `docker compose exec crowdsec …` ou `docker compose exec fail2ban …` depuis le dossier d’installation (`/opt/vibe`, ou `/opt/vibe` pour les installations plus anciennes).
