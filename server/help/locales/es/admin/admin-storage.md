---
title: Almacenamiento y reposo de los discos
summary: Deja que los discos duros del NAS duerman mientras nadie ve nada y guarda los archivos propios del servidor en un SSD.
section: admin
audience: admin
keywords: almacenamiento, storage, discos, nas, reposo, spin down, dormir, suspensión, standby, hdparm, smartctl, franja de mantenimiento, modo respetuoso con los discos, inotify, sondeo, polling, ssd, unraid, synology, truenas
related: admin-libraries, admin-backups
order: 13
---

**Administración → Almacenamiento y discos** ayuda a que los discos duros de un NAS sigan dormidos mientras nadie ve nada.

## 1. Guarda los archivos propios de {{product}} en un SSD {#1-keep-product-s-own-files-on-an-ssd}

En la carpeta de datos (base de datos, caché de ilustraciones, miniaturas, vistas previas de búsqueda, subtítulos, copias de seguridad) y en la carpeta de transcodificación se escribe constantemente. Ponlas en un SSD o en un pool de caché, no en los discos multimedia.

- **Synology**: asigna `/config` (y la carpeta de transcodificación) a un volumen SSD.
- **Unraid**: usa `/mnt/cache/appdata/vibe` en una instalación nueva, no `/mnt/user/appdata`. Al actualizar, mantén la asignación de carpetas que ya tienes.
- **TrueNAS SCALE**: pon los datasets de configuración y de transcodificación en un pool SSD.

## 2. Detectar archivos nuevos {#2-detecting-new-files}

**Detectar archivos nuevos** está en **Automático** de forma predeterminada: las carpetas de discos locales usan notificaciones de cambios, que nunca despiertan un disco dormido; las carpetas de recursos compartidos de red (rutas `\\servidor\recurso` y montajes de red en Linux) se comprueban cada **Sondear cada (minutos)** (15 si no lo cambias, 5 como mínimo). Cada comprobación lee solo las fechas de las carpetas y analiza solo las carpetas que cambiaron, así que las películas y episodios nuevos de un recurso compartido aparecen en ese tiempo. Si los discos de tu NAS entran en reposo, un intervalo más largo (o el modo respetuoso con los discos) los deja descansar. Una carpeta de biblioteca a la que no se puede acceder cuando Vibe arranca (recurso desconectado, unidad aún sin montar) se vuelve a intentar cada pocos minutos y se analiza cuando vuelve.

## 3. Modo respetuoso con los discos {#3-disk-friendly-mode}

Activa **Usar los discos multimedia solo en la franja de mantenimiento** y configura **La franja empieza** y **La franja termina** (por ejemplo, 02:00–05:00, hora del servidor). Así, los escaneos programados, la generación de miniaturas y vistas previas, la detección de intros, el análisis del DJ y la detección de HDR esperan a la franja. La reproducción, los escaneos manuales y los escaneos provocados por cambios reales en los archivos nunca se retrasan.

**Aprovechar los discos despiertos** (activado de forma predeterminada) hace el trabajo pendiente de un disco cuando ya está girando de todos modos, por ejemplo porque alguien está viendo algo que hay en él.

## 4. Estado de los discos (Linux, opcional) {#4-disk-state-linux-optional}

**Comprobar si los discos están en reposo (Linux)** pregunta a `hdparm` o `smartctl` sin despertar la unidad. En Docker, esto necesita acceso a los dispositivos de disco. Sin estas herramientas, los discos aparecen como *Inactivo* o *Desconocido*; no se rompe nada.

La tarjeta **Bibliotecas y discos** muestra los discos de cada biblioteca y su estado (*Activa*, *Inactivo*, *En espera (dormido)* o *Desconocido*).
