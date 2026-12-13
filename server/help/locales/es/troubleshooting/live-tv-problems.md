---
title: La TV en directo no se reproduce
summary: Canales que no arrancan, se congelan, muestran «Canal no disponible», «Todos los sintonizadores están en uso» o «Sin señal», o no tienen guía.
section: troubleshooting
audience: everyone
keywords: tv en directo, tv en vivo, live tv, canal no disponible, no se reproduce, pantalla negra, se congela, se para, iptv, xtream, conexiones, falta la guía, sin información, epg, sintonizador, tuner, reintentar como hls, sintonizadores en uso, todos los sintonizadores, sin señal, servidor ocupado, convirtiendo, decodificar la tv en vivo en este dispositivo, hdhomerun
related: live-tv, admin-live-tv, admin-tv-guide
order: 8
---

## Para todos {#for-everyone}

- **«Canal no disponible»**: puede que el canal no esté emitiendo o que el proveedor tenga problemas. Prueba otro canal; si no funciona ninguno, avisa a tu administrador.
- **«Todos los sintonizadores están en uso»**: todos los sintonizadores están ocupados con una grabación, otra persona viendo u otra app. Detén otro canal o una grabación e inténtalo de nuevo. Si otro sintonizador tiene el mismo canal, {{product}} lo usa por sí solo.
- **«Este canal no tiene señal ahora mismo»**: el sintonizador no puede recibir el canal en este momento (señal débil, mal tiempo, la antena o un canal codificado). Prueba otro canal; si ninguno tiene señal, avisa a tu administrador.
- **«El servidor está ocupado convirtiendo otras emisiones»**: el servidor ya está convirtiendo tantas emisiones como puede. Inténtalo de nuevo en un momento, o activa **Decodificar la TV en vivo en este dispositivo** (más abajo) para que este dispositivo no necesite conversión.
- **Reintentar como HLS**: si un canal falla, el error ofrece **Reintentar como HLS**, que pide al servidor que reempaquete el stream. Esto suele arreglar los canales que se congelan o muestran la imagen en negro en un navegador.
- **Se congela al cabo de un rato**: normalmente es la conexión con el proveedor. Vuelve a intentarlo dentro de un momento.
- **Demasiada gente viendo**: los proveedores de IPTV y los sintonizadores permiten un número limitado de streams a la vez. Si hay otras personas viendo, puede que un canal nuevo no arranque hasta que alguien pare. Multivista usa una conexión por cada recuadro.
- **No hay información de la guía**: el canal todavía no está emparejado con una guía. Tu administrador puede solucionarlo.

### Decodificar la TV en vivo en este dispositivo {#decode-on-device}

**Ajustes → Reproducción → Este dispositivo → Decodificar la TV en vivo en este dispositivo** (en un navegador, aparece en el modo TV) reproduce los canales del sintonizador tal como los envía, así el servidor no tiene que convertirlos: los canales arrancan antes y al servidor le queda sitio para otros. Viene activado en las apps de Android y Fire TV, y desactivado en iPhone, iPad, Apple TV y en los navegadores de las TV Samsung, LG y Hisense, cuyos reproductores a menudo no pueden mostrar la imagen del sintonizador tal como llega. En los navegadores de Fire TV y Android TV viene activado.

- **Desactívalo** si los canales no arrancan, se entrecortan o se ven con rayas (líneas finas en las imágenes en movimiento). Entonces el servidor convierte los canales del sintonizador para este dispositivo.
- **Actívalo** si los canales se ven bien pero tardan en arrancar, o si ves a menudo *El servidor está ocupado convirtiendo otras emisiones*.

Los canales de internet (IPTV) no cambian.

## Para administradores {#for-admins}

1. **Prueba la fuente.** **Administración → Fuentes de TV en directo**: edita la fuente y pulsa **Probar** (Xtream muestra el estado de la cuenta y su caducidad). Las cuentas caducadas son la causa más habitual.
2. **Comprueba los límites de conexiones.** Configura en la fuente el número máximo de conexiones del proveedor para que {{product}} avise antes de superarlo. El límite de un HDHomeRun es su número de sintonizadores, que se lee del dispositivo en cada actualización.
3. Pulsa **Actualizar ahora** en la fuente si han cambiado los canales.
4. **Lee el registro.** **Administración → Actividad y registros → Registro del servidor** muestra el error del proveedor (por ejemplo, HTTP 403 o 509). Un canal que no arranca deja un aviso con el canal, la persona, el dispositivo y el motivo. Cuando un HDHomeRun rechaza un canal porque todos sus sintonizadores están en uso, el registro indica también qué tiene sintonizado cada uno y a qué dirección lo envía, para que distingas una grabación u otra app de alguien que está viendo.
5. **Sin señal**: un canal sin señal en un HDHomeRun se prueba en tus otros sintonizadores que lo tengan. Si no tiene señal en ninguno, revisa la antena o el cable y vuelve a buscar canales en la app del propio HDHomeRun; los canales codificados no se pueden reproducir.
6. **Falta la guía**: en **Administración → Guía de TV → Coincidencia de guías**, filtra por *Sin emparejar* o *Falta la guía*. **Administración → Canales** marca los canales con la insignia *Falta la guía*.
7. **Sintonizadores en Docker**: la detección de HDHomeRun y SAT>IP necesita la red del host (host networking); si no, añade el sintonizador por su dirección.
