---
title: Rețea și HTTPS
summary: Alege cum ajung oamenii la server — direct, prin propriul tău proxy invers sau cu HTTPS încorporat — și configurează accesul la distanță.
section: admin
audience: admin
keywords: rețea, network, https, ssl, certificat, lets encrypt, proxy invers, reverse proxy, nginx, traefik, caddy, cloudflare tunnel, tailscale, proxyuri de încredere, trusted proxies, x-forwarded-for, redirecționare port, port forward, upnp, acces la distanță, remote access, url public
related: remote-connection, admin-security, admin-adaptive-streaming
order: 4
---

**Administrare → Rețea și HTTPS** decide cum ajung oamenii la server. Modificările se aplică imediat, fără repornire.

## Modul de conectare {#connection-mode}

| Mod | Folosește-l când |
|---|---|
| **Direct** (implicit) | Oamenii se conectează direct la portul 8484: acasă, printr-un VPN sau Tailscale ori printr-o redirecționare de port. |
| **În spatele proxyului meu invers** | Rulezi deja Nginx, Traefik, Caddy, Nginx Proxy Manager, SWAG sau Cloudflare Tunnel. Pagina afișează configurația gata de copiat pentru fiecare. |
| **HTTPS încorporat** | Nu ai proxy, dar vrei un certificat. {{product}} rulează singur Caddy și obține un certificat Let's Encrypt gratuit. |

### Verificarea conexiunii {#connection-check}

Această casetă arată cum a sosit propria ta cerere. Dacă spune că cererea a trecut printr-un proxy care nu e de încredere, adaugă adresa acelui proxy la **Proxyuri de încredere**; altfel fiecare vizitator pare a fi proxyul, iar parolele greșite ale unei singure persoane pot bloca accesul tuturor.

### Exemple de configurare a proxyului {#proxy-configuration-examples}

Setează **Adresa Vibe văzută de proxy** la adresa la care proxyul tău poate ajunge efectiv. Fișierul Docker Compose standard
folosește `vibe:8484`; kitul de implementare păstrează `mediamax:8484`. Un proxy care rulează direct pe aceeași mașină poate folosi
`127.0.0.1:8484`. Acest câmp schimbă exemplele gata de copiat; nu redenumește containere și nu schimbă setările serverului.

### Ce îți trebuie pentru HTTPS încorporat {#built-in-https-needs}

- un domeniu al cărui DNS indică spre server;
- porturile 80 și 443 accesibile din internet (redirecționate în router) și nefolosite de altceva;
- în Docker, porturile 80 și 443 publicate, pe lângă 8484.

Folosește **Mod de test** (mediul de staging Let's Encrypt) cât timp pui la punct DNS-ul și porturile, ca să eviți limitele de solicitări.

## Acces la distanță {#remote-access}

**Administrare → Acces la distanță** afișează adresa externă a serverului și poate **Redirecționa automat un port (UPnP)** pe routerele care permit asta. O redirecționare de port fără HTTPS trimite parolele necriptate: preferă HTTPS încorporat, propriul tău proxy, un Cloudflare Tunnel sau Tailscale.

## URL public {#public-url}

Setează **Administrare → Setări server → General → URL public** (de exemplu `https://media.example.com`). Este folosit în linkuri, invitații, ecranul cu codul de conectare de pe TV și webhookuri.

## Alte site-uri web {#other-websites}

Paginile web de la alte adrese nu pot folosi API-ul dintr-un browser; adresa proprie a serverului și URL-ul său public pot întotdeauna. Adaugă o aplicație web proprie de pe altă adresă în **Administrare → Rețea și HTTPS → Alte site-uri web** (de exemplu `https://app.example.com`). Orice alt site poate în continuare să citească numele serverului (aplicațiile TV verifică o adresă cu el), să redea linkurile media care au un token (Chromecast) și să folosească API-ul Subsonic (playere de muzică web).

## Nu te poți conecta din afara casei? {#can-t-connect-from-outside}

Vezi [Nu mă pot conecta din afara casei](help:remote-connection). În spatele CGNAT (des întâlnit la internetul mobil) conexiunile de intrare nu pot funcționa deloc; folosește Cloudflare Tunnel sau Tailscale.
