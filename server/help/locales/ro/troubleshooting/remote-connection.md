---
title: Nu te poți conecta din afara casei
summary: De ce serverul funcționează acasă, dar nu pe datele mobile sau la un prieten, și cum rezolvi asta.
section: troubleshooting
audience: everyone
keywords: la distanță, remote, în afara casei, outside, plecat, date mobile, mobile data, 4g, 5g, nu se poate conecta, cannot connect, serverul nu poate fi contactat, can't reach the server, offline, server offline, retrying, redirecționare port, port forward, https, certificat, certificate, doar acasă, home only, vpn, tailscale
related: login-problems, admin-network, buffering
order: 5
---

## Pentru toată lumea {#for-everyone}

- **Folosește adresa potrivită.** Acasă poate folosești o adresă ca `192.168.1.10:8484`, care funcționează doar în rețeaua ta de acasă. Departe de casă ai nevoie de adresa publică a serverului (adesea `https://…`). Întreabă-l pe administrator.
- **„Serverul nu poate fi contactat”**: verifică-ți conexiunea la internet, apoi încearcă adresa într-un browser.
- **Pagina „Server offline — retrying…”**: browserul nu a putut ajunge la server când s-a încărcat pagina. Las-o deschisă: verifică din nou la câteva secunde și deschide singură {{product}} imediat ce serverul răspunde. Nimic din ce urmăreai nu este stocat pe dispozitiv.
- **Contul tău poate fi doar pentru acasă.** Dacă streamingul în afara rețelei de acasă nu e permis pentru contul tău, redarea eșuează departe de casă. Întreabă-l pe administrator.
- **Avertismente legate de certificat**: nu trece mai departe de un avertisment de securitate al browserului; spune-i administratorului.

## Pentru administratori {#for-admins}

1. **Setează un URL public** în **Administrare → Setări server → General** și dă-le oamenilor acea adresă.
2. **Fă serverul accesibil** într-unul dintre aceste moduri (vezi [Rețea și HTTPS](help:admin-network)):
   - HTTPS integrat, cu un domeniu și porturile 80 și 443 redirecționate;
   - propriul tău proxy invers (Nginx, Traefik, Caddy, Nginx Proxy Manager);
   - Cloudflare Tunnel sau Tailscale, care funcționează și în spatele CGNAT (frecvent la internetul mobil, unde redirecționarea porturilor nu poate funcționa);
   - o redirecționare de port către 8484 (HTTP simplu: parolele nu sunt criptate).
3. **Verifică conexiunea** în **Administrare → Rețea și HTTPS → Verificarea conexiunii**, deschisă prin adresa publică.
4. **Fluxurile se opresc după un minut în spatele propriului proxy**: dezactivează bufferingul răspunsurilor și mărește timeouturile pe proxy.
