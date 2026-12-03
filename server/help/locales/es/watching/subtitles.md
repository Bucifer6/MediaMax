---
title: "Subtítulos: elegirlos, darles estilo y ajustar la sincronización"
summary: Activa los subtítulos, elige un idioma, cambia su aspecto, corrige la sincronización y busca los que falten.
section: watching
audience: everyone
keywords: subtítulos, subtitulos, cc, idioma, forzados, srt, ass, pgs, estilo, tamaño, color, fondo, fuente, sincronización, retraso, desfase, opensubtitles, palabrotas, tacos, censurar, sustituir palabras, niños, ocr
related: subtitle-problems, audio, playing-videos
order: 3
---

## Activar los subtítulos {#turning-subtitles-on}

En el reproductor, abre el menú **Subtítulos** y elige una pista, o pulsa <kbd>C</kbd> para ir pasando por ellas. En el mando de una TV, el botón **Rojo** hace lo mismo.

Para que se elijan automáticamente cada vez, configura **Ajustes → Reproducción**:

- **Idioma de subtítulos preferido**.
- **Subtítulos**:
  - *Inteligente* (la opción predeterminada): los subtítulos en tu idioma de subtítulos preferido se activan en todas las películas y episodios. Si un título no tiene ninguno en ese idioma, se usa tu segundo idioma de subtítulos y, después, el inglés. Si tu idioma de subtítulos preferido es *Ninguno*, los subtítulos en inglés solo se activan cuando el audio no está en inglés y, si no, solo se muestran los subtítulos forzados (carteles o diálogos en otro idioma).
  - *Predeterminado*: los subtítulos que el archivo marque como predeterminados o forzados.
  - *Siempre*: subtítulos en tu idioma siempre.
  - *Solo forzados*: solo las líneas pensadas para todo el mundo, como carteles o diálogos en otro idioma.
  - *Ninguno*: sin subtítulos salvo que los actives tú.

## Cambiar su aspecto {#changing-how-they-look}

**Ajustes → Reproducción → Subtítulos** muestra una vista previa en directo. Puedes cambiar:

- **Tamaño**, **Color**, **Fondo** (ninguno, sombra paralela, cuadro translúcido o cuadro sólido) y **Fuente**.
- **Borde del texto**: contorno, sombra paralela o ninguno.
- **Posición** y **Elevar desde abajo**, para colocarlos por encima del texto incrustado en la imagen.
- **Estilos ASS/SSA**: *Automática* conserva los estilos elaborados del propio archivo (karaoke, carteles, colores) cuando tu dispositivo puede dibujarlos; *Mi estilo* muestra texto sencillo con tu estilo.

Las mismas opciones están en el reproductor, en **Subtítulos → Estilo de subtítulos…**.

## Ocultar palabrotas {#hiding-swear-words}

En **Ajuste fino**, dentro de **Ajustes → Reproducción → Subtítulos** (y en **Ajustes → Reproducción** de la app), activa **Ocultar palabrotas**.
Las palabras malsonantes de los subtítulos en inglés y en rumano se enmascaran como `f***`, o como `****` si eliges
*Solo asteriscos*. Solo se enmascaran palabras completas, así que las palabras que simplemente contienen una (como *Scunthorpe* o *class*) se dejan
como están. Los perfiles infantiles lo tienen activado desde el principio.

**Sustitución de palabras** cambia cualquier palabra o frase por otra, por ejemplo *damn* → *darn*. Coincide con palabras completas, sin distinguir
mayúsculas y minúsculas, y se aplica en todos los reproductores, antes de enmascarar las palabrotas.

Ambas funciones actúan sobre los subtítulos de texto. Los subtítulos que son imágenes (Blu-ray, DVD) no se pueden cambiar; elige su copia en texto
(marcada como *OCR*) si tu servidor ha creado una.

## Si los subtítulos van adelantados o retrasados {#when-subtitles-are-early-or-late}

Abre **Subtítulos → Sincronización y retraso** en el reproductor, o pulsa <kbd>G</kbd> (antes) y <kbd>H</kbd> (después) en pasos de 0,1 segundos. El cambio se aplica a este vídeo.

## Buscar subtítulos que faltan {#finding-missing-subtitles}

Si tu servidor tiene OpenSubtitles configurado, **Subtítulos → Buscar en línea…** en el reproductor encuentra y descarga subtítulos en tu idioma.

## Subtítulos basados en imágenes {#picture-based-subtitles}

Los subtítulos de Blu-ray (PGS) los dibuja el reproductor web. Los de DVD y algunos de emisiones de TV (y los de Blu-ray en las apps) tiene que dibujarlos el servidor sobre la imagen ("incrustarlos"), lo que requiere una conversión y puede tardar un momento en empezar.

Puede que tu servidor los haya convertido en texto con OCR: esas pistas aparecen, por ejemplo, como **English (OCR)** y
funcionan como cualquier subtítulo de texto, con tu estilo y sin conversión.

¿Sigues teniendo problemas? Consulta [Subtítulos que faltan o no están sincronizados](help:subtitle-problems).
