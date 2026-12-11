---
title: Panoul de securitate, CrowdSec și fail2ban
summary: Urmărește încercările de autentificare și traficul prin proxy, verifică certificatul și blochează sau deblochează adrese.
section: admin
audience: admin
keywords: securitate, security, panou, dashboard, încercări de autentificare, sign-in attempts, forță brută, brute force, blocare, ban, deblocare, unban, crowdsec, fail2ban, cont blocat, lockout, certificat, certificate, jurnal proxy, proxy log, scanere, scanners, chei api, api keys
related: admin-network, login-problems, admin-users
order: 5
---

**Administrare → Securitate** adună totul într-un singur loc:

| Card | Arată |
|---|---|
| **Încercări de autentificare** | Autentificările eșuate pe oră (parolă, PIN, cod 2FA, cheie API, aplicație de muzică), adresele de top cu un buton **Blochează**, conturile vizate și blocările. |
| **Proxy invers** | Traficul Caddy sau Nginx din ultimele 24 de ore: adresele cele mai active și erorile cele mai frecvente. Scanerele care încearcă `/wp-login.php` apar aici. |
| **Certificat HTTPS** | Zilele rămase până la expirare, emitentul și dacă este de încredere. |
| **CrowdSec** | Deciziile active (cu **Deblochează**) și alertele recente. |
| **fail2ban** | Eșecurile și adresele blocate din fiecare jail, cu **Deblochează**. |

Poți bloca o adresă prin CrowdSec (de la 1 oră la 1 an) sau printr-un jail fail2ban. {{product}} refuză să blocheze adresa pe care o folosești tu. Blocările și deblocările sunt scrise în **Activitate și jurnale**.

## Conectarea CrowdSec și fail2ban {#connecting-crowdsec-and-fail2ban}

Programul de instalare cu o singură comandă (`deploy/install.sh`) conectează totul pentru tine. Ai configurat de mână? Introdu detaliile în **Administrare → Securitate → Conexiuni**. Pentru CrowdSec, înregistrează mai întâi o mașină:

```
docker exec crowdsec cscli machines add mediamax-dashboard --password '<choose one>' -f /dev/null
```

## Protecția integrată {#built-in-protection}

- După 5 autentificări eșuate, un cont se blochează pentru 15 minute pentru adresa de la care vin încercările (adresele IPv6 contează după /64-ul lor), așa că nimeni nu te poate bloca din altă parte. Codurile greșite de verificare în doi pași îl blochează peste tot după 50 de încercări. Se deblochează singur (sau repornește serverul).
- Autentificările eșuate sunt scrise în `logs/security.log`, pe care îl citesc fail2ban și CrowdSec.
- Cheile API pentru integrări pot fi doar scrise în paginile de administrare, nu și citite.

## Te-ai blocat singur? {#locked-yourself-out}

Din consola serverului:

| Instrument | Comandă |
|---|---|
| CrowdSec | `cscli decisions delete --ip 203.0.113.9` |
| fail2ban | `fail2ban-client set mediamax unbanip 203.0.113.9` |

În kitul de implementare, rulează-le cu `docker compose exec crowdsec …` sau `docker compose exec fail2ban …` din folderul de instalare (`/opt/vibe` sau `/opt/vibe` pentru instalările mai vechi).
