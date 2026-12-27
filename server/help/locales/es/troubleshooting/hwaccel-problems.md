---
title: La transcodificación por hardware no funciona
summary: Detectar hardware no encuentra ninguna GPU, las pruebas fallan o las transcodificaciones vuelven a usar la CPU.
section: troubleshooting
audience: admin
keywords: aceleración por hardware, hardware acceleration, gpu, no funciona, permiso denegado, permission denied, renderD128, /dev/dri, vaapi, qsv, nvenc, nvidia-smi, fallo, error, software, cpu 100%, detectar hardware
related: admin-transcoding, why-transcoding
order: 9
---

Empieza por **Administración → Ajustes del servidor → Transcodificando → Detectar hardware**. Cada tarjeta muestra lo que funciona o el error exacto de ffmpeg.

## No se encuentra ninguna GPU {#no-gpu-found}

| Instalación | Comprueba |
|---|---|
| Docker, Intel/AMD | El contenedor tiene `devices: - /dev/dri:/dev/dri`, y `ls -l /dev/dri` en el host muestra `renderD128`. |
| Docker, NVIDIA | El NVIDIA Container Toolkit está instalado, el contenedor tiene la GPU (`--gpus all`, capacidades `gpu,video`) y `nvidia-smi` funciona dentro de él. |
| Servicio de Linux | El usuario del servicio está en los grupos `render` y `video`; el controlador VA-API está instalado. |
| Windows | El controlador de la GPU está actualizado. Con varias GPU, configura el **Índice de GPU**. |
| Modelos Synology con AMD Ryzen | No tienen GPU: usa software. |
| Raspberry Pi 5 | No tiene codificador por hardware: usa software y da preferencia a la reproducción directa. |

## "permission denied" en /dev/dri/renderD128 {#permission-denied-on-dev-dri-renderd128}

El usuario del servidor no puede abrir la GPU. En Docker con `PUID`/`PGID`, el contenedor se une solo al grupo correcto; con el `user:` propio de Docker, añade `group_add` con el número del grupo render (`stat -c %g /dev/dri/renderD128`). En Synology, ejecuta `sudo chmod 666 /dev/dri/renderD128` (y añádelo como tarea de arranque, porque DSM lo restablece).

## Las pruebas pasan pero las transcodificaciones usan la CPU {#tests-pass-but-transcodes-use-the-cpu}

- Pulsa **Usar este** en la tarjeta **y** después **Guardar cambios**.
- El panel dice *"Hardware transcoding failed, used software"*: la GPU ha fallado con ese vídeo. Busca el error de ffmpeg en **Administración → Actividad y registros → Registro del servidor**. El HEVC de 10 bits y el mapeo de tonos HDR suelen ser lo que falla; desactiva **Mapeo de tonos en la GPU cuando sea posible** para reservar la GPU para la codificación.
- La página **Transcodificación** dice *"NVIDIA GeForce RTX 4070 ha dejado de funcionar (14:05)."*: la tarjeta ha fallado durante una película y por ahora no recibe más. {{product}} vuelve a probarla por sí solo y la usa de nuevo en cuanto supera la prueba.
- HEVC y AV1 nunca se codifican en la CPU; si la GPU no puede codificarlos, se usa H.264.

## Después de cambiar controladores o hardware {#after-changing-drivers-or-hardware}

Los resultados de las pruebas se conservan hasta que cambia una tarjeta, su controlador o ffmpeg. {{product}} lo comprueba en cada arranque y cada 6 horas, y prueba lo que es distinto. Pulsa **Volver a detectar** si no quieres esperar.
