---
title: Streaming adaptativo y límites de ancho de banda
summary: Niveles de calidad para transcodificaciones, el límite de tasa de bits remota y los límites de transmisiones por usuario.
section: admin
audience: admin
keywords: streaming adaptativo, abr, renditions, niveles de calidad, tasa de bits, bitrate, límite, remoto, subida, ancho de banda, transmisiones, segmento
related: streaming-quality, admin-transcoding, buffering
order: 7
---

Los ajustes están en **Administración → Ajustes del servidor → Transcodificando → Streaming adaptativo**.

| Ajuste | Qué hace |
|---|---|
| **Ofrecer niveles de calidad (renditions) para transcodificaciones** | Los reproductores en *Automática* reciben una escala 1080p / 720p / 480p / 360p (nunca por encima del original) y cambian según la conexión. Solo se codifica el nivel que se está viendo. Activado de forma predeterminada. |
| **Límite de tasa de bits remota (kbps)** | Limita la calidad para quienes ven desde fuera de tu red, por ejemplo para proteger tu velocidad de subida. Vacío significa sin límite. A los espectadores locales nunca se les limita, salvo que su propia medición indique que su conexión es más lenta. |
| **Detener niveles de calidad inactivos tras (s)** | Cuánto tiempo sigue codificándose un nivel que nadie ve (20 s por defecto). |

## Elegir un límite remoto {#choosing-a-remote-limit}

Tu velocidad de subida se reparte entre todos los que ven desde fuera. Divídela por el número de personas que esperas que vean a la vez y deja algo de margen. Por ejemplo, con 40 Mbps de subida y 3 espectadores remotos, un límite de unos 10000 kbps por persona es seguro.

## Límites por usuario {#per-user-limits}

En **Administración → Usuarios**, **Máximo de transmisiones simultáneas** limita cuántas transmisiones puede tener a la vez una cuenta (con todos sus perfiles). Desactivar **Permitir transcodificación** obliga a la reproducción directa para ese usuario, lo que no consume CPU del servidor, pero falla en dispositivos que no pueden reproducir el archivo.

## Otros ajustes {#other-knobs}

- **Tasa de bits predeterminada (kbps)**: la calidad que se usa cuando un reproductor no indica cuál quiere.
- **Duración del segmento HLS (s)**: los segmentos más cortos empiezan y cambian más rápido; los más largos aguantan mejor una latencia alta. El valor predeterminado (4 s) va bien en la mayoría de los casos.

Lo que ven los usuarios se explica en [Calidad de streaming, Auto y consumo de datos](help:streaming-quality).
