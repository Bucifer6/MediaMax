---
title: Solicitudes, apps *arr, Descargas y notificaciones
summary: Conecta Radarr, Sonarr, Lidarr y Readarr, establece cuotas y aprobación de solicitudes, sigue las descargas y envía notificaciones.
section: admin
audience: admin
keywords: solicitudes, peticiones, requests, radarr, sonarr, lidarr, readarr, bazarr, arr, automatización, cuota, aprobación automática, auto-approve, descargas, cola, calendario, buscados, wanted, notificaciones, discord, slack, telegram, ntfy, gotify, pushover, correo, email, smtp, webhook, overseerr, jellyseerr, lista negra, blacklist
related: requesting, admin-users, problem-with-a-title
order: 11
---

## 1. Conecta tus apps *arr {#1-connect-your-arr-apps}

**Administración → Ajustes del servidor → Automatización de contenido (*arr)**: añade Radarr (películas), Sonarr (series), Lidarr (música), Readarr (libros) o Bazarr (subtítulos) con su URL y su clave de API y, después, elige el perfil de calidad y la carpeta raíz. Marca un segundo Radarr o Sonarr como **4K** para las solicitudes en 4K. Las asignaciones de rutas traducen las rutas de la app *arr a las rutas que ve {{product}}.

{{product}} da a cada app *arr un webhook para que las descargas terminadas se importen y escaneen al momento.

## 2. Activa las solicitudes {#2-turn-on-requests}

**Administración → Ajustes del servidor → Solicitudes**:

- **Habilitar solicitudes** (la función Descubrir también debe estar activada en **Estudio de marca → Funciones**).
- **Cuota predeterminada**: cuántas solicitudes por tipo en cuántos días, para los usuarios sin cuota propia.
- **Los gestores de solicitudes no tienen cuota**, **Sin cuota para tipos aprobados automáticamente**.
- **Aprobar automáticamente títulos bien valorados**: aprueba solicitudes de películas y series con al menos esta valoración en TMDB.
- **Ocultar en Descubrir los títulos que ya están en la biblioteca de forma predeterminada**.

Las películas y series necesitan una clave de API de TMDB. Quién puede solicitar qué, y de quién se aprueban automáticamente las solicitudes, se configura para cada usuario en **Administración → Usuarios** (consulta [Usuarios y permisos](help:admin-users)).

## 3. Gestiona las solicitudes {#3-handle-requests}

La página **Solicitudes** muestra las solicitudes de todos. Puedes **Aprobar** o **Rechazar** (indicando un motivo), cambiar temporadas o los **Ajustes de descarga personalizados**, usar acciones masivas y gestionar la lista negra. Los usuarios con **Gestionar solicitudes** pueden hacerlo sin ser administradores. La página **Incidencias** recoge los problemas que ha notificado la gente.

## Panel de descargas {#downloads-dashboard}

**Administración → Descargas** muestra el estado de cada app *arr y pestañas para la **Cola** (se actualiza cada 10 segundos), el **Calendario** y **Buscados**.

## Notificaciones {#notifications}

**Administración → Ajustes del servidor → Notificaciones**: añade Discord, Slack, Telegram, ntfy, Gotify, Pushover, correo (SMTP) o un webhook JSON, y elige los eventos: nueva solicitud, aprobada, rechazada, disponible, fallida, comentarios, nueva incidencia, resuelta, etc. Los usuarios también reciben notificaciones en la campana de la parte superior de la pantalla.
