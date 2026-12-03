---
title: Proveedores de metadatos y Corregir coincidencia
summary: Configura TMDB y los demás proveedores de metadatos, elige las fuentes de ilustraciones y corrige las coincidencias erróneas.
section: admin
audience: admin
keywords: metadatos, metadata, tmdb, thetvdb, fanart.tv, theaudiodb, musicbrainz, audnexus, omdb, lrclib, open library, google books, ilustraciones, artwork, pósteres, carteles, corregir coincidencia, fix match, coincidencia errónea, editar metadatos, bloquear, actualizar metadatos, orden de episodios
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
| Audnexus, Open Library, Google Books | Audiolibros, capítulos | Ninguna (opcional para Google Books) |
| LRCLIB | Letras sincronizadas | Ninguna |
| OMDb | Valoraciones de IMDb, Rotten Tomatoes y Metacritic | Obligatoria |

Los proveedores se ejecutan de arriba abajo y solo rellenan los campos vacíos y no bloqueados. **Probar** comprueba una clave. Una vez guardadas, las claves no se pueden volver a leer. Los proveedores que no necesitan clave están activados de forma predeterminada.

**Fuente de ilustraciones preferida** elige qué proveedor puede sustituir las ilustraciones descargadas de cada tipo. Los archivos de ilustraciones locales y las ilustraciones que hayas subido o bloqueado nunca se sustituyen.

## Corregir una coincidencia errónea {#fixing-a-wrong-match}

1. Abre el título y elige **Editar metadatos → Corregir coincidencia…** (solo administradores).
2. Busca en el proveedor y elige la entrada correcta.
3. {{product}} descarta la coincidencia anterior y sus ilustraciones descargadas, y vuelve a obtenerlo todo. Los campos bloqueados y tus propias ilustraciones se mantienen.

En las películas, añadir el año al nombre de la carpeta, o `[tmdbid-12345]`, evita de entrada la mayoría de las coincidencias erróneas.

## Editar a mano {#editing-by-hand}

**Editar metadatos** te permite cambiar títulos, sinopsis, fechas y más. Los campos editados quedan bloqueados para que las actualizaciones no los sobrescriban. **Subir imagen** sustituye pósteres y fondos. **Actualizar metadatos** en un título, o **Actualizar todos los metadatos** en una biblioteca (**Administración → Bibliotecas → Más**), vuelve a obtener los datos.
