---
title: Rete e HTTPS
summary: Scegli come le persone raggiungono il server — direttamente, dietro il tuo reverse proxy o con HTTPS integrato — e configura l'accesso remoto.
section: admin
audience: admin
keywords: rete, network, https, ssl, certificato, lets encrypt, reverse proxy, nginx, traefik, caddy, cloudflare tunnel, tailscale, proxy attendibili, trusted proxies, x-forwarded-for, inoltro porte, port forward, upnp, accesso remoto, remote access, url pubblico, public url
related: remote-connection, admin-security, admin-adaptive-streaming
order: 4
---

**Amministrazione → Rete e HTTPS** decide come le persone raggiungono il server. Le modifiche si applicano subito, senza riavvio.

## Modalità di connessione {#connection-mode}

| Modalità | Usala quando |
|---|---|
| **Diretta** (predefinita) | Le persone si collegano direttamente alla porta 8484: a casa, tramite VPN o Tailscale, oppure tramite un inoltro della porta. |
| **Dietro il mio reverse proxy** | Usi già Nginx, Traefik, Caddy, Nginx Proxy Manager, SWAG o Cloudflare Tunnel. La pagina mostra una configurazione pronta da copiare per ciascuno. |
| **HTTPS integrato** | Nessun proxy, ma vuoi un certificato. {{product}} esegue Caddy da solo e ottiene un certificato Let's Encrypt gratuito. |

### Verifica connessione {#connection-check}

Questo riquadro mostra come è arrivata la tua richiesta. Se dice che la tua richiesta è passata da un proxy non attendibile, aggiungi l'indirizzo di quel proxy in **Proxy attendibili**; altrimenti ogni visitatore sembra il proxy, e le password sbagliate di una sola persona possono bloccare tutti.

### Esempi di configurazione del proxy {#proxy-configuration-examples}

Imposta **Indirizzo di Vibe visto dal tuo proxy** sull'indirizzo che il tuo proxy riesce davvero a raggiungere. Il file Docker Compose
standard usa `vibe:8484`; il kit di deploy mantiene `mediamax:8484`. Un proxy in esecuzione direttamente sulla stessa macchina può usare
`127.0.0.1:8484`. Questo campo modifica gli esempi pronti da copiare; non rinomina i container né cambia le impostazioni del server.

### Requisiti dell'HTTPS integrato {#built-in-https-needs}

- un dominio il cui DNS punta al server;
- le porte 80 e 443 raggiungibili da internet (inoltrate sul router) e non usate da nient'altro;
- in Docker, le porte 80 e 443 pubblicate oltre alla 8484.

Usa la **modalità di test** (staging di Let's Encrypt) mentre sistemi DNS e porte, per evitare i limiti di frequenza.

## Accesso remoto {#remote-access}

**Amministrazione → Accesso remoto** mostra l'indirizzo esterno del server e, con **Inoltra una porta automaticamente (UPnP)**, può inoltrare una porta sui router che lo consentono. Un inoltro della porta senza HTTPS invia le password in chiaro: preferisci l'HTTPS integrato, il tuo proxy, un Cloudflare Tunnel o Tailscale.

## URL pubblico {#public-url}

Imposta **Amministrazione → Impostazioni del server → Generale → URL pubblico** (per esempio `https://media.example.com`). Viene usato nei link, negli inviti, nella schermata del codice di accesso della TV e nei webhook.

## Altri siti web {#other-websites}

Le pagine web di altri indirizzi non possono usare l’API da un browser; l’indirizzo del server e il suo URL pubblico possono sempre. Aggiungi una tua app web su un altro indirizzo in **Amministrazione → Rete e HTTPS → Altri siti web** (per esempio `https://app.example.com`). Qualsiasi altro sito può ancora leggere il nome del server (le app TV verificano un indirizzo con esso), riprodurre i link multimediali che contengono un token (Chromecast) e usare l’API Subsonic (lettori musicali web).

## Non riesci a connetterti da fuori? {#can-t-connect-from-outside}

Vedi [Non riesco a connettermi da fuori casa](help:remote-connection). Dietro CGNAT (comune con la banda larga mobile) le connessioni in entrata non possono funzionare in alcun modo; usa Cloudflare Tunnel o Tailscale.
