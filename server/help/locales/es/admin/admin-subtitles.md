---
title: Subtítulos a partir de imágenes (OCR)
summary: Convierte los subtítulos en imagen de Blu-ray, DVD y emisiones de TV en pistas de texto con Tesseract, para que teléfonos y TV muestren texto en lugar de incrustarlos.
section: admin
audience: admin
keywords: subtítulos, ocr, tesseract, pgs, sup, vobsub, dvd, dvb, mapa de bits, bitmap, subtítulos en imagen, incrustar, burn-in, convertir a texto, pista de texto, tarea programada
related: admin-transcoding, admin-ai, subtitles, why-transcoding
order: 20
---

Los subtítulos de Blu-ray (PGS), DVD (VobSub) y emisiones DVB son **imágenes**, no texto. El reproductor web dibuja PGS por sí mismo,
pero los subtítulos de DVD y DVB, y los PGS en las apps de teléfono y TV, los tiene que dibujar el servidor dentro del vídeo
("incrustarlos"), lo que cuesta una transcodificación. {{product}} puede leer esas imágenes con el programa de OCR gratuito **Tesseract**
y guardar lo que lee como una pista de texto normal. Así los espectadores la ven en todos los reproductores como, por ejemplo,
**English (OCR)**: dibujada con su propio estilo de subtítulos, con búsqueda, con filtro de palabrotas y sin transcodificación.

## Instalar Tesseract {#installing-tesseract}

Tesseract es opcional y no forma parte de {{product}}. Instálalo con tu gestor de paquetes, junto con los datos de idioma
que necesites:

- Debian / Ubuntu: `apt install tesseract-ocr tesseract-ocr-eng tesseract-ocr-ron`
- macOS: `brew install tesseract tesseract-lang`
- Windows: el instalador del proyecto Tesseract (compilaciones de UB Mannheim), marcando los idiomas que necesites.
- Docker: Tesseract no está en la imagen; crea tu propia imagen `FROM` ella añadiendo `apt-get install tesseract-ocr`.

{{product}} busca `tesseract` en el PATH. Si está en otro sitio, define la variable de entorno `VIBE_TESSERACT` con
su ruta completa y reinicia {{product}} (por seguridad, las páginas de administración no pueden elegir qué programa ejecutar). **Ajustes del servidor →
Subtítulos** muestra si se ha encontrado, su versión y los idiomas instalados.

Cada pista se lee con los datos de su idioma (el rumano con `ron`, el alemán con `deu`, …). Si esos
datos no están instalados, la pista se lee como inglés y el trabajo indica qué datos de idioma faltan; instálalos y
vuelve a convertir la pista para obtener mejores resultados.

## Convertir subtítulos {#converting-subtitles}

- **Un título**: abre la búsqueda de subtítulos del título (**Buscar en línea…**). Los administradores ven sus pistas de subtítulos en imagen en
  **Subtítulos de mapa de bits**, cada una con **Convertir a texto**. La lectura empieza enseguida, una pista cada vez, con baja prioridad,
  y la pista de texto aparece cuando termina (una película suele tardar unos minutos).
- **Toda la biblioteca**: activa **Leer subtítulos de mapa de bits cada día** en **Ajustes del servidor → Subtítulos**. La
  tarea **OCR de subtítulos de mapa de bits** pone entonces en cola todas las pistas en imagen sin copia de texto, empezando por los títulos más nuevos. Solo
  toma los idiomas para los que Tesseract tiene datos y, si has definido **Idiomas** en la misma página, solo esos. Lee archivos
  multimedia, así que el modo respetuoso con el disco (Administración → Almacenamiento) la limita a la ventana de mantenimiento.

La cola, con el progreso, los errores y **Detener**, está al final de **Ajustes del servidor → Subtítulos**. Una pista detenida
vuelve a empezar desde el principio en la siguiente ejecución.

## Texto en lugar de incrustar {#text-instead-of-burn-in}

**Mostrar la copia de texto en lugar de incrustar** (activado por defecto): a un reproductor que no puede dibujar una pista en imagen se le ofrece su
copia de texto, y la pista en imagen deja de aparecer para incrustarla. Los reproductores que dibujan las imágenes por sí mismos
(el reproductor web con PGS) siguen mostrando las dos.

## ¿Qué tal funciona? {#how-good-is-it}

Los subtítulos son imágenes limpias y de alto contraste, así que el OCR suele ser muy preciso. Los fallos habituales se corrigen automáticamente
(`|` leído como `I` o `l`, marcas sueltas de los contornos). Las líneas que aparecen en la parte superior de la imagen (carteles, rótulos) se quedan
arriba. La cursiva no se conserva. Una copia de texto se puede borrar desde la búsqueda de subtítulos, igual que una descarga.
