---
title: Buffering y reproducción lenta
summary: Qué probar cuando los vídeos se paran para cargar, tardan en empezar o se ven borrosos.
section: troubleshooting
audience: everyone
keywords: buffering, búfer, cargando, carga, rueda, lento, tirones, se para, pausas, retraso, lag, borroso, baja calidad, wifi, ancho de banda, error de reproducción, imagen más pequeña, resolución menor, servidor lento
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

Cuando el ordenador que convierte una película deja de estar disponible, algunas películas se detienen una vez un momento y se reanudan en el mismo punto.

## Cuando el servidor no da abasto: un ajuste más rápido {#faster-setting}

Cuando el servidor no puede convertir una película al ritmo al que se reproduce, intenta solucionarlo por sí solo:

1. **Las demás películas ceden sitio.** La conversión de las películas que ya van muy por delante descansa un momento, para que el servidor tenga más tiempo para la que está empezando o a punto de pararse. Se siguen reproduciendo con lo que ya está listo, y su conversión descansa como máximo 20 segundos por minuto para cada espectador que necesita ese tiempo.
2. **Un ajuste más rápido.** Si es el procesador el que convierte, la película sigue con un ajuste más rápido. La imagen queda casi igual. Si una película no puede cambiar de ajuste mientras se reproduce, la siguiente del mismo tipo empieza con el ajuste más rápido.
3. **Otro equipo.** Cuando [otros equipos](help:admin-transcoding#other-computers) ayudan a tu servidor, una película que sigue yendo demasiado lenta continúa en uno que la convierte más rápido, o vuelve al servidor desde uno que es demasiado lento. Las películas que no pueden cambiar de equipo sin detenerse se quedan donde están. Cualquier PC de casa con Windows puede hacerlo: consulta [Deja que otros equipos ayuden](help:admin-other-computers).
4. **Una imagen más pequeña**, pero solo si nada más ayuda: consulta [Una imagen más pequeña](help:buffering#smaller-picture).

Administradores: con un ajuste más rápido, **Administración → Resumen** muestra junto a la película *"Se usa un ajuste más rápido: este servidor no daba abasto"*. No tienes que hacer nada, pero la [transcodificación por hardware](help:admin-transcoding) le quita este trabajo al procesador.

## Una imagen más pequeña {#smaller-picture}

Cuando todo eso no basta, el servidor reduce la imagen: por ejemplo, 720p en lugar de 1080p, y luego 480p si hace falta, pero nunca por debajo de 360p.

- **En Chrome, Edge y navegadores parecidos**, con *Original* o una calidad que hayas elegido tú, puede pasar en mitad de la película. La imagen sigue siendo más pequeña hasta el final de la película.
- **En otros navegadores, en cualquier navegador de un iPhone o iPad, en las TV y en las apps para teléfono y TV**, la película conserva su resolución y la siguiente del mismo tipo empieza con una menor.
- **Con Automática**, el reproductor elige la resolución por sí mismo, en cualquier dispositivo. En el navegador y en las apps de TV para Samsung, LG y Hisense espera un momento cuando un ajuste más rápido está en camino. Si nada hace más rápido al servidor, baja un paso y lo dice: *"Calidad reducida a 720p porque el servidor convierte demasiado despacio"*. Vuelve a subir cuando el servidor ha demostrado que le sobra capacidad, y eso tarda unos minutos. Las apps para teléfono y las demás apps de TV no distinguen un servidor lento de una conexión lenta, así que en ellas la resolución puede cambiar antes. La siguiente película del mismo tipo suele empezar con lo que el servidor puede manejar, uses la app que uses.

Las películas del mismo tipo empiezan después con una resolución que el servidor puede manejar, y **Motivo**, en Estadísticas para nerds, lo dice: *"Empieza en 720p: este servidor no daba abasto con 1080p"*. Lo ves en el navegador y en las apps de TV para Samsung, LG y Hisense; las demás apps no lo muestran. Cuando una película demuestra que al servidor le sobra capacidad, las que vienen después vuelven a empezar con una resolución mayor.

Las películas que vienen de un proveedor de IPTV son una excepción: si una va lenta, la imagen no cambia, ni en esa película ni en las siguientes. Puede que el lento sea el proveedor, y entonces una imagen más pequeña no ayudaría.

Administradores: esto es lo que significan las notas de **Administración → Resumen**. La línea *Empieza en* solo está en el Resumen de la app web, no en el de la app para teléfono.

| Nota | Qué significa |
|---|---|
| *"Se usa un ajuste más rápido: Garage PC no daba abasto"* | El equipo que indica la nota era demasiado lento para esta película con el ajuste habitual. La película sigue con uno más rápido, aunque ahora se convierta en otro sitio. La imagen queda casi igual. |
| *"Imagen reducida a 720p: este servidor no podía convertir a 1080p al ritmo de la reproducción"* | La película sigue con una imagen más pequeña. |
| *"Imagen reducida a 720p: Garage PC no podía convertir a 1080p al ritmo de la reproducción"* | El equipo que convierte esta película era demasiado lento y ningún otro lo haría mejor. La película sigue allí con una imagen más pequeña. |
| *"Empieza en 720p: este servidor no daba abasto con 1080p"* | Una película anterior fue demasiado para el servidor en 1080p, así que esta ha empezado con una resolución menor. |
| *"Empieza en 720p: Garage PC no daba abasto con 1080p"* | Una película anterior fue demasiado para ese equipo en 1080p, así que esta ha empezado allí con una resolución menor. |
| *"El archivo se lee más despacio de lo que se reproduce: revisa el disco o el recurso compartido de red"* | El archivo de la película llega demasiado despacio. Una imagen más pequeña no ayudaría, así que la resolución no cambia. Revisa el disco, el recurso compartido de red o la unidad en la nube donde está. |
| *"4K HDR es demasiado para el procesador de este servidor: activa la aceleración por hardware"* | El procesador es demasiado lento para esta película y al servidor no le queda nada que cambiar. Hace falta una GPU, en este servidor o en otro equipo que ayude. |
| *"Movida desde Garage PC: era demasiado lento para esta película"* | Otro equipo convertía esta película, pero el equipo o su conexión iba demasiado lento. La película sigue donde se convierte más rápido. |
| *"Movida desde este servidor: era demasiado lento para esta película"* | Este servidor era demasiado lento para la película, que sigue en otro equipo que la convierte más rápido. |
| *"Movida desde Garage PC: ahora no acepta películas"* | El equipo que convertía esta película no acepta ninguna en este momento, por ejemplo porque está en pausa. La película sigue en otro equipo o en este servidor. |

Qué ayuda:

- [Transcodificación por hardware](help:admin-transcoding): una GPU convierte mucho más rápido que el procesador.
- Menos conversiones a la vez.
- Una copia 1080p junto a una película 4K: muchos dispositivos la reproducen tal cual, y entonces no hay nada que convertir (consulta [Otra copia del título](help:why-transcoding#another-copy)).

## Una breve espera después de un salto {#after-a-skip}

Cuando el servidor convierte el vídeo, lo que ya ha convertido sigue listo mientras lo ves. Un salto hacia atrás suele reproducirse al momento, igual que uno de hasta unos 3 minutos hacia delante. Más allá, el servidor tiene que empezar en el punto nuevo: tarda unos 2 segundos o más, y más aún cuando también convierte para otras personas.

## "El disco de transcodificación está lleno" {#segment-disk-full}

Administradores: **Administración → Resumen** lo muestra junto a una película cuando el disco del vídeo convertido se queda sin espacio. La película conserva lo ya convertido, se para a cargar y sigue sola en cuanto hay espacio. Si tarda demasiado, el reproductor puede mostrar un error: vuelve a reproducir la película.

- Es el disco donde está la carpeta de transcodificación: `/transcode` en Docker, `transcodes` en la carpeta de datos en los demás casos, o la carpeta indicada con `VIBE_TRANSCODE_DIR`.
- En Docker esa carpeta suele ser un disco pequeño en memoria. Dale más espacio con `size=`, en `tmpfs` de `docker-compose.yml`, o ponla en un disco de verdad.
- Una película convertida necesita espacio hasta que se cierra, también para la parte ya vista: unos 4 GB por hora a 8 Mbps. Cierra las películas que nadie esté viendo o elige una calidad menor.

## "Error de reproducción" {#playback-error}

Elige **Prueba una calidad menor** en el mensaje de error, lo que pide al servidor que convierta el vídeo. Si sigue fallando, avisa a tu administrador sobre el título (consulta [Avisar a tu administrador de un problema](help:problem-with-a-title)).
