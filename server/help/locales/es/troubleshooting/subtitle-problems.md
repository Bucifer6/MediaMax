---
title: Subtítulos que faltan o no van sincronizados
summary: Qué hacer cuando los subtítulos no aparecen, van adelantados o retrasados, se ven mal o tardan mucho en aparecer.
section: troubleshooting
audience: everyone
keywords: subtítulos, subtitles, faltan, no aparecen, no se ven, desincronizados, sincronización, adelantados, retrasados, retraso, idioma incorrecto, caracteres raros, muy pequeños, incrustados, burn-in, lentos, opensubtitles
related: subtitles, no-sound, why-transcoding
order: 4
---

## Los subtítulos no aparecen {#subtitles-don-t-appear}

1. Comprueba que haya uno seleccionado en el menú **Subtítulos** del reproductor (o pulsa <kbd>C</kbd>).
2. Si el menú está vacío, el archivo no tiene subtítulos. Prueba **Buscar en línea…** en el menú de subtítulos, si tu servidor lo tiene.
3. *Solo forzados* muestra únicamente los carteles y las frases en otro idioma. Elige una pista completa o cambia **Ajustes → Reproducción → Subtítulos**.
4. Archivos largos: los subtítulos aparecen en cuanto se ha leído la primera parte y se van completando mientras ves el vídeo. Dale unos segundos.

## Van adelantados o retrasados {#they-re-early-or-late}

Usa **Sincronización y retraso** en el menú de subtítulos, o pulsa <kbd>G</kbd> (antes) y <kbd>H</kbd> (después) en pasos de 0,1 segundos. Si con el tiempo se desfasan cada vez más, el archivo de subtítulos se hizo para otra versión del vídeo (por ejemplo, con otra velocidad de fotogramas u otro montaje); prueba otra pista o descarga una que coincida.

## Se ven mal {#they-look-wrong}

- **Demasiado pequeños, difíciles de leer**: cambia **Tamaño**, **Fondo** y **Borde del texto** en **Ajustes → Reproducción → Subtítulos**.
- **Tapados por texto de la imagen**: pon **Posición** en *Elevado* o aumenta **Elevar desde abajo**.
- **Faltan los estilos especiales o hay demasiados**: pon **Estilos ASS/SSA** en *Automática* para ver el aspecto propio del archivo, o en *Mi estilo* para texto sencillo.
- **Caracteres raros**: el archivo de subtítulos usa una codificación de texto poco habitual. Avisa a tu administrador.

## Al elegir subtítulos, el vídeo se reinicia o se vuelve a cargar {#picking-subtitles-makes-the-video-restart-or-reload}

Los subtítulos de los DVD y algunos de televisión son imágenes que el reproductor no puede dibujar, así que el servidor las dibuja dentro del vídeo. Eso necesita una conversión, que reinicia el stream y consume más recursos del servidor. Elige una pista de texto si la hay: una pista marcada como *(OCR)* es una copia en texto de las imágenes. Los administradores pueden crear una con [Subtítulos a partir de imágenes (OCR)](help:admin-subtitles).

## Las palabrotas aparecen como f*** o **** {#swear-words-show-as-f-or}

**Ocultar palabrotas** está activado (lo está de forma predeterminada en los perfiles infantiles). Desactívalo en **Ajustes → Reproducción → Subtítulos → Ajuste fino**.
