---
title: HDR y Dolby Vision explicados
summary: Qué significan HDR10, HDR10+, HLG y Dolby Vision, y qué pasa cuando tu pantalla no los admite.
section: watching
audience: everyone
keywords: hdr, hdr10, hdr10+, hlg, dolby vision, dv, sdr, mapeo de tonos, tone mapping, colores lavados, apagado, gris, colores, verde morado, 4k, lg, perfil
related: why-transcoding, streaming-quality, audio
order: 5
---

Los vídeos **HDR** (alto rango dinámico) tienen luces más brillantes y colores más intensos que el vídeo normal (**SDR**), pero solo se ven bien en una pantalla que los admita.

| Etiqueta | Qué es |
|---|---|
| **HDR10** | El formato HDR más común. La mayoría de las TV, teléfonos y monitores HDR lo admiten. |
| **HDR10+** | HDR10 con ajustes escena a escena. Las pantallas sin HDR10+ lo muestran como HDR10. |
| **HLG** | El HDR que usan las cadenas de televisión y las cámaras de los teléfonos. |
| **Dolby Vision** | El formato HDR de Dolby. La mayoría de los archivos Dolby Vision también incluyen una versión HDR10 para otras pantallas. |

## Qué pasa en tu pantalla {#what-happens-on-your-screen}

- **Tu pantalla admite el formato**: el vídeo se reproduce tal cual.
- **Tu pantalla admite HDR10 pero no Dolby Vision**: recibes la versión HDR10 que incluye el archivo, normalmente sin ninguna conversión.
- **Tu pantalla solo es SDR**: el servidor convierte el vídeo a SDR ("mapeo de tonos") para que los colores se vean naturales en lugar de apagados y grises.

Algunos archivos Dolby Vision (perfil 5, habitual en descargas de plataformas de streaming) no tienen versión HDR10 y siempre necesitan conversión en pantallas sin Dolby Vision.

## Comprobar qué admite tu dispositivo {#checking-what-your-device-supports}

**Ajustes → Reproducción → Este dispositivo** muestra los formatos HDR que ha indicado tu dispositivo. En el reproductor, pulsa <kbd>I</kbd> (o **Info** / **Azul** en el mando, en las apps de TV para Samsung, LG y Hisense): la línea *Rango dinámico* muestra el formato de origen y cómo llega a tu pantalla.

## TV LG y Dolby Vision {#lg-tvs-and-dolby-vision}

Muchas TV LG de 2018 en adelante reproducen Dolby Vision pero no se lo indican a las apps. Si tu TV muestra Dolby Vision en sus propias apps pero {{product}} reproduce HDR10, pon **Ajustes → Reproducción → Este dispositivo → Dolby Vision** en *Sí*. Si los vídeos Dolby Vision se ven mal (verdes y morados), ponlo en *No*.

## ¿Los colores se ven mal? {#colours-look-wrong}

- **Lavados o grises**: puede que la pantalla no esté en modo HDR. Revisa los ajustes de imagen de la TV, o que HDR esté activado en los ajustes de pantalla del ordenador.
- **Verdes y morados**: un archivo Dolby Vision está llegando a una pantalla que no puede mostrarlo. Pon en *No* la opción de Dolby Vision indicada arriba.
