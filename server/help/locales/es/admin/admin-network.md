---
title: Red y HTTPS
summary: Elige cómo llega la gente al servidor (directamente, detrás de tu propio proxy inverso o con HTTPS integrado) y configura el acceso remoto.
section: admin
audience: admin
keywords: red, network, https, ssl, certificado, lets encrypt, proxy inverso, reverse proxy, nginx, traefik, caddy, cloudflare tunnel, tailscale, proxies de confianza, trusted proxies, x-forwarded-for, redirección de puertos, abrir puerto, port forward, upnp, acceso remoto, url pública, public url
related: remote-connection, admin-security, admin-adaptive-streaming
order: 4
---

**Administración → Red y HTTPS** decide cómo llega la gente al servidor. Los cambios se aplican al momento, sin reiniciar.

## Modo de conexión {#connection-mode}

| Modo | Úsalo cuando |
|---|---|
| **Directa** (predeterminado) | La gente se conecta directamente al puerto 8484: en casa, por VPN o Tailscale, o mediante una redirección de puertos. |
| **Detrás de mi proxy inverso** | Ya usas Nginx, Traefik, Caddy, Nginx Proxy Manager, SWAG o Cloudflare Tunnel. La página muestra una configuración lista para copiar para cada uno. |
| **HTTPS integrado** | No tienes proxy, pero quieres un certificado. {{product}} ejecuta Caddy por su cuenta y obtiene un certificado gratuito de Let's Encrypt. |

### Comprobación de conexión {#connection-check}

Este cuadro muestra cómo ha llegado tu propia petición. Si dice que tu petición ha pasado por un proxy que no es de confianza, añade la dirección de ese proxy en **Proxies de confianza**; si no, todos los visitantes parecen ser el proxy, y las contraseñas incorrectas de una sola persona pueden bloquear a todo el mundo.

### Ejemplos de configuración del proxy {#proxy-configuration-examples}

Pon en **Dirección de Vibe vista por tu proxy** la dirección a la que tu proxy puede llegar realmente. El archivo estándar de Docker Compose
usa `vibe:8484`; el kit de despliegue mantiene `mediamax:8484`. Un proxy que se ejecute directamente en la misma máquina puede usar
`127.0.0.1:8484`. Este campo cambia los ejemplos listos para copiar; no renombra contenedores ni cambia los ajustes del servidor.

### Qué necesita el HTTPS integrado {#built-in-https-needs}

- un dominio cuyo DNS apunte al servidor;
- los puertos 80 y 443 accesibles desde internet (redirigidos en tu router) y sin que los use nada más;
- en Docker, los puertos 80 y 443 publicados, además del 8484.

Usa el **Modo de prueba** (entorno staging de Let's Encrypt) mientras dejas bien el DNS y los puertos, para no topar con los límites de frecuencia.

## Acceso remoto {#remote-access}

**Administración → Acceso remoto** muestra la dirección externa del servidor y puede **Redirigir un puerto automáticamente (UPnP)** en los routers que lo permiten. Una redirección de puertos sin HTTPS envía las contraseñas sin cifrar: es mejor usar el HTTPS integrado, tu propio proxy, un Cloudflare Tunnel o Tailscale.

## URL pública {#public-url}

Configura **Administración → Ajustes del servidor → General → URL pública** (por ejemplo, `https://media.example.com`). Se usa en los enlaces, las invitaciones, la pantalla del código de inicio de sesión de la TV y los webhooks.

## Otros sitios web {#other-websites}

Las páginas web de otras direcciones no pueden usar la API desde un navegador; la propia dirección del servidor y su URL pública siempre pueden. Añade una aplicación web propia de otra dirección en **Administración → Red y HTTPS → Otros sitios web** (por ejemplo `https://app.example.com`). Cualquier otro sitio puede seguir leyendo el nombre del servidor (las apps de TV comprueban una dirección con él), reproducir enlaces multimedia que lleven un token (Chromecast) y usar la API de Subsonic (reproductores de música web).

## ¿No puedes conectarte desde fuera? {#can-t-connect-from-outside}

Consulta [No puedo conectarme desde fuera de casa](help:remote-connection). Detrás de CGNAT (habitual en la banda ancha móvil), las conexiones entrantes no pueden funcionar en absoluto; usa Cloudflare Tunnel o Tailscale.
