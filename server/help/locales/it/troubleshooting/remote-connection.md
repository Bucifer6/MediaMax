---
title: Non riesci a connetterti da fuori casa
summary: Perché il server funziona a casa ma non con i dati mobili o da un amico, e come risolvere.
section: troubleshooting
audience: everyone
keywords: remoto, accesso remoto, fuori casa, lontano, dati mobili, rete mobile, 4g, 5g, impossibile connettersi, impossibile raggiungere il server, offline, server offline, nuovo tentativo, port forwarding, inoltro porte, https, certificato, solo casa, vpn, tailscale
related: login-problems, admin-network, buffering
order: 5
---

## Per tutti {#for-everyone}

- **Usa l'indirizzo giusto.** A casa potresti usare un indirizzo come `192.168.1.10:8484`, che funziona solo all'interno della tua rete di casa. Fuori casa ti serve l'indirizzo pubblico del server (spesso `https://…`). Chiedilo al tuo amministratore.
- **"Impossibile raggiungere il server"**: controlla la tua connessione a internet, poi prova l'indirizzo in un browser.
- **Pagina "Server offline — retrying…"**: il browser non è riuscito a raggiungere il server mentre caricava la pagina. Lasciala aperta: ricontrolla ogni pochi secondi e apre {{product}} da sola non appena il server risponde. Nulla di ciò che stavi guardando viene salvato sul dispositivo.
- **Il tuo account potrebbe essere limitato a casa.** Se lo streaming fuori dalla rete di casa non è consentito per il tuo account, la riproduzione non funziona quando sei fuori. Chiedi al tuo amministratore.
- **Avvisi sul certificato**: non proseguire oltre un avviso di sicurezza del browser; avvisa il tuo amministratore.

## Per gli amministratori {#for-admins}

1. **Imposta un URL pubblico** in **Amministrazione → Impostazioni del server → Generale** e comunica quell'indirizzo alle persone.
2. **Rendi raggiungibile il server** in uno di questi modi (vedi [Rete e HTTPS](help:admin-network)):
   - HTTPS integrato con un dominio e le porte 80 e 443 inoltrate;
   - il tuo reverse proxy (Nginx, Traefik, Caddy, Nginx Proxy Manager);
   - Cloudflare Tunnel o Tailscale, che funzionano anche dietro CGNAT (comune nelle connessioni mobili, dove l'inoltro delle porte non può funzionare);
   - un inoltro della porta 8484 (HTTP semplice: le password non sono cifrate).
3. **Verifica la connessione** in **Amministrazione → Rete e HTTPS → Verifica connessione**, aprendo la pagina tramite l'indirizzo pubblico.
4. **Gli stream si interrompono dopo un minuto dietro il tuo proxy**: disattiva il buffering delle risposte e aumenta i timeout sul proxy.
