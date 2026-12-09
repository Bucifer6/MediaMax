---
title: Trae tus listas de Spotify, Tidal, YouTube y más
summary: Importa tus listas de reproducción desde Spotify, Tidal, YouTube / YouTube Music, Deezer, Plex o un archivo de exportación, mira qué se encontró en tu biblioteca y complétalas más adelante.
section: watching
audience: everyone
keywords: lista de reproducción, playlist, importar, transferir, mover, spotify, tidal, youtube, youtube music, deezer, plex, canciones que me gustan, csv, m3u, xspf, exportify, tunemymusic, soundiiz, takeout, canciones que faltan, revisar
related: music, my-list, admin-import
order: 17
---

**Listas de reproducción → Importar listas** trae tus listas de reproducción de otro servicio de música a {{product}}. Cada canción se busca entre las canciones de las bibliotecas a las que tienes acceso, y las coincidencias forman una lista normal de {{product}} en el orden original. Las canciones que el servidor no tiene se omiten y se te muestran en una lista. No se cambia nada en el otro servicio.

La página no está disponible en perfiles infantiles, ni para nadie si tu administrador la ha desactivado.

## Formas de empezar {#ways-in}

Elige dónde están tus listas:

- **Spotify**, **Tidal**, **YouTube / YouTube Music** y **Plex**: inicia sesión y marca las listas que quieras. Spotify y Tidal abren su propia página de inicio de sesión. YouTube muestra un código que debes introducir en google.com/device. Plex muestra un código para su página de inicio de sesión. Si un servicio aparece atenuado, pide a tu administrador que lo configure.
- **Enlace de Deezer o YouTube**: pega el enlace de una lista **pública** (una lista de YouTube también puede ser no listada). Una lista privada de Deezer debe hacerse pública antes.
- **Archivo de exportación**: sube un archivo cuando no puedas iniciar sesión. Se entienden: datos de cuenta de Spotify (los `.json` de listas y `YourLibrary.json` para tus Canciones que te gustan), CSV de Exportify, TuneMyMusic o Soundiiz, un CSV de lista de YouTube de Google Takeout, cualquier CSV con columnas de artista y título, y listas M3U, M3U8, XSPF o JSPF.

Límites: 25 MB y 500 listas por archivo (la página avisa si un archivo tenía más), 50 listas por importación y 10 000 canciones por lista (el resultado avisa si una lista era más larga). Las canciones de un archivo de Google Takeout se buscan en YouTube durante la importación, así que uno largo puede tardar unos minutos. Sin una clave de API de Google se buscan como máximo 2500 vídeos por lista (unos 10 minutos; el resultado avisa si una lista se recortó): una clave de API de Google configurada por el administrador del servidor quita este límite y hace las búsquedas mucho más rápidas.

**Canciones que te gustan** aparece al principio de la lista cuando inicias sesión con Spotify, Tidal o YouTube, y se importa como cualquier otra lista. Se convierte en una lista llamada *Canciones que te gustan (Spotify)* (o Tidal, YouTube), para no confundirla con tus propias Canciones que te gustan. Plex no tiene esa lista.

## Spotify: solo listas propias o colaborativas {#spotify-limits}

Desde 2026 Spotify solo deja que {{product}} lea las listas que **creaste o en las que colaboras**. Las listas de otras personas que sigues, y las propias de Spotify, aparecen como *No se puede leer*. Para traer una, copia sus canciones a una lista tuya en Spotify, o expórtala con TuneMyMusic o Exportify y sube el archivo. Si Spotify no comparte tus Canciones que te gustan, descarga tus datos de cuenta desde Spotify (Cuenta → Configuración de privacidad) y sube `YourLibrary.json`.

## Qué significan los resultados {#results}

Por cada lista ves cuántas canciones se encontraron y después:

- **Abrir lista**: la lista nueva.
- **No están en tu biblioteca**: las canciones omitidas, con artista y álbum. Solo se buscan en las bibliotecas a las que tienes acceso.
- **Revisa estas**: canciones añadidas, pero sin una coincidencia segura, así que échales un vistazo. La nota de cada una explica el motivo:
  - *Otra versión (en directo, remix, …) de esta canción*: la biblioteca solo tiene otra versión.
  - *Solo coinciden algunos de los artistas*.
  - *El título solo coincide casi*.
  - *De otro álbum, sin duración para confirmarlo*.
  - *La duración difiere en más de 10 segundos*.
  - *Ha coincidido más de una copia de esta canción*: se eligió una.
- **Descargar lista (CSV)**: las listas completas, por ejemplo para saber qué añadir a tu biblioteca. Las listas largas se recortan en pantalla.

Los resultados te esperan hasta que los descartes, así que puedes salir de la página mientras se importa.

## Importar de nuevo {#re-import}

Puedes repetir la misma importación cuando quieras, por ejemplo cuando la biblioteca tenga música nueva:

- Solo se añaden las canciones nuevas en el origen, al final de la lista. También se añaden las que faltaban la vez anterior y ahora están en la biblioteca.
- Las canciones que quitaste de la lista de {{product}} no vuelven.
- El orden y el nombre de la lista se quedan como los dejaste. Las canciones quitadas en el origen no se quitan aquí.
- Si borraste la lista, se crea una nueva.
- Cada tipo de origen va por separado: un inicio de sesión de Spotify y un archivo de Spotify de la misma lista crean dos listas.

## Tu privacidad {#privacy}

Los inicios de sesión se guardan solo en la memoria del servidor mientras importas (30 minutos como máximo) y nunca se almacenan. {{product}} lee únicamente tus listas (y tus canciones favoritas), nada más de tu cuenta.

## Problemas al iniciar sesión {#trouble}

Empieza el inicio de sesión y termínalo en el mismo navegador, en la dirección habitual del servidor. Si te dice que terminó o caducó, empieza de nuevo.
