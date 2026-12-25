---
title: ¿Por qué se está transcodificando?
summary: Qué significan la reproducción directa, el remux y la transcodificación, y qué significa cada motivo de la línea "Motivo" del reproductor.
section: troubleshooting
audience: everyone
keywords: transcodificar, transcodificación, transcode, remux, reproducción directa, direct play, direct stream, transmisión directa, por qué, motivo, estadísticas para nerds, stats for nerds, no compatible, códec, contenedor, tasa de bits, bitrate, tone-mapping, mapeo de tonos, hdr, dolby vision, audio, cpu, calidad
related: streaming-quality, hdr-dolby-vision, audio, admin-transcoding
order: 1
---

Pulsa <kbd>I</kbd> en el reproductor (o **Info** / **Azul** en el mando, en las apps de TV para Samsung, LG y Hisense) para abrir *Estadísticas para nerds*. La línea **Reproducción** muestra cómo te llega el vídeo, y la línea **Motivo** enumera las razones. Cada motivo enlaza con su explicación; la mayoría están más abajo.

## Reproducción directa, remux y transcodificación {#methods}

| Método | Qué ocurre | Calidad | Carga del servidor |
|---|---|---|---|
| **Reproducción directa** | Tu dispositivo reproduce el archivo original. | Original | Ninguna |
| **Transmisión directa (remux)** | El vídeo se copia a un formato que tu dispositivo acepta; a veces solo se convierte el audio. | Imagen original | Muy baja |
| **Transcodificación** | El servidor convierte el vídeo. | Puede ser menor | Alta (salvo que el servidor tenga GPU) |

Un remux no es motivo de preocupación. Una transcodificación es normal en dispositivos antiguos y conexiones lentas, pero si pasa a menudo, los consejos de abajo pueden ayudarte.

## Códec de vídeo no compatible {#video-codec}

*"códec de vídeo hevc no compatible"* (o `av1`, `vc1`, `mpeg2video`…): tu dispositivo o navegador no puede decodificar este tipo de vídeo, así que el servidor lo convierte a H.264.

- Chrome y Firefox no pueden reproducir HEVC (H.265) en algunos ordenadores. Prueba el navegador Edge o Safari, o la app de teléfono o de TV.
- Las TV y los sticks de streaming antiguos a menudo no pueden reproducir AV1.

## Vídeo de 10 bits no compatible {#ten-bit}

*"hevc de 10 bits no compatible"*: el dispositivo reproduce vídeo normal de 8 bits de este tipo, pero no la versión de 10 bits (habitual en HDR y anime). El servidor lo convierte a 8 bits.

## Resolución demasiado alta {#resolution}

*"la resolución supera 1080p"* (o un ancho como *"la resolución supera 1920 píxeles de ancho"*): el vídeo es más grande de lo que admite tu dispositivo o pantalla, por ejemplo 4K en una TV 1080p, así que se reduce de tamaño.

## El HDR necesita tone-mapping {#hdr-tone-mapping}

*"HDR10 necesita tone mapping en este dispositivo SDR"*, *"HLG necesita tone mapping en este dispositivo"*, *"Dolby Vision profile 5 necesita tone mapping en este dispositivo"* o *"Dolby Vision profile 5 no tiene capa HDR10 de respaldo; se aplica tone mapping"*: el vídeo es HDR, pero tu pantalla (o navegador) no puede mostrar HDR, así que el servidor convierte los colores a SDR. Sin esto, la imagen se vería gris y desvaída. Consulta [HDR y Dolby Vision explicados](help:hdr-dolby-vision).

## Dolby Vision convertido por remux a HDR10 {#dolby-vision-dual-layer}

*"Dolby Vision profile 7 (doble capa) remuxado a su capa base HDR10"*: un archivo tipo UHD Blu-ray cuyas capas extra de Dolby Vision confunden a la mayoría de reproductores. El servidor las elimina sin recodificar, así que obtienes HDR10 limpio con la calidad completa.

## Dolby Vision no se puede convertir por remux {#dolby-vision-ffmpeg}

*"Este FFmpeg no puede remuxar Dolby Vision 8 con su señalización Dolby Vision"*: tu dispositivo admite Dolby Vision, pero el ffmpeg del servidor es demasiado antiguo para transmitirlo tal cual. Recibes la versión HDR10 (o una con tone-mapping). Administradores: actualizad ffmpeg (la imagen de Docker y las versiones publicadas incluyen uno adecuado).

## Formato de audio no compatible {#audio-format}

*"códec de audio dts no compatible"*, *"TrueHD Atmos → E-AC-3 5.1: el dispositivo no puede reproducir TrueHD"*, *"DTS-HD MA → DTS core: el dispositivo reproduce DTS pero no DTS-HD"*: el dispositivo no puede reproducir este formato de sonido, así que solo se convierte el audio. La imagen normalmente se copia sin tocar (un remux). Dolby Atmos y DTS:X pasan a ser sonido envolvente normal.

