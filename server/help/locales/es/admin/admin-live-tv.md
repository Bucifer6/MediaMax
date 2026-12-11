---
title: Fuentes de TV en directo y sintonizadores
summary: Añade fuentes Xtream Codes, M3U, HDHomeRun, TVHeadend, SAT>IP y Enigma2, y configura las grabaciones.
section: admin
audience: admin
keywords: tv en directo, tv en vivo, live tv, iptv, xtream codes, m3u, lista, playlist, hdhomerun, tvheadend, sat>ip, enigma2, sintonizador, tuner, conexiones, catch-up, diferido, vod, series, restream, dvr, grabaciones, margen, padding, comskip, canales
related: admin-tv-guide, live-tv-problems, recordings
order: 8
---

Añade fuentes en **Administración → Fuentes de TV en directo → Añadir fuente**.

| Fuente | Notas |
|---|---|
| **Xtream Codes** | Introduce la URL del portal, el nombre de usuario y la contraseña y pulsa **Probar** para ver el estado de la cuenta, la caducidad y los recuentos. Importa los canales en directo y crea bibliotecas de *Películas* y *Series* a partir del catálogo del proveedor. |
| **Lista M3U** | Cualquier URL M3U o M3U8. Se leen los atributos `url-tvg`, `tvg-*` y `catchup-source`. |
| **HDHomeRun** | Se detecta automáticamente en la red local, o puedes añadirlo por dirección. |
| **TVHeadend** | Canales, guía y grabaciones desde un servidor TVHeadend. |
| **SAT>IP** | Sintonizadores de satélite y cable compatibles con SAT>IP. |
| **Enigma2** | Receptores con OpenWebif (VU+, Dreambox…). |

## Conviene saber {#good-to-know}

- **Restreaming**: las transmisiones pasan por el servidor, que oculta las credenciales de tu proveedor y comparte una sola conexión con el origen por canal entre todos los espectadores.
- **Límites de conexión**: indica en la fuente el máximo de conexiones del proveedor; {{product}} te avisa antes de que se supere.
- **Catch-up** se activa en los canales que lo admiten.
- Cada fuente tiene **Actualizar ahora** y se actualiza según su propia programación.
- **Administración → Canales** te permite renumerar, renombrar y ocultar canales, y muestra una etiqueta **Falta la guía** donde no hay datos de guía.

## Grabaciones (DVR) {#recordings-dvr}

**Administración → Ajustes del servidor → DVR**:

- **Carpeta de grabaciones** (mantenla en un disco con mucho espacio).
- **Margen inicial predeterminado** y **Margen final predeterminado**, en minutos.
- **Detectar anuncios**: ejecuta comskip en las grabaciones terminadas y añade marcas de *Saltar pausa publicitaria* (comskip debe estar instalado).

Los usuarios también necesitan el permiso **Grabación en DVR** (**Administración → Usuarios**). Solo quienes lo tienen ven la biblioteca **Recordings**; los perfiles infantiles de sus cuentas ven las grabaciones dentro de su límite de clasificación.

Si el servidor se reinicia durante una grabación, sigue grabando en una segunda parte cuando vuelve y une las partes en un solo archivo cuando termina el programa. La grabación indica después durante cuánto tiempo se interrumpió. Si las partes no se pueden unir, no se elimina nada: la parte adicional se conserva junto a la grabación, aparece con ella y se elimina cuando eliminas la grabación.

## Docker y sintonizadores {#docker-and-tuners}

El descubrimiento de HDHomeRun y SAT>IP usa difusión (broadcast) en la red local, que no atraviesa la red bridge predeterminada de Docker. Usa la red del host (host networking) o añade el sintonizador por dirección. Siguiente paso: configura la [guía de TV](help:admin-tv-guide).
