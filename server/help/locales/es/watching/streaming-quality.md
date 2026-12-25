---
title: Calidad de streaming, Automática y consumo de datos
summary: Cómo funciona la calidad Automática, cómo elegir una calidad fija y cómo gastar menos datos móviles.
section: watching
audience: everyone
keywords: calidad, automática, auto, tasa de bits, bitrate, resolución, 4k, 1080p, 720p, datos, datos móviles, ancho de banda, original, reproducción directa, direct play, calidad reducida
related: buffering, why-transcoding, playing-videos
order: 2
---

## Automática {#auto-the-default}

Las cuentas nuevas empiezan con *Original*. Elige **Automática** en el menú de calidad del reproductor, o ponla como predeterminada en **Ajustes → Reproducción → Calidad de streaming**.

Con **Automática**, el reproductor mide tu conexión cuando empieza un vídeo y la sigue midiendo mientras lo ves:

- Si el archivo original cabe en tu conexión y tu dispositivo puede reproducirlo, se reproduce tal cual (**Reproducción directa**), con la calidad completa.
- Si no, se reproduce en su lugar una copia equivalente del título que sí quepa (consulta [Otra copia del título](help:why-transcoding#another-copy)). Si no hay ninguna, el servidor convierte el vídeo a una calidad que quepa.
- Cuando la conexión empeora, la calidad baja rápido para que el vídeo no se pare. Aparece un mensaje que lo indica, por ejemplo *"Calidad reducida a 720p por la velocidad de conexión"*. Si lo que va lento es el servidor, el mensaje lo dice (consulta [Una imagen más pequeña](help:buffering#smaller-picture)).
- Cuando la conexión mejora, la calidad vuelve a subir paso a paso, y vuelve al archivo original cuando vuelve a caber.

## Elegir una calidad fija {#choosing-a-fixed-quality}

- **Para un solo vídeo**: abre el menú de calidad en el reproductor y elige un nivel, como *Original* o *1080p · 8 Mbps*.
- **Como opción predeterminada**: **Ajustes → Reproducción → Calidad de streaming**.

Elegir una calidad fija desactiva Automática. *Original* significa sin convertir, incluso con una conexión lenta: el mejor archivo del título tal cual o, si tu dispositivo no puede reproducirlo, una copia equivalente. El servidor solo convierte el vídeo cuando no sirve ninguna de las dos cosas.

| Calidad | Datos por hora (aprox.) |
|---|---|
| 4K · 40 Mbps | 18 GB |
| 1080p · 8 Mbps | 3,6 GB |
| 720p · 4 Mbps | 1,8 GB |
| 480p · 1.5 Mbps | 0,7 GB |
| 360p · 720 kbps | 0,3 GB |

## Ahorrar datos móviles {#saving-mobile-data}

Elige **720p · 3 Mbps** o menos como opción predeterminada en tu teléfono, o descarga títulos con wifi para verlos más tarde (consulta [Descargas y visualización sin conexión](help:downloads)).

## ¿Por qué no se ve con la calidad completa? {#why-isn-t-it-in-full-quality}

Puede que tu administrador haya puesto un límite para las reproducciones fuera de la red de casa, o que tu cuenta no tenga permiso para usar la conversión. Pulsa <kbd>I</kbd> en el reproductor: la línea *Calidad* muestra el nivel actual y el ancho de banda medido.

También puede deberse al servidor. Cuando no ha podido convertir una película al ritmo al que se reproduce, las siguientes del mismo tipo pueden empezar con una imagen más pequeña, y la línea *Motivo* lo dice, por ejemplo *"Empieza en 720p: este servidor no daba abasto con 1080p"*. Con Automática, el reproductor elige la resolución por sí mismo. Consulta [Una imagen más pequeña](help:buffering#smaller-picture).
