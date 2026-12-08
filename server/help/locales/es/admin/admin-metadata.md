---
title: Proveedores de metadatos y Corregir coincidencia
summary: Configura TMDB y los demás proveedores de metadatos, elige las fuentes de ilustraciones y corrige las coincidencias erróneas.
section: admin
audience: admin
keywords: metadatos, metadata, tmdb, thetvdb, fanart.tv, theaudiodb, musicbrainz, acoustid, listenbrainz, last.fm, reconocimiento de canciones, reconocer música, audnexus, omdb, lrclib, open library, google books, ilustraciones, artwork, pósteres, carteles, corregir coincidencia, fix match, coincidencia errónea, editar metadatos, bloquear, actualizar metadatos, orden de episodios
related: admin-libraries, missing-items
order: 10
---

## Proveedores {#providers}

**TMDB** es la fuente principal de películas y series: añade su clave de API en **Administración → Ajustes del servidor → General**. Los demás proveedores están en **Administración → Ajustes del servidor → Metadatos**:

| Proveedor | Qué aporta | Clave |
|---|---|---|
| TheTVDB | Series, incluido el orden de emisión, de DVD o absoluto de los episodios | Obligatoria |
| fanart.tv | Logotipos, clear art, fondos | Obligatoria (gratuita) |
| TheAudioDB | Biografías e ilustraciones de artistas | Obligatoria |
| MusicBrainz | Identificadores de artistas y álbumes, géneros | Ninguna |
| AcoustID | Identifica canciones por su sonido (**Identificación de música**, al final de la página) | Obligatoria (gratuita) |
| ListenBrainz | Etiquetas de canciones y artistas similares para el reconocimiento de canciones, mientras MusicBrainz está activado | Ninguna |
| Last.fm (etiquetas) | Etiquetas de canciones para el reconocimiento de canciones | La clave de API de Last.fm en **Administración → Ajustes del servidor → Last.fm** |
| Audnexus, Open Library, Google Books | Audiolibros, capítulos | Ninguna (opcional para Google Books) |
| LRCLIB | Letras sincronizadas | Ninguna |
| OMDb | Valoraciones de IMDb, Rotten Tomatoes y Metacritic | Obligatoria |

Los proveedores se ejecutan de arriba abajo y solo rellenan los campos vacíos y no bloqueados. **Probar** comprueba una clave. Una vez guardadas, las claves no se pueden volver a leer. Los proveedores que no necesitan clave están activados de forma predeterminada.

**Fuente de ilustraciones preferida** elige qué proveedor puede sustituir las ilustraciones descargadas de cada tipo. Los archivos de ilustraciones locales y las ilustraciones que hayas subido o bloqueado nunca se sustituyen.

## Reconocimiento de canciones {#song-recognition}

El **Reconocimiento de canciones** mantiene la radio, las mezclas, **Tu DJ** y **Hecho para ti** en el tipo de música adecuado. Está en **Administración → Ajustes del servidor → Metadatos → Identificación de música** y viene activado de forma predeterminada. Cada 12 horas, o cuando pulsas **Reconocer ahora**, busca las canciones en internet:

- **MusicBrainz**: los géneros y etiquetas de cada canción, por su id de grabación de MusicBrainz o, si no lo tiene, con una búsqueda estricta por artista y título. Solo mientras el proveedor MusicBrainz está activado.
- **ListenBrainz**: las etiquetas de las canciones que ya tienen un id de grabación de MusicBrainz en tu biblioteca (una canción encontrada solo con la búsqueda de MusicBrainz no recibe ninguna), además de los artistas similares. Solo mientras el proveedor MusicBrainz está activado.
- **Last.fm**: las etiquetas principales de cada canción, por artista y título. Solo cuando hay una clave de API de Last.fm en **Administración → Ajustes del servidor → Last.fm**.
- **AcoustID**: las canciones sin id de grabación de MusicBrainz se identifican antes por su sonido, solo cuando AcoustID tiene clave e **Identificar automáticamente las pistas sin etiquetas** está activado. Una canción que ya tiene etiquetas de artista y título solo recibe el id (con coincidencias de 0,9 o más) y conserva su título; las canciones sin etiquetas se identifican como antes.

