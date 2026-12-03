---
title: No puedes conectarte desde fuera de casa
summary: Por qué el servidor funciona en casa pero no con datos móviles o en casa de un amigo, y cómo solucionarlo.
section: troubleshooting
audience: everyone
keywords: remoto, fuera de casa, lejos, datos móviles, 4g, 5g, no conecta, no se puede conectar, no se puede acceder al servidor, can't reach the server, sin conexión, servidor desconectado, offline, reintentando, redirección de puertos, abrir puertos, port forward, https, certificado, solo en casa, vpn, tailscale
related: login-problems, admin-network, buffering
order: 5
---

## Para todos {#for-everyone}

- **Usa la dirección correcta.** En casa puede que uses una dirección como `192.168.1.10:8484`, que solo funciona dentro de tu red doméstica. Fuera de casa necesitas la dirección pública del servidor (a menudo `https://…`). Pregunta a tu administrador.
- **"No se puede acceder al servidor"**: comprueba tu propia conexión a internet y luego prueba la dirección en un navegador.
- **Página "Servidor sin conexión — reintentando…"**: el navegador no pudo llegar al servidor al cargar la página. Déjala abierta: vuelve a comprobarlo cada pocos segundos y abre {{product}} por sí sola en cuanto el servidor responde. No se guarda en el dispositivo nada de lo que estabas viendo.
- **Puede que tu cuenta sea solo para casa.** Si tu cuenta no tiene permitido el streaming fuera de la red doméstica, la reproducción falla fuera de casa. Pregunta a tu administrador.
- **Avisos de certificado**: no continúes si el navegador muestra un aviso de seguridad; avisa a tu administrador.

## Para administradores {#for-admins}

1. **Configura una URL pública** en **Administración → Ajustes del servidor → General**, y da esa dirección a la gente.
2. **Haz que el servidor sea accesible** de una de estas formas (consulta [Red y HTTPS](help:admin-network)):
   - HTTPS integrado con un dominio y los puertos 80 y 443 redirigidos;
   - tu propio proxy inverso (Nginx, Traefik, Caddy, Nginx Proxy Manager);
   - Cloudflare Tunnel o Tailscale, que también funcionan detrás de CGNAT (habitual en la banda ancha móvil, donde la redirección de puertos no puede funcionar);
   - una redirección del puerto 8484 (HTTP sin cifrar: las contraseñas no van cifradas).
3. **Comprueba la conexión** en **Administración → Red y HTTPS → Comprobación de conexión**, abriéndola a través de la dirección pública.
4. **Las transmisiones se cortan al cabo de un minuto detrás de tu propio proxy**: desactiva el búfer de respuestas (response buffering) y alarga los tiempos de espera en el proxy.
