---
title: Pannello di sicurezza, CrowdSec e fail2ban
summary: Tieni d'occhio i tentativi di accesso e il traffico del proxy, controlla il certificato e banna o sbanna indirizzi.
section: admin
audience: admin
keywords: sicurezza, security, pannello, dashboard, tentativi di accesso, brute force, forza bruta, ban, bannare, sbannare, unban, crowdsec, fail2ban, blocco, lockout, certificato, log del proxy, scanner, chiavi api, api keys
related: admin-network, login-problems, admin-users
order: 5
---

**Amministrazione → Sicurezza** riunisce tutto in un unico posto:

| Scheda | Mostra |
|---|---|
| **Tentativi di accesso** | Accessi non riusciti all'ora (password, PIN, codice 2FA, chiave API, app musicale), gli indirizzi più frequenti con un pulsante **Banna**, gli account presi di mira e i blocchi. |
| **Reverse proxy** | Traffico di Caddy o Nginx nelle ultime 24 ore: indirizzi più attivi ed errori più comuni. Gli scanner che sondano `/wp-login.php` compaiono qui. |
| **Certificato HTTPS** | Giorni alla scadenza, l'emittente e se è attendibile. |
| **CrowdSec** | Decisioni attive (con **Rimuovi ban**) e avvisi recenti. |
| **fail2ban** | Errori e indirizzi bannati di ogni jail, con **Rimuovi ban**. |

Puoi bannare un indirizzo tramite CrowdSec (da 1 ora a 1 anno) o una jail di fail2ban. {{product}} si rifiuta di bannare l'indirizzo che stai usando. Ban e rimozioni di ban vengono registrati in **Attività e log**.

## Collegare CrowdSec e fail2ban {#connecting-crowdsec-and-fail2ban}

L'installer a un solo comando (`deploy/install.sh`) collega tutto per te. Hai configurato tutto a mano? Inserisci i dati in **Amministrazione → Sicurezza → Connessioni**. Per CrowdSec, registra prima una macchina:

```
docker exec crowdsec cscli machines add mediamax-dashboard --password '<choose one>' -f /dev/null
```

## Protezione integrata {#built-in-protection}

- Dopo 5 accessi non riusciti un account viene bloccato per 15 minuti per l’indirizzo da cui provengono i tentativi (gli indirizzi IPv6 contano per il loro /64), così nessuno può bloccarti da altrove. I codici di verifica in due passaggi errati lo bloccano ovunque dopo 50 tentativi. Si sblocca da solo (oppure riavvia il server).
- Gli accessi non riusciti vengono scritti in `logs/security.log`, che fail2ban e CrowdSec leggono.
- Le chiavi API delle integrazioni sono di sola scrittura nelle pagine di amministrazione.

## Sei rimasto chiuso fuori? {#locked-yourself-out}

Dalla console del server:

| Strumento | Comando |
|---|---|
| CrowdSec | `cscli decisions delete --ip 203.0.113.9` |
| fail2ban | `fail2ban-client set mediamax unbanip 203.0.113.9` |

Con il kit di deploy, esegui questi comandi con `docker compose exec crowdsec …` o `docker compose exec fail2ban …` dalla cartella di installazione (`/opt/vibe`, oppure `/opt/vibe` per le installazioni meno recenti).