Solo se envía la identidad de las canciones: huellas acústicas, ids de MusicBrainz, artista y título. Nada sobre tus usuarios, lo que escuchan o lo que les gusta.

Los géneros que muestra tu biblioteca nunca cambian y los archivos nunca se modifican: lo que se encuentra solo guía la radio, las mezclas, Tu DJ y Hecho para ti. Si editaste los géneros de una canción en **Editar metadatos**, lo que los bloquea, solo cuentan esos géneros para esa canción y se ignoran para ella las etiquetas navideñas de internet; márcala tú con **Música navideña** en el diálogo de edición.

Los contadores muestran tus pistas, cuántas están identificadas, cuántas tienen géneros propios de estos servicios, cuántos artistas están enlazados con artistas similares, cuántas de tus canciones tienen el sonido medido (*X de Y*), cuántas canciones usan un estilo aprendido del sonido y la **precisión del aprendizaje**, es decir, cuántas veces acertó con canciones que no había visto, en todas sus predicciones. Muestra *todavía no* hasta que el aprendizaje tiene suficiente de lo que aprender y con lo que comprobarse: al menos 200 canciones etiquetadas con el sonido medido, en al menos dos familias de géneros, algunas con géneros propios o en línea. No es el umbral del 85 % de más abajo, que se juzga solo con las predicciones seguras, así que un aprendizaje fiable puede mostrar un número menor. Al desactivar **Reconocer canciones en internet** se detienen todas estas búsquedas. La tarea **Identificar pistas sin etiquetar** y la identificación tras cada escaneo solo siguen a **Identificar automáticamente las pistas sin etiquetas**, no a este interruptor.

**Sonido y estilos aprendidos.** La tarea **Analizar música para el modo DJ** (cada 6 horas) también mide cómo suena cada canción y, a partir de ello, da un estilo a las canciones que no tienen ningún género: ni propio, ni de su álbum o artista, ni en línea. Tras una actualización mide tus canciones existentes en segundo plano, unos pocos miles por ejecución, así que una biblioteca grande necesita varias ejecuciones. Todo ocurre en tu servidor y no se envía nada a ningún sitio. Los géneros que pones tú o tus etiquetas nunca cambian: un estilo aprendido nunca sustituye ni supera los géneros propios de la canción, los de su álbum o artista (editados o no) ni sus etiquetas en línea; solo rellena el hueco. El aprendizaje también puede reconocer canciones navideñas por su sonido, pero solo cuando se ha demostrado preciso con canciones que no había visto (sus predicciones seguras aciertan al menos el 85 % de las veces, en al menos 50 canciones), solo en canciones sin género y nunca en contra del ajuste **Música navideña** de la canción o de su álbum.

## Corregir una coincidencia errónea {#fixing-a-wrong-match}

1. Abre el título y elige **Editar metadatos → Corregir coincidencia…** (solo administradores).
2. Busca en el proveedor y elige la entrada correcta.
3. {{product}} descarta la coincidencia anterior y sus ilustraciones descargadas, y vuelve a obtenerlo todo. Los campos bloqueados y tus propias ilustraciones se mantienen.

En las películas, añadir el año al nombre de la carpeta, o `[tmdbid-12345]`, evita de entrada la mayoría de las coincidencias erróneas.

## Editar a mano {#editing-by-hand}

**Editar metadatos** te permite cambiar títulos, sinopsis, fechas y más. Los campos editados quedan bloqueados para que las actualizaciones no los sobrescriban. **Subir imagen** sustituye pósteres y fondos. **Actualizar metadatos** en un título, o **Actualizar todos los metadatos** en una biblioteca (**Administración → Bibliotecas → Más**), vuelve a obtener los datos.
