---
title: La TV en directo no se reproduce
summary: Canales que no arrancan, se congelan, muestran «Canal no disponible» o no tienen guía.
section: troubleshooting
audience: everyone
keywords: tv en directo, tv en vivo, live tv, canal no disponible, no se reproduce, pantalla negra, se congela, se para, iptv, xtream, conexiones, falta la guía, sin información, epg, sintonizador, tuner, reintentar como hls
related: live-tv, admin-live-tv, admin-tv-guide
order: 8
---

## Para todos {#for-everyone}

- **«Canal no disponible»**: puede que el canal no esté emitiendo o que el proveedor tenga problemas. Prueba otro canal; si no funciona ninguno, avisa a tu administrador.
- **Reintentar como HLS**: si un canal falla, el error ofrece **Reintentar como HLS**, que pide al servidor que reempaquete el stream. Esto suele arreglar los canales que se congelan o muestran la imagen en negro en un navegador.
- **Se congela al cabo de un rato**: normalmente es la conexión con el proveedor. Vuelve a intentarlo dentro de un momento.
- **Demasiada gente viendo**: los proveedores de IPTV y los sintonizadores permiten un número limitado de streams a la vez. Si hay otras personas viendo, puede que un canal nuevo no arranque hasta que alguien pare. Multivista usa una conexión por cada recuadro.
- **No hay información de la guía**: el canal todavía no está emparejado con una guía. Tu administrador puede solucionarlo.

## Para administradores {#for-admins}

1. **Prueba la fuente.** **Administración → Fuentes de TV en directo**: edita la fuente y pulsa **Probar** (Xtream muestra el estado de la cuenta y su caducidad). Las cuentas caducadas son la causa más habitual.
2. **Comprueba los límites de conexiones.** Configura en la fuente el número máximo de conexiones del proveedor para que {{product}} avise antes de superarlo.
3. Pulsa **Actualizar ahora** en la fuente si han cambiado los canales.
4. **Lee el registro.** **Administración → Actividad y registros → Registro del servidor** muestra el error del proveedor (por ejemplo, HTTP 403 o 509).
5. **Falta la guía**: en **Administración → Guía de TV → Coincidencia de guías**, filtra por *Sin emparejar* o *Falta la guía*. **Administración → Canales** marca los canales con la insignia *Falta la guía*.
6. **Sintonizadores en Docker**: la detección de HDHomeRun y SAT>IP necesita la red del host (host networking); si no, añade el sintonizador por su dirección.
