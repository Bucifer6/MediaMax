---
title: Configuración inicial
summary: Qué hace el asistente de configuración y qué configurar después.
section: admin
audience: admin
keywords: configuración, asistente, setup, wizard, instalar, primer arranque, cuenta de administrador, nombre del servidor, url pública, public url, tmdb, primeros pasos
related: admin-libraries, admin-users, admin-network
order: 1
---

La primera vez que abres un servidor nuevo, el asistente de configuración te pide:

1. **Nombre del servidor**: se muestra en todas las apps. Puedes cambiarlo más adelante en **Administración → Estudio de marca**.
2. **Crea tu cuenta de administrador**: esta cuenta gestiona el servidor, los usuarios y la marca. Usa una contraseña segura; los administradores siempre necesitan una.
3. **Añade tu primera biblioteca**: una carpeta de películas, series, música o fotos (consulta [Bibliotecas, escaneo y nombres de carpetas](help:admin-libraries)).
4. **TV en directo e IPTV**: opcional; elige **Omitir por ahora** si no lo necesitas.

Si lo abres por su dirección en tu red doméstica, no pide nada más. Si lo abres de otra forma (por su dominio a través de un proxy inverso, o desde fuera de tu red), el paso de la cuenta de administrador también pide un **código de configuración** de un solo uso: Vibe lo escribe en su registro al arrancar y lo guarda en `setup-code.txt` en su carpeta de datos hasta que el servidor esté configurado. Así nadie más puede quedarse con un servidor nuevo antes que tú.

## Próximos pasos {#next-steps}

| Haz esto | Dónde |
|---|---|
| Añade una clave de API de TMDB para pósteres, sinopsis y reparto (gratis para uso personal) | **Administración → Ajustes del servidor → General** |
| Configura la **URL pública** si la gente se va a conectar desde fuera | **Administración → Ajustes del servidor → General** |
| Decide cómo llega la gente al servidor (directamente, con tu propio proxy o con el HTTPS integrado) | **Administración → Red y HTTPS** ([guía](help:admin-network)) |
| Activa la transcodificación por hardware | **Administración → Ajustes del servidor → Transcodificando** ([guía](help:admin-transcoding)) |
| Invita a familiares y amigos | **Administración → Invitaciones** ([guía](help:admin-users)) |
| Hazlo tuyo: logotipo, colores, filas de inicio | **Administración → Estudio de marca** ([guía](help:admin-branding)) |
| Programa copias de seguridad | **Administración → Copias de seguridad** ([guía](help:admin-backups)) |

## El panel de administración {#the-admin-dashboard}

**Administración → Resumen** muestra quién está viendo algo ahora (con el método de reproducción y el motivo por el que algo se transcodifica), los recuentos de las bibliotecas, el espacio en disco y la actividad reciente. Cada stream muestra el ancho de banda que usa y la velocidad de conexión del espectador, medida por lo rápido que se descarga su vídeo, con un aviso cuando la conexión apenas es más rápida que el stream; selecciona un título para abrirlo. **Ancho de banda** muestra lo que el servidor está transmitiendo ahora, separado entre la red de casa y los espectadores remotos, con un gráfico de las últimas 24 horas (o una tabla: **Ver como tabla**). Todo está también en **Administración → Actividad y registros**.