## Procesamiento de audio solicitado {#audio-processing}

*"AAC 2.0 → AAC 2.0: procesamiento de audio solicitado"*: has activado **Modo nocturno**, **Realce de diálogos**, **Normalizar volumen** o un retraso de sincronización labial negativo, y este dispositivo solo puede obtenerlos del servidor. Solo se recodifica el audio. Desactívalos en **Ajustes → Reproducción → Audio** para recibir el sonido original.

*"FLAC → AAC 2.0: transcodificación solicitada"* significa que se ha pedido una transcodificación (por ejemplo, con **Prueba una calidad menor** tras un error), así que el audio se convierte junto con el vídeo.

## Contenedor no compatible {#container}

*"contenedor mkv no compatible"* (o `avi`, `ts`…): el dispositivo no puede abrir este tipo de archivo, pero sí reproducir lo que lleva dentro. El servidor lo reempaqueta (remux) sin tocar la imagen.

## Tasa de bits demasiado alta {#bitrate}

*"la tasa de bits de 45.000 kbps supera 8000 kbps"*: el archivo necesita más ancho de banda del que permiten tu ajuste de calidad, tu conexión o el límite remoto del servidor. Elige **Original** en el menú de calidad si tu conexión lo aguanta, o consulta [Buffering y reproducción lenta](help:buffering).

## Pista de audio no predeterminada {#audio-track}

*"pista de audio no predeterminada seleccionada"*: has elegido una pista de audio distinta de la predeterminada del archivo, y este reproductor no puede cambiar de pista dentro del archivo original, así que el servidor lo reempaqueta con la pista que has elegido.

## Transcodificación no permitida {#transcoding-not-permitted}

*"transcodificación no permitida"*: la transcodificación está desactivada para tu cuenta o para todo el servidor, así que se envía el original igualmente, aunque puede que tu dispositivo no lo reproduzca. Si no se reproduce, pregunta a tu administrador.

## Subtítulos incrustados {#subtitles-burn-in}

Los subtítulos en imagen (DVD, algunas emisiones) que el reproductor no puede dibujar por sí mismo los dibuja el servidor dentro del vídeo, lo que requiere una transcodificación. Para evitarlo, desactiva los subtítulos o elige una pista de subtítulos de texto. Los administradores pueden convertir una sola vez los subtítulos en imagen en pistas de texto, para que nunca haya que incrustarlos: consulta [Subtítulos a partir de imágenes (OCR)](help:admin-subtitles).

## Otra copia del título {#another-copy}

*"Se reproduce la versión 1080p: habría que convertir el archivo 4K"*: este título tiene más de un archivo y tu dispositivo no puede reproducir el mejor tal cual. Por eso el servidor reproduce una copia equivalente: el mismo montaje, con tu idioma y tus subtítulos, y un sonido con los mismos canales. Empieza antes y al servidor apenas le cuesta.

*"Se convierte la versión 1080p: el archivo 4K da más trabajo"*: ningún archivo de este título se reproduce tal cual en tu dispositivo, así que el servidor convierte el que da menos trabajo.

Nunca se usa una copia más pequeña que la imagen que daría la conversión. En una pantalla 4K, 1080p se considera suficiente; elige *4K · 40 Mbps* en el menú de calidad si quieres que se convierta el archivo 4K de todos modos.

En la app para teléfono y TV puedes elegir una versión en la página del título: siempre se reproduce esa.

Administradores: cuando un título tiene copias y aun así se convierte, **Administración → Resumen** dice por qué no se usó cada una, por ejemplo *"Copia 1080p no usada: dura 14 s menos"* (otro montaje) o *"Copia 1080p no usada: no tiene la pista de audio elegida"*.

## Empieza con una imagen más pequeña {#smaller-start}

*"Empieza en 720p: este servidor no daba abasto con 1080p"*: no es el motivo por el que se convierte el vídeo, sino el motivo por el que su imagen es más pequeña de lo que esperarías. El servidor no pudo convertir una película anterior del mismo tipo al ritmo al que se reproduce, así que esta empieza con una resolución que el servidor puede manejar. Consulta [Una imagen más pequeña](help:buffering#smaller-picture).

## ¿Demasiadas transcodificaciones? {#too-many-transcodes}

Una transcodificación se pausa cuando hay unos 3 minutos listos por delante de quien mira, y sigue a tiempo, antes de que se agoten. En Windows esto requiere el FFmpeg que viene con {{product}} y, hasta que se cierre la película, su archivo no se puede mover, sustituir ni borrar y la tarjeta gráfica que la convierte sigue en uso.

Administradores: una GPU hace que transcodificar salga barato. Consulta [Transcodificación por hardware y Detectar hardware](help:admin-transcoding).
