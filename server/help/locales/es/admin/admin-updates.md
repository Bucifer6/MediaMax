---
title: Actualizar {{product}} y obtener ayuda
summary: Cómo actualizar el servidor en Docker, Windows y Linux, y cómo recopilar diagnósticos para informar de un error.
section: admin
audience: admin
keywords: actualizar, actualización, update, upgrade, versión, actualizar ahora, actualizaciones automáticas, instalar actualizaciones automáticamente, aviso de permisos, uac, buscar actualizaciones, github, docker pull, release, versión nueva, versión preliminar, pre-release, diagnóstico, registros, logs, informe de error, bug report, soporte, ayuda, zip
related: admin-backups, admin-setup
order: 17
---

Estás usando la versión **{{version}}**. La versión se muestra en **Administración → Resumen**.

## Encontrar versiones nuevas {#finding-new-versions}

{{product}} busca una versión nueva en GitHub cada 12 horas. Cuando la hay, **Administración → Resumen** muestra un aviso
y **Administración → Actualizaciones** muestra la versión nueva y sus notas de la versión. Pulsa **Comprobar ahora** para buscar al momento.
Desactiva **Buscar nuevas versiones automáticamente** en esa página para detener las comprobaciones, o activa **Incluir
versiones preliminares** para que también se te ofrezcan versiones de prueba.

## Actualizaciones automáticas (Windows) {#automatic-updates-windows}

En un servidor instalado con el programa de instalación de Windows, **Instalar actualizaciones automáticamente** (en **Administración → Actualizaciones**, activado
de forma predeterminada) instala una versión nueva por sí solo en cuanto no se está reproduciendo ni grabando nada. No hace falta que haya nadie delante del servidor
y Windows no muestra ningún aviso de permisos, tanto en modo de app en la bandeja como en modo de servicio en segundo plano. Desactívalo para instalar solo
cuando pulses **Actualizar ahora**. Si una versión no se instala, se vuelve a intentar como pronto un día después; el motivo
se muestra en **Administración → Actualizaciones**.

## Actualizar ahora (Windows) {#update-now-windows}

En un servidor instalado con el programa de instalación de Windows, pulsa **Actualizar ahora** en **Administración → Actualizaciones** (desde cualquier
navegador; no hace falta estar delante del servidor). El nuevo programa de instalación se descarga de la versión publicada en GitHub, se comprueba
con el `SHA256SUMS.txt` de esa versión y se ejecuta. El instalador detiene {{product}}, instala la versión nueva en la misma carpeta
(conservando el modo de app en la bandeja o de servicio en segundo plano y el puerto) y lo vuelve a iniciar. La reproducción se detiene uno o dos minutos,
y la página se recarga cuando el servidor vuelve.

El instalador registra una tarea programada **Vibe updater** que se ejecuta como SYSTEM y que los usuarios con sesión iniciada pueden iniciar pero no
modificar. Las actualizaciones pasan por ella, así que Windows no pide permiso. Solo instala versiones oficiales más recientes
de GitHub que coincidan con su suma de comprobación. Su descarga, su registro (`setup.log`) y su último resultado están en la carpeta `updates`
dentro de la carpeta del programa {{product}}.

- **Instalado antes de que existiera la tarea de actualización, modo de app en la bandeja:** la primera actualización todavía hace que Windows, en el servidor,
  pida permiso (elegir **No** la cancela). Esa actualización añade la tarea, y las siguientes ya no necesitan aviso.
- **Mismo caso, modo de servicio en segundo plano:** el instalador se ejecuta sin preguntar, mediante una tarea programada puntual **Vibe update**.
- **La carpeta del programa no se puede proteger, modo de app en la bandeja** (por ejemplo, en una unidad sin permisos, como exFAT): en ese PC no hay
  tarea de actualización. Allí las actualizaciones no se instalan solas, y con **Actualizar ahora** Windows pide permiso cada vez.
  Para cambiarlo, desinstala {{product}} (conserva tus datos) y vuelve a instalarlo en `Program Files`.
- Si el servidor no vuelve, consulta `updates\setup.log` en la carpeta del programa (o `Setup Log *.txt` en la
  carpeta temporal de Windows), o ejecuta a mano el programa de instalación desde la página de la versión.

Otras instalaciones no pueden sustituirse a sí mismas (una imagen de contenedor, o archivos de programa en los que solo puede escribir un administrador), así que
**Administración → Actualizaciones** muestra en su lugar los pasos siguientes.

## Antes de actualizar {#before-updating}

Haz una copia de seguridad en **Administración → Copias de seguridad** (consulta [Copias de seguridad](help:admin-backups)).

## Actualizar a mano {#updating-by-hand}

| Instalación | Cómo |
|---|---|
| **Kit de despliegue** (`install.sh`) | `sudo /opt/vibe/install.sh --upgrade` (`/opt/vibe` en instalaciones anteriores al cambio de nombre). También puede ejecutarse solo cada semana (`--auto-upgrade`). |
| **Docker Compose** | `docker compose pull && docker compose up -d` |
| **Docker** | Descarga la imagen nueva y, después, elimina y vuelve a crear el contenedor con los mismos volúmenes. |
| **NAS** (Synology, Unraid, TrueNAS…) | Actualiza el contenedor desde el gestor de contenedores o de apps del NAS. |
| **Windows** | Pulsa **Actualizar ahora** en **Administración → Actualizaciones**, o ejecuta tú mismo el nuevo `vibe-<version>-windows-x64-setup.exe`: detiene Vibe, lo actualiza en la carpeta en la que ya está y lo vuelve a iniciar. Con el zip portátil, extrae la nueva versión y vuelve a ejecutar desde ella `install-service.ps1` (sin el servicio, ciérralo y sustituye los archivos). Tus datos de `C:\ProgramData\Vibe` se conservan. |
| **Binario de Linux** | `sudo systemctl stop vibe`, elimina la carpeta `web` antigua, copia los archivos de la nueva versión sobre los antiguos y, después, `sudo systemctl start vibe`. |

La base de datos se actualiza automáticamente en el primer arranque. La app web, las apps para TV Samsung y LG y este Centro de ayuda se actualizan con el servidor. Las notas de la versión que ejecuta el servidor están al final de **Administración → Actualizaciones**.

## Descargar el diagnóstico {#downloading-diagnostics}

Cuando pidas ayuda, **Administración → Actividad y registros → Descargar diagnóstico** crea un ZIP con:

- versión, sistema operativo, CPU, memoria y espacio en disco;
- versión de ffmpeg y el último informe de **Detectar hardware**;
- lo rápido que convierten películas este servidor y otros equipos, y adónde han ido las últimas películas (sin sus títulos);
- modo de red, recuentos de las bibliotecas y resultados de las tareas programadas;
- ajustes, con **todas las contraseñas, claves de API, tokens y URL de webhooks eliminados**;
- registros recientes del servidor, sin tokens ni credenciales.

Revísalo antes de compartirlo; aún puede contener títulos de películas y nombres de espectadores (los registros dicen quién ha visto qué), nombres de bibliotecas y de equipos, rutas de carpetas y direcciones IP.
