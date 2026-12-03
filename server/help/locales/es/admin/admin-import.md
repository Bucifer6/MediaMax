---
title: Pasarte desde Emby, Jellyfin o Plex
summary: Importa usuarios, sus permisos, historial de reproducción, puntos de reanudación, favoritos, listas de reproducción y colecciones desde Emby, Jellyfin o Plex, y envía a cada persona un enlace para establecer su contraseña.
section: admin
audience: admin
keywords: emby, jellyfin, plex, migrar, migración, importar, mover, cambiar, usuarios, vistos, historial, reanudar, favoritos, listas de reproducción, playlists, colecciones, boxsets, contraseña, clave de api, api key, token de plex, plex token, x-plex-token, asignación de rutas, path mapping, playback reporting
related: admin-users, admin-libraries, admin-backups
order: 18
---

**Administración → Importar desde otro servidor** copia lo que tus usuarios necesitan desde **Emby Server 4.x**, **Jellyfin 10.8+** o
**Plex Media Server** a {{product}}. El servidor antiguo solo se lee, nunca se modifica, así que puedes mantener ambos en marcha mientras
la gente se cambia. Elige en la parte superior de la página el servidor del que vienes; cada uno conserva sus propios ajustes.

## Antes de empezar {#before-you-start}

1. Añade tus bibliotecas a {{product}} y deja que termine el primer escaneo: los títulos que aún no están en una biblioteca de {{product}}
   no pueden recibir historial de reproducción.
2. Consigue una clave para el servidor antiguo:
   - **Emby**: *Settings → Advanced → API Keys*, crea una clave.
   - **Jellyfin**: *Dashboard → API Keys*, añade una clave.
   - **Plex**: el token del **propietario del servidor**. Inicia sesión en Plex Web como propietario, abre cualquier título, elige
     *⋯ → Get Info → View XML* y copia el valor que va después de `X-Plex-Token=` en la barra de direcciones.

## Conectar {#connect}

Introduce la dirección del servidor y la clave; después pulsa **Probar conexión** y **Guardar**. La clave (o el token) se guarda en el
servidor y no se vuelve a mostrar.

- Emby / Jellyfin: normalmente `http://192.168.1.20:8096` (algunas instalaciones de Emby necesitan `/emby` al final).
- Plex: el servidor de tu red doméstica, normalmente `http://192.168.1.20:32400`. {{product}} también pide a
  **plex.tv** (por internet) tus usuarios, las bibliotecas que compartes con ellos y sus tokens de acceso.

Si el servidor antiguo ve tus archivos multimedia en rutas distintas a las de {{product}} (otro equipo, letras de unidad de Windows, un
contenedor), añade **Asignaciones de rutas**, por ejemplo `D:\Movies` → `/mnt/d/Movies`. Se usan para emparejar archivos y
bibliotecas.

## Vista previa {#preview}

Ambas vistas previas son simulaciones: leen el servidor antiguo y no cambian nada.

- **Vista previa rápida** solo pide recuentos (vistos, puntos de reanudación, favoritos, historial, listas de reproducción por usuario). Tarda
  segundos incluso con decenas de miles de títulos y docenas de usuarios.
- **Vista previa completa** lee y empareja cada título, para que veas cuántos se encontrarán y por qué otros no.

La vista previa muestra:

- **Bibliotecas**: con qué biblioteca de {{product}} se corresponde cada biblioteca antigua, por carpeta (tras aplicar las asignaciones de rutas) o por nombre.
  Los usuarios solo reciben las bibliotecas que coinciden con una biblioteca que podían ver; *Todas las bibliotecas* sigue siendo *todas*.
- **Usuarios**: *Crear* (cuenta nueva), *Combinar datos* (ya existe una cuenta con el mismo nombre de usuario, o se importó
  antes: solo se añaden los datos de reproducción), *Actualizar* (también sobrescribe sus permisos) u *Omitir*. Desmarca a quien no
  quieras importar. Las notas bajo un nombre explican cualquier cosa que no se haya podido copiar exactamente.
- **Recuentos de coincidencias**. Los títulos se emparejan primero por id de TMDB/IMDb/TVDB (los episodios, por el id de su serie más el número de temporada y
  de episodio), después por ruta de archivo y, por último, por título y año. Algunos ejemplos sin emparejar te ayudan a corregir las asignaciones de rutas.

## Qué se copia {#what-is-copied}

