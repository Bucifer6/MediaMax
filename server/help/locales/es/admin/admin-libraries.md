---
title: Bibliotecas, escaneo y nombres de carpetas
summary: Añade bibliotecas, nombra las carpetas para que los títulos coincidan correctamente y controla el escaneo.
section: admin
audience: admin
keywords: biblioteca, library, agregar biblioteca, carpeta, recurso compartido de red, nas, smb, unc, unidad asignada, unidad de red, escanear, volver a escanear, nombres, nombres de archivo, películas, series, música, audiolibros, fotos, vídeos caseros, vídeos musicales, nfo, ilustraciones, extras, tráileres, ediciones, actualizar metadatos
related: admin-metadata, missing-items, admin-storage
order: 2
---

## Añadir una biblioteca {#adding-a-library}

1. **Administración → Bibliotecas → Agregar biblioteca**.
2. Elige el tipo: **Películas**, **Series de TV**, **Música**, **Audiolibros**, **Fotos**, **Vídeos caseros** o **Vídeos musicales**.
3. Ponle un nombre y añade una o varias **Carpetas**. El servidor tiene que poder leerlas (en Docker, las carpetas deben estar montadas en el contenedor).
4. Deja activado **Obtener metadatos en línea** para conseguir pósteres, sinopsis y reparto.

### Recursos compartidos de red (NAS, otro PC) {#network-shares-nas-another-pc}

En Windows, añade un recurso compartido por su ruta de red: escribe `\\nas\media\Movies` en el cuadro de la carpeta y pulsa Intro, o en
**Explorar** escríbela arriba y pulsa **Ir**. **Explorar** también muestra las unidades de red asignadas en este PC
(`Z: \\nas\media`) y las añade por su ruta de red, porque las letras de unidad pertenecen a una sola sesión de Windows.

{{product}} abre los recursos compartidos con la cuenta de Windows con la que se ejecuta:

- **App de la bandeja:** tu propia cuenta, con las contraseñas que Windows tiene guardadas para ti.
- **Servicio en segundo plano:** SYSTEM de forma predeterminada, que la mayoría de los recursos compartidos de un NAS rechazan. Vuelve a ejecutar la instalación, mantén **Como servicio en segundo
  plano** y, en la página **Cuenta de servicio**, introduce una cuenta de Windows que pueda abrir el recurso compartido en el Explorador de archivos
  (un administrador, para que Administración → Actualizaciones pueda seguir instalando actualizaciones). Inicia sesión una vez en el recurso compartido con esa cuenta y
  marca *Recordar mis credenciales*, o usa el mismo nombre de usuario y la misma contraseña en el NAS.

Cada biblioteca tiene **Escanear** (busca archivos nuevos y modificados) y, en **Más**, **Editar**, **Actualizar todos los metadatos** y **Eliminar**. Usa las flechas para cambiar el orden en la barra lateral. Eliminar una biblioteca nunca elimina tus archivos.

## Nombres de carpetas y archivos {#naming-folders-and-files}

{{product}} entiende los nombres que usan Plex, Jellyfin, Emby y Kodi.

**Películas**: una carpeta por película:

```
Movies/The Matrix (1999)/The Matrix (1999).mkv
Movies/Blade Runner (1982)/Blade Runner (1982) - Director's Cut.mkv
Movies/Heat (1995) [tmdbid-949]/Heat.mkv
```

Lo más importante es el año. `{edition-Extended}` o palabras como *Director's Cut* indican una edición. `[tmdbid-…]` o un id de IMDb (`tt0133093`) fuerzan la coincidencia.

**Series de TV**: una carpeta por serie, con las temporadas dentro:

```
TV Shows/Breaking Bad (2008)/Season 01/Breaking Bad - S01E01 - Pilot.mkv
TV Shows/Breaking Bad (2008)/Specials/Breaking Bad - S00E01.mkv
```

**Música**: `Artist/Album/01 - Track.flac`. Las etiquetas de los archivos (artista, álbum, número de pista) tienen prioridad.

**Vídeos musicales**: `Artist - Title (Year).mp4` o `Artist/Title.mp4`. Primero se usa un `.nfo` de estilo Kodi (`<musicvideo>`) con el mismo nombre que el vídeo (título, artista, álbum, año, género, sinopsis), luego las etiquetas del archivo y por último el nombre del archivo. `Name-thumb.jpg` o `Name.jpg` junto al vídeo es su imagen. Un vídeo cuyo artista (o id de artista de MusicBrainz en el `.nfo`) coincide con un artista de una biblioteca de música aparece en la página de ese artista, y una canción con el mismo artista y título ofrece **Ver el vídeo musical**. La biblioteca se puede ordenar por artista, y el Inicio puede mostrar **Vídeos musicales añadidos recientemente** (**Administración → Estudio de marca → Filas de inicio**).

**Extras**: las carpetas llamadas `Trailers`, `Featurettes`, `Behind The Scenes`, `Deleted Scenes`, `Interviews` o `Extras` junto al vídeo se muestran como extras, no como títulos independientes.

## Metadatos locales {#local-metadata}

Los archivos `.nfo`, `poster.jpg`, `folder.jpg`, `fanart.jpg`, las etiquetas incrustadas y las letras `.lrc` que estén junto a tus archivos multimedia se usan primero. Las bibliotecas con **Obtener metadatos en línea** desactivado muestran la insignia *Metadatos locales*.

Los campos de un `.nfo` tienen prioridad sobre los metadatos en línea, y los proveedores no los tocan (un campo que bloquees gana a ambos). Los NFO e imágenes añadidos después se recogen en el siguiente escaneo, o al momento con **Actualizar metadatos** en el título, que vuelve a leer su carpeta antes de conectarse.

**Sintonías y vídeos de fondo**: un `theme.mp3` (o una carpeta `theme-music` con canciones) en la carpeta de una película o serie suena en voz baja en su página, y los vídeos de una carpeta `backdrops` se reproducen sin sonido detrás. Cada espectador puede desactivarlos en **Ajustes → Pantalla**.

## Cuándo se escanea {#when-scans-happen}

- Los archivos nuevos se detectan automáticamente cuando cambia la carpeta (en los recursos compartidos de red puede hacer falta sondear: consulta **Administración → Almacenamiento y discos**).
- Se hace un escaneo completo cada **Intervalo de escaneo de bibliotecas** (**Administración → Ajustes del servidor → General**, 360 minutos de forma predeterminada).
- Pulsa **Escanear** para escanear ahora.

### «Archivos omitidos: juego de caracteres no compatible» {#files-skipped-unsupported-character-set}

Los archivos cuyo nombre no es UTF-8 válido se omiten, porque romperían los enlaces de reproducción y la detección de subtítulos. Suele pasar con archivos copiados de un PC con Windows antiguo o de un recurso compartido Samba que usaba un juego de caracteres heredado (como Windows-1252 o Shift-JIS). La biblioteca muestra cuántos se han omitido y los enumera (los caracteres ilegibles aparecen como `\xNN`); el registro del servidor incluye un aviso para cada uno. Cámbiales el nombre, por ejemplo con `convmv -f cp1252 -t utf8 -r --notest <folder>`, y después pulsa **Escanear**.

¿Falta algo o no coincide bien? Consulta [Títulos que faltan o coincidencias erróneas](help:missing-items).
