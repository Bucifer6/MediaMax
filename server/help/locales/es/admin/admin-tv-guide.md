---
title: Fuentes de la guía de TV y emparejamiento de canales
summary: Añade fuentes de guía (EPG) y empareja tus canales con ellas.
section: admin
audience: admin
keywords: guía de tv, guía de programación, epg, xmltv, schedules direct, guía hdhomerun, iptv-org, epg.pw, emparejamiento, coincidencia, emparejar canales, desfase horario, time shift, zona horaria, falta la guía, sugerencias
related: admin-live-tv, live-tv-problems, live-tv
order: 9
---

**Administración → Guía de TV** tiene dos pestañas: **Fuentes de guía** y **Coincidencia de guías**.

## Fuentes de guía {#guide-sources}

| Tipo | Notas |
|---|---|
| **URL de XMLTV** o **archivo** | Cualquier guía XMLTV (se detectan gzip y xz). Los archivos necesitan una ruta absoluta en el servidor. |
| **Guía comunitaria** | Guías gratuitas de iptv-org y epg.pw por país. Las mantienen voluntarios, así que la disponibilidad varía. |
| **Schedules Direct** | Programación precisa de EE. UU. y Canadá, y más (unos 35 $ al año). Añade las parrillas por país y código postal. |
| **HDHomeRun** | La guía de SiliconDust para tu sintonizador, gratis para los propietarios. |
| **Guía del proveedor** | La guía propia de tu proveedor de IPTV, o la de un receptor TVHeadend o Enigma2. Se crea automáticamente. |

Cada canal toma sus programas de la guía de mayor prioridad que tenga datos para él; las guías de menor prioridad rellenan los huecos. Una guía puede aplicarse a todas las fuentes en directo o solo a algunas. Si una guía no se puede descargar, conserva sus datos anteriores, así que la guía nunca se queda vacía; el error aparece en su tarjeta.

## Coincidencia de guías {#guide-matching}

El emparejamiento se ejecuta después de cada actualización de la guía. Las coincidencias con una confianza del 80 % o más se aplican automáticamente; las que están entre el 50 % y el 80 % quedan como sugerencias.

- Filtra por **Sin emparejar**, **Confianza baja** o **Falta la guía**.
- Pulsa **Aceptar todas las sugerencias** cuando parezcan correctas.
- Abre un canal para buscar en la lista de canales de todas las guías, ver una vista previa de lo que se emite ahora y a continuación, configurar un **desfase horario** (±horas), marcar **Sin guía** o volver al modo automático.

Las elecciones manuales se mantienen tras las actualizaciones.

## Las horas no cuadran {#times-are-wrong}

- Toda una guía va desfasada varias horas: configura una zona horaria específica en la guía (por ejemplo, `Europe/London`).
- Un solo canal va desfasado (por ejemplo, un canal «+1»): configura un desfase horario para ese canal en el editor de emparejamiento.
