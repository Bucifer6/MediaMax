---
title: Copias de seguridad y traslado a otro servidor
summary: Haz copias de seguridad del servidor de forma programada, restaura una copia y muévete a un equipo nuevo.
section: admin
audience: admin
keywords: copia de seguridad, backup, restaurar, programar, carpeta de datos, mover, migrar, servidor nuevo, recuperación ante desastres, configuración, config
related: admin-updates, admin-storage
order: 14
---

## Qué contiene una copia de seguridad {#what-a-backup-contains}

Una copia de seguridad es un único archivo `.tar.gz` con una copia coherente de la base de datos (usuarios, historial de reproducción, ajustes, bibliotecas) además de ilustraciones, marca, avatares, subtítulos y plugins. Tus archivos multimedia, cachés y grabaciones **no** se incluyen.

## Hacer copias de seguridad {#making-backups}

**Administración → Copias de seguridad**:

- **Hacer copia ahora**, o configura **Copias de seguridad automáticas**: **Hacer copia cada (días)** y **Conservar las más recientes** (las más antiguas se eliminan).
- **Descargar** cualquier copia para guardarla en otro sitio.

Las copias se guardan en la carpeta `backups` dentro de la carpeta de datos. Copia esa carpeta fuera del equipo con regularidad (otro disco, una tarea de instantáneas del NAS, almacenamiento en la nube): una copia en el mismo disco no sirve de nada si el disco falla.

| Instalación | Carpeta de datos |
|---|---|
| Docker / NAS | la que hayas asignado a `/config` |
| Windows | `C:\ProgramData\Vibe` |
| Servicio de Linux | `/var/lib/vibe` |

La base de datos es `vibe.db`, dentro de la carpeta de datos. Al actualizar una instalación anterior al cambio de nombre a Vibe, se mueve
`C:\ProgramData\Kinora` (o `\MediaMax`) a `C:\ProgramData\Vibe` y se renombra `mediamax.db` a `vibe.db`
automáticamente; no hace falta renombrar ni mover nada a mano. Las copias hechas antes del cambio de nombre se restauran con normalidad.

En Windows solo SYSTEM, los administradores y la cuenta con la que se ejecuta {{product}} pueden abrir la carpeta de datos:
con la aplicación de la bandeja, la cuenta de Windows que ejecutó la instalación; con el servicio en segundo plano, SYSTEM o
su cuenta de servicio. Los demás usuarios de Windows del PC no pueden leer allí la base de datos ni sus copias; usa
**Descargar** para guardar una copia en otro lugar.

## Restaurar {#restoring}

1. En **Administración → Copias de seguridad**, elige **Restaurar** en una copia, o **Restaurar desde archivo** para subir una.
2. Reinicia el servidor cuando se te pida. La restauración se aplica al arrancar, y se conserva una copia *Antes de restaurar* de lo que se ha sustituido.

## Mudarse a otro equipo {#moving-to-another-machine}

1. Haz una copia de seguridad y descárgala.
2. Instala {{product}} en el equipo nuevo y ábrelo.
3. Restaura allí la copia y reinicia.
4. Si tus archivos multimedia están en rutas distintas en el equipo nuevo, edita las carpetas de cada biblioteca en **Administración → Bibliotecas**.
