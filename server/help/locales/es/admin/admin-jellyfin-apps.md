---
title: Usar las apps de Jellyfin con {{product}}
summary: Deja que la gente vea y escuche en las apps oficiales de Jellyfin, con su cuenta de {{product}}, hasta que las apps de {{product}} estén en sus tiendas.
section: admin
audience: admin
keywords: apps de jellyfin, aplicaciones de jellyfin, conexión rápida, sitio web de jellyfin, jellyfin, jellyfin apps, android tv, swiftfin, findroid, streamyfin, infuse, quick connect, jellyfin web, /jellyfin, 7359
related: admin-users, admin-network, admin-live-tv, apps-and-devices
order: 21
---

{{product}} puede responder a las apps oficiales de Jellyfin, para que la gente vea y escuche en una TV o un teléfono con su cuenta de {{product}} hasta que las apps de {{product}} estén en sus tiendas.

## Activarlo {#turn-on}

Abre **Administración → Apps de Jellyfin** y activa **Permitir apps de Jellyfin**.

- Está desactivado de forma predeterminada.
- Activarlo o desactivarlo queda registrado en **Administración → Actividad**.
- Mientras está desactivado, la dirección no responde nada y las apps no pueden conectarse. Al volver a activarlo, las apps que tenían la sesión iniciada siguen donde estaban.

## La dirección {#address}

Da a la gente la dirección que aparece en **Dirección del servidor** en la página. Termina en `/jellyfin`, por ejemplo `https://media.example.com/jellyfin` o `http://192.168.1.20:8484/jellyfin`.

- Las apps de la misma red doméstica también pueden encontrar el servidor por sí solas (puerto UDP 7359, solo mientras el interruptor está activado).
- Fuera de casa, las apps siguen las mismas reglas de acceso remoto que {{product}}: consulta [Red y HTTPS](help:admin-network).

## Qué apps {#apps}

Pensado para:

- Jellyfin para Android TV (también en Fire TV)
- Jellyfin para Android
- Jellyfin Mobile para iPhone y iPad
- Swiftfin

Deberían funcionar también: Findroid, Streamyfin, Infuse y el sitio web de Jellyfin en un navegador, en `/jellyfin/web`.

Las apps de Emby no son compatibles.

## El sitio web de Jellyfin y las apps de teléfono {#website}

Las apps oficiales de Android y iPhone cargan el sitio web de Jellyfin desde el servidor. {{product}} lo descarga una vez del sitio de Jellyfin al activar el interruptor (unos 285 MB de descarga, unos 58 MB guardados) y lo comprueba antes de usarlo. En **El sitio web de Jellyfin**, la página muestra el progreso, Listo, o el error con **Reintentar**.

Un servidor sin internet:

1. Descarga `jellyfin_12.4.tar.gz` en otro ordenador.
2. En la página, elige **Subir el archivo**, o pon el archivo, con exactamente ese nombre, en la carpeta de datos de {{product}} (la página muestra la ruta completa) y elige **Usar este archivo**.

{{product}} solo lee ese archivo y lo comprueba de la misma manera. El sitio web de Jellyfin nunca se incluye con {{product}}, por la licencia de Jellyfin.

## Iniciar sesión {#sign-in}

- La gente inicia sesión con su nombre de usuario y contraseña de {{product}}.
- **Quick Connect**: la app muestra un código; apruébalo en `/link` en una app o un navegador de {{product}} que ya tenga la sesión iniciada, y elige allí el perfil.
- Los perfiles, las cuentas con inicio de sesión en dos pasos y las cuentas de inicio de sesión único solo pueden usar Quick Connect.
- Quick Connect necesita **Códigos de vinculación** activado en **Administración → Estudio de marca**.
- Las apps de Jellyfin con sesión iniciada aparecen en los dispositivos de la persona y en **Apps de Jellyfin con sesión iniciada** en la página. Cerrar la sesión de un dispositivo ahí cierra la sesión de la app.

## Qué obtiene la gente {#what-works}

- Películas, series, colecciones, Seguir viendo y A continuación, búsqueda, géneros y personas.
- Estado de visto, puntos de reanudación y favoritos, compartidos con las apps de {{product}}.
- Reproducción directa o la transcodificación propia de {{product}}, con elección de audio y subtítulos.
- Botones para saltar la intro y los créditos donde {{product}} tiene marcadores.
- Vistas previas en la barra de búsqueda cuando trickplay está activado en **Administración → Ajustes del servidor → Trickplay** y se han generado.
- Música: álbumes, artistas, listas de reproducción, Instant Mix desde la radio de {{product}} y letras.
- TV en directo para quienes tienen permiso: los canales en el orden de cada persona, la guía, las grabaciones y la programación. Solo pueden grabar quienes tienen permiso para grabar.

El acceso a bibliotecas, los límites parentales, las etiquetas bloqueadas, el horario de visualización, los límites de reproducciones y el permiso de transcodificación de cada usuario se aplican exactamente igual que en {{product}}.

## No compatible {#not-supported}

- Administrar el servidor desde una app de Jellyfin o el panel de Jellyfin: muestra páginas de solo lectura y "Gestiona esto en {{product}}".
- SyncPlay.
- Controlar otro dispositivo ("Reproducir en").
- Descargas y sincronización sin conexión en las apps de Jellyfin.
- La opción de "reproductor externo" de Jellyfin para Android.
- El editor de metadatos de Jellyfin, la búsqueda de subtítulos, los plugins y la edición de letras.
- Cambiar contraseñas o imágenes.
