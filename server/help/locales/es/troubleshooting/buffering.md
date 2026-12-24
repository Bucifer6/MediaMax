---
title: Buffering y reproducción lenta
summary: Qué probar cuando los vídeos se paran para cargar, tardan en empezar o se ven borrosos.
section: troubleshooting
audience: everyone
keywords: buffering, búfer, cargando, carga, rueda, lento, tirones, se para, pausas, retraso, lag, borroso, baja calidad, wifi, ancho de banda, error de reproducción
related: streaming-quality, why-transcoding, remote-connection
order: 2
---

## Soluciones rápidas {#quick-fixes}

1. **Usa la calidad Automática.** En el menú de calidad del reproductor elige **Automática**, o ponla como predeterminada en **Ajustes → Reproducción → Calidad de streaming**. *Original* envía el archivo completo incluso con una conexión lenta.
2. **Comprueba tu conexión.** La causa más habitual es una wifi lejos del router. Prueba con cable, acércate o haz la prueba en otro dispositivo.
3. **Pausa un momento.** Dejar que carguen unos segundos puede ayudarte a superar un tramo complicado.
4. **Elige una calidad menor** para este vídeo, por ejemplo *720p · 4 Mbps*.

## Encuentra la causa con Estadísticas para nerds {#find-the-cause-with-stats-for-nerds}

Pulsa <kbd>I</kbd> en el reproductor:

| Línea | Qué mirar |
|---|---|
| **Red** | La velocidad medida de tu conexión. |
| **Tasa de bits** | Lo que necesita el vídeo. Si es mayor que *Red*, habrá buffering. |
| **Búfer** | Segundos cargados por adelantado. Cerca de 0 significa que está a punto de pararse. |
| **Fotogramas perdidos** | Un porcentaje alto significa que es tu dispositivo, no la red, el que no da abasto. Prueba una calidad menor u otra app o navegador. |
| **Reproducción** / **Motivo** | Una transcodificación puede provocar buffering cuando el servidor está ocupado. Consulta [¿Por qué se está transcodificando?](help:why-transcoding). |

## Solo pasa fuera de casa {#it-only-happens-away-from-home}

La velocidad de subida del servidor limita a todos los que ven desde fuera. Elige una calidad menor o pregunta a tu administrador por un límite de tasa de bits remota que se ajuste a la conexión.

## Les pasa a todos {#it-happens-to-everyone}

Si varias personas tienen buffering a la vez, puede que el servidor esté sobrecargado de transcodificaciones. Avisa a tu administrador; puede ver las sesiones activas en **Administración → Resumen**.

## Una breve espera después de un salto {#after-a-skip}

Cuando el servidor convierte el vídeo, lo que ya ha convertido sigue listo mientras lo ves. Un salto hacia atrás suele reproducirse al momento, igual que uno de hasta unos 3 minutos hacia delante. Más allá, el servidor tiene que empezar en el punto nuevo: tarda unos 2 segundos o más, y más aún cuando también convierte para otras personas.

## "El disco de transcodificación está lleno" {#segment-disk-full}

Administradores: **Administración → Resumen** lo muestra en una película cuando el disco del vídeo convertido se queda sin espacio. La película conserva lo ya convertido, se para a cargar y sigue sola en cuanto hay espacio. Si tarda demasiado, el reproductor puede mostrar un error: vuelve a reproducir la película.

- Es el disco donde está la carpeta de transcodificación: `/transcode` en Docker, `transcodes` en la carpeta de datos en los demás casos, o la carpeta indicada con `VIBE_TRANSCODE_DIR`.
- En Docker esa carpeta suele ser un disco pequeño en memoria. Dale más espacio con `size=`, en `tmpfs` de `docker-compose.yml`, o ponla en un disco de verdad.
- Una película convertida necesita espacio hasta que se cierra, también para la parte ya vista: unos 4 GB por hora a 8 Mbps. Cierra las películas que nadie esté viendo o elige una calidad menor.

## "Error de reproducción" {#playback-error}

Elige **Prueba una calidad menor** en el mensaje de error, lo que pide al servidor que convierta el vídeo. Si sigue fallando, avisa a tu administrador sobre el título (consulta [Avisar a tu administrador de un problema](help:problem-with-a-title)).