| | Emby | Jellyfin | Plex |
|---|---|---|---|
| Nombre de usuario, nombre visible | ✓ | ✓ | Nombre de usuario de Plex (usuarios gestionados: su nombre) y título |
| Administrador | ✓ | ✓ | El propietario del servidor |
| Deshabilitado | ✓ | ✓ | — |
| Se muestra en la pantalla de inicio de sesión | Salvo *hidden from login screens* | Salvo *hidden* | Miembros de Plex Home |
| Streaming fuera de casa | *Allow remote connections* | *Allow remote connections* | Siempre permitido |
| Máximo de transmisiones simultáneas | *Simultaneous stream limit* | *Maximum active sessions* | Ilimitado |
| TV en directo / DVR | ✓ | ✓ | *Allow Live TV* |
| Descargas | ✓ | ✓ | *Allow downloads (sync)* |
| Clasificación máxima de contenido | Clasificación parental | Clasificación parental | Filtro de clasificación del recurso compartido; los usuarios restringidos sin filtro reciben PG |
| Acceso a bibliotecas | ✓ | ✓ | Bibliotecas compartidas (ninguna cuando plex.tv no indica cuáles) |
| Visto, número de reproducciones, última reproducción | ✓ | ✓ | ✓ (los de cada usuario) |
| Posición de reanudación | ✓ | ✓ | ✓ (usuarios con token de recurso compartido) |
| Favoritos | ✓ | ✓ | Plex no tiene |
| Historial de reproducción | Plugin Playback Reporting | Plugin Playback Reporting | Historial de visionado del servidor |
| Listas de reproducción | ✓ | ✓ | Listas de reproducción de vídeo (usuarios con token de recurso compartido) |
| Colecciones | ✓ | ✓ | ✓ |
| Metadatos e ilustraciones (opcional) | ✓ | ✓ | ✓ (los primeros géneros y miembros del reparto) |

Aquí los títulos vistos nunca se marcan como no vistos, los recuentos de reproducción solo aumentan y un punto de reanudación se omite cuando el título
ya está visto en {{product}} o tiene una posición más reciente. Los *blocked tags* de Jellyfin no se pueden copiar; los resultados lo indican.

**Metadatos e ilustraciones** copia descripciones, géneros, reparto, valoraciones, fechas de estreno, pósteres, fondos, logotipos, pósteres de
temporada e imágenes de episodios de los títulos que coinciden. Solo rellena lo que le falta a {{product}}, salvo que actives
*Reemplazar los metadatos que {{product}} ya tiene*, y nunca cambia un campo que hayas bloqueado en un título. Las ilustraciones se copian
a este servidor, así que siguen funcionando después de apagar el servidor antiguo. Para traer solo los metadatos, desmarca a todos los
usuarios antes de empezar.

### Usuarios de Plex {#plex-users}

- **Amigos** con los que compartes el servidor: {{product}} usa el token de acceso que plex.tv guarda para cada recurso compartido para leer
  las marcas de visto, puntos de reanudación y listas de reproducción de esa persona.
- **Usuarios gestionados de Plex Home** normalmente no tienen ese token. Para ellos, los títulos vistos (con la fecha) se obtienen del
  historial de visionado del servidor; los puntos de reanudación y las listas de reproducción no se pueden leer.
- Plex no tiene límites de acceso remoto ni de transmisiones por usuario, así que los usuarios importados de Plex no tienen ninguno. Las direcciones de correo de Plex
  no se guardan.

### Historial de reproducción {#play-history}

Las entradas del historial alimentan las estadísticas de tus usuarios y el *Resumen del año*. Plex las guarda en el servidor. Emby y Jellyfin solo las tienen
con el plugin **Playback Reporting**; sin él, la importación simplemente omite el historial y lo indica.

## Contraseñas y enlaces para establecerlas {#passwords-and-set-password-links}

El servidor antiguo no revela las contraseñas, así que las cuentas nuevas reciben una contraseña aleatoria que nadie conoce y un **enlace de un solo uso
para establecer la contraseña**. Tras la importación, los resultados muestran cada enlace: **Copiar enlace** por persona, **Copiar todos los enlaces**
o **Descargar CSV**. Los enlaces funcionan una sola vez y caducan pasado el número de días que hayas elegido. Trátalos como contraseñas.

Si vuelves a ejecutar la importación, se generan enlaces nuevos para quien aún no haya usado el suyo (los enlaces anteriores dejan de funcionar).
Las cuentas que ya existían conservan su contraseña. Los usuarios deshabilitados no reciben enlace.

## Volver a ejecutarla {#running-it-again}

La importación se ejecuta en segundo plano mostrando el progreso de cada paso; puedes salir de la página. Puedes ejecutarla tantas veces como
quieras sin riesgo, por ejemplo tras un escaneo de biblioteca para recoger títulos que faltaban: las cuentas no se duplican, las listas de reproducción y
colecciones se completan en lugar de copiarse dos veces, las entradas del historial no se añaden dos veces y nada de lo ya visto se
restablece nunca. Solo se ejecuta una importación a la vez. Cada ejecución queda registrada en **Administración → Actividad y registros**.
