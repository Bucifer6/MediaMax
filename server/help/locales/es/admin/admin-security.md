---
title: Panel de seguridad, CrowdSec y fail2ban
summary: Vigila los intentos de inicio de sesión y el tráfico del proxy, comprueba el certificado y bloquea o desbloquea direcciones.
section: admin
audience: admin
keywords: seguridad, panel, intentos de inicio de sesión, fuerza bruta, brute force, bloquear, desbloquear, ban, unban, crowdsec, fail2ban, bloqueo de cuenta, lockout, certificado, registro del proxy, proxy log, escáneres, claves de api, api keys
related: admin-network, login-problems, admin-users
order: 5
---

**Administración → Seguridad** lo reúne todo en un solo lugar:

| Tarjeta | Muestra |
|---|---|
| **Intentos de inicio de sesión** | Inicios de sesión fallidos por hora (contraseña, PIN, código 2FA, clave de API, app de música), las direcciones más frecuentes con un botón **Bloquear**, las cuentas atacadas y los bloqueos de cuenta. |
| **Proxy inverso** | Tráfico de Caddy o Nginx de las últimas 24 horas: las direcciones más activas y los errores más comunes. Aquí aparecen los escáneres que sondean `/wp-login.php`. |
| **Certificado HTTPS** | Días hasta que caduca, el emisor y si es de confianza. |
| **CrowdSec** | Decisiones activas (con **Desbloquear**) y alertas recientes. |
| **fail2ban** | Los fallos y direcciones bloqueadas de cada jail, con **Desbloquear**. |

Puedes bloquear una dirección mediante CrowdSec (de 1 hora a 1 año) o una jail de fail2ban. {{product}} se niega a bloquear la dirección que estás usando. Los bloqueos y desbloqueos se anotan en **Actividad y registros**.

## Conectar CrowdSec y fail2ban {#connecting-crowdsec-and-fail2ban}

El instalador de un solo comando (`deploy/install.sh`) lo conecta todo por ti. ¿Lo has configurado a mano? Introduce los datos en **Administración → Seguridad → Conexiones**. Para CrowdSec, registra antes una máquina:

```
docker exec crowdsec cscli machines add mediamax-dashboard --password '<choose one>' -f /dev/null
```

## Protección integrada {#built-in-protection}

- Tras 5 inicios de sesión fallidos, una cuenta se bloquea durante 15 minutos para la dirección de la que vinieron los intentos (las direcciones IPv6 cuentan por su /64), así que nadie puede bloquearte desde otro sitio. Los códigos de verificación en dos pasos incorrectos la bloquean en todas partes tras 50 intentos. Se desbloquea sola (o reinicia el servidor).
- Los inicios de sesión fallidos se anotan en `logs/security.log`, que leen fail2ban y CrowdSec.
- En las páginas de administración, las claves de API de las integraciones son de solo escritura.

## ¿Te has quedado fuera? {#locked-yourself-out}

Desde la consola del servidor:

| Herramienta | Comando |
|---|---|
| CrowdSec | `cscli decisions delete --ip 203.0.113.9` |
| fail2ban | `fail2ban-client set mediamax unbanip 203.0.113.9` |

En el kit de despliegue, ejecútalos con `docker compose exec crowdsec …` o `docker compose exec fail2ban …` desde la carpeta de instalación (`/opt/vibe`, o `/opt/vibe` en instalaciones antiguas).
