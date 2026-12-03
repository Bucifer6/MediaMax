---
title: Títulos que faltan o coincidencias incorrectas
summary: Por qué una película, serie o álbum no aparece, o muestra un póster y una descripción incorrectos.
section: troubleshooting
audience: everyone
keywords: falta, no aparece, no lo encuentro, póster incorrecto, coincidencia incorrecta, película equivocada, metadatos, metadata, escanear, biblioteca, oculto, clasificación, faltan episodios, duplicado
related: problem-with-a-title, admin-libraries, admin-metadata
order: 7
---

## Para todos {#for-everyone}

- **Búscalo.** **Buscar** abarca todas las bibliotecas que puedes ver.
- **Puede que no tengas acceso.** Tu administrador decide qué bibliotecas ves, y una clasificación de contenido máxima oculta los títulos que la superan (y, si así se ha configurado, los títulos sin clasificación). Los perfiles infantiles también tienen un límite de clasificación.
- **Puede que aún no se haya añadido.** Los archivos nuevos aparecen tras el siguiente escaneo. Si tu servidor acepta solicitudes, puedes pedirlo en **Descubrir**.
- **¿Póster o descripción incorrectos?** [Avisa a tu administrador](help:problem-with-a-title) para que corrija la coincidencia.

## Para administradores {#for-admins}

### Un título no aparece {#a-title-doesn-t-appear}

1. Comprueba que el archivo está dentro de una de las carpetas de la biblioteca y que el servidor puede leerlo (en Docker la carpeta debe estar montada y el usuario del contenedor necesita permiso de lectura).
2. Pulsa **Escanear** en la biblioteca, en **Administración → Bibliotecas**.
3. Comprueba que el nombre sigue el patrón esperado, por ejemplo `Movies/Title (Year)/Title (Year).mkv` y `Show (Year)/Season 01/Show - S01E01.mkv`. Las carpetas llamadas `Trailers`, `Extras`, `Featurettes` o `Samples` se tratan como extras, no como títulos.
4. Busca errores de escaneo en **Administración → Actividad y registros → Registro del servidor**.

### Coincidencia incorrecta {#wrong-match}

Abre el título, elige **Editar metadatos → Corregir coincidencia…** y selecciona la entrada correcta. Para que no vuelva a pasar, añade el año al nombre de la carpeta, o `[tmdbid-12345]`.

### Episodios en el orden incorrecto {#episodes-in-the-wrong-order}

Para series que usan numeración de DVD o absoluta (habitual en el anime), activa TheTVDB en **Administración → Ajustes del servidor → Metadatos**, abre la serie, elige **Editar metadatos** y pon **Orden de episodios** en *Orden DVD* u *Orden absoluto (anime)*.

Consulta [Bibliotecas, escaneo y nombres de carpetas](help:admin-libraries) y [Proveedores de metadatos y Corregir coincidencia](help:admin-metadata).
