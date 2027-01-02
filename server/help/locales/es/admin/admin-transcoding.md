---
title: Transcodificación por hardware y Detectar hardware
summary: Usa la GPU u otros equipos para convertir vídeo, encuentra el método adecuado con Detectar hardware y ajusta la transcodificación.
section: admin
audience: admin
keywords: transcodificación, transcoding, aceleración por hardware, hardware acceleration, otros equipos, otro pc, worker, balanceo de carga, gpu, tarjeta gráfica, intel, quick sync, qsv, vaapi, amd, nvidia, nvenc, videotoolbox, raspberry pi, detectar hardware, hevc, av1, mapeo de tonos, tone mapping, hdr, transcodificaciones simultáneas, preset, ajuste predefinido, docker, /dev/dri
related: admin-other-computers, hwaccel-problems, admin-adaptive-streaming, why-transcoding
order: 6
---

{{product}} convierte (transcodifica) el vídeo solo cuando un dispositivo no puede reproducir el original. La CPU puede hacerlo, pero una GPU es mucho más rápida y consume mucha menos energía.

## Activarla {#turning-it-on}

1. Da a {{product}} acceso a la GPU (ver más abajo).
2. Abre **Administración → Ajustes del servidor → Transcodificando** y pulsa **Detectar hardware**.
3. El servidor enumera las GPU que ve y hace una transcodificación de prueba de 2 segundos con cada método (codificación H.264, HEVC y AV1, decodificación por hardware, decodificación HEVC de 10 bits y mapeo de tonos HDR). Cada tarjeta muestra lo que funciona, con su velocidad, o el error de ffmpeg.
4. Pulsa **Usar este** en la tarjeta recomendada y luego **Guardar cambios**.

Los resultados se conservan hasta que cambia una GPU, su controlador o ffmpeg. {{product}} lo comprueba en cada arranque y cada 6 horas, y prueba solo lo que es distinto (con otro ffmpeg, todo). La comprobación cada 6 horas es la tarea programada **Detectar hardware de transcodificación** (Administración → Tareas programadas); pulsa **Ejecutar ahora** allí, o **Volver a detectar** aquí, para volver a probarlo todo cuando quieras.

## Varias GPU: modo Avanzado {#several-gpus-advanced-mode}

El modo **Básico** usa un único método por hardware para todo lo que convierte este servidor, con la CPU como alternativa. Cambia **Modo de configuración** a **Avanzado** para tener varias entradas, en el orden en que se deben probar. Una entrada es una GPU con sus propios ajustes; la misma GPU puede aparecer más de una vez con ajustes distintos, por ejemplo con un ajuste predefinido rápido para algunos usuarios o bibliotecas y uno de calidad para todo lo demás. En **Detectar hardware**, **Agregar a la lista** añade un método que funciona como entrada nueva.

Cada transcodificación nueva va a una entrada que cumple las condiciones y tiene hueco; **Balanceo de carga**, debajo de la tabla, decide a cuál:

| Por entrada | Qué hace |
|---|---|
| **Máximo de transcodificaciones** | Cuántas pueden ejecutarse a la vez en la entrada. Las entradas de la misma GPU comparten además el límite de sesiones de la GPU (NVIDIA GeForce: 12 entre todas las tarjetas del ordenador). |
| **Ajustes del codificador** | Ajustes predefinidos *Estándar*, *Más rápido*, *Mayor calidad* o *Baja latencia* para el codificador de la GPU. |
| **Decodificar en la CPU cuando esta GPU no pueda** | Cuando la GPU no puede decodificar una fuente (según Detectar hardware o tras un arranque fallido), decodifica en la CPU y sigue codificando en la GPU. Si está desactivado, esas fuentes se saltan la entrada. |
| **Si no logra iniciarse** | *Probar las siguientes entradas*, o *Detener* para que los intentos terminen ahí. |
| **Condiciones** | Usa la entrada solo para algunos códecs de salida (H.264, HEVC, AV1), para fuentes HDR o SDR, por encima o por debajo de una altura de la fuente, con o sin subtítulos incrustados, o para algunos usuarios o bibliotecas. |

**Balanceo de carga** decide qué entrada con hueco recibe una transcodificación nueva: *Automático*, *Llenar en el orden de la lista*, *Primero la menos ocupada* o *Según la proporción de cada límite*. Con *Automático*, cada película va al dispositivo que tiene más margen, según lo que {{product}} sabe de la velocidad de cada dispositivo, de su trabajo y de la red. Las tarjetas gráficas van primero. Lo que solo puede convertir este servidor sigue entonces el orden de la lista.

**Usar la CPU como alternativa** codifica en la CPU cuando ninguna entrada puede asumir una transcodificación. Con *Automático*, la CPU de este servidor también acepta una película que convierte mucho mejor que las entradas que tienen hueco. Si está desactivado, las entradas se usan igualmente, aunque estén llenas o no se cumplan sus condiciones. Pero entonces una película nueva se rechaza cuando solo otros equipos podrían aceptarla y ninguno tiene hueco. Con *Automático*, las entradas llenas tampoco se usan entonces, salvo para lo que solo convierte este servidor: una película nueva se rechaza cuando ninguna entrada de este servidor tiene hueco para ella y ningún otro equipo es lo bastante rápido. Cuando no se puede usar ninguna entrada, por ejemplo porque todas son de otros equipos y estos están apagados, la CPU de este servidor acepta la película de todos modos. Con *Automático*, en cambio, una película nueva se rechaza cuando uno de esos equipos solo está en pausa. Una película que ya se está reproduciendo nunca se rechaza. En ambos casos, una entrada llena puede aceptar durante un tiempo una más que su límite: cuando *Automática* vuelve a una calidad anterior de una película, a menudo solo puede continuarla la entrada que la creó; de lo contrario, la película se detendría y se volvería a cargar.

Las entradas recuerdan la tarjeta por su dirección PCI, así que siguen funcionando cuando cambian los nodos de render o los números de adaptador (al añadir una tarjeta o moverla a otra ranura). El panel muestra qué entrada ejecuta cada transcodificación, y la lista muestra cuántas hay en marcha en cada una.

## Otros equipos {#other-computers}

Otros ordenadores con Windows, Linux o Mac pueden convertir películas para este servidor, con o sin tarjeta gráfica, tanto en el modo Básico como en el Avanzado. Están en **Otros equipos**, en la página de transcodificación.

**Un PC con Windows:** instala allí Vibe Worker y apruébalo. [Deja que otros equipos ayuden](help:admin-other-computers) explica cada paso. Después ayuda *Automáticamente*, y en el modo Avanzado sus dispositivos se añaden solos al final de tu lista, primero las tarjetas gráficas.

**Linux, un Mac o Docker:** vincula el equipo con un comando:

1. En **Añadir otro equipo**, abre **Linux, Mac o Docker: vincular con un comando**, escribe un nombre, pulsa **Vincular** y copia el comando que aparece (la clave solo se muestra una vez).
2. En el otro equipo, instala {{product}} y ejecuta ese comando: `vibe worker --server http://your-server:port --key …`. Déjalo en marcha, por ejemplo como servicio.
3. El equipo se conecta y prueba su hardware, lo que tarda alrededor de un minuto.
4. Elige en **Usarlo** cuándo debe ayudar. En el modo Avanzado, añade también sus dispositivos a tu lista: están en la lista **GPU / método** de una entrada, con el nombre del equipo.

| **Usarlo** | Qué significa |
|---|---|
| **Automáticamente** | El equipo recibe una película siempre que sea el que mejor la convierte. |
| **Solo con el servidor ocupado** | Recibe una película solo cuando nadie más la convierte con holgura. |
| **Nunca** | No recibe películas, tampoco en el modo Avanzado, esté lo que esté en la lista. |

En el modo Básico, un equipo vinculado con un comando no recibe películas hasta que eliges una de las dos primeras opciones. En el modo Avanzado, esas dos solo se diferencian cuando **Balanceo de carga** está en *Automático*: si no, decide tu lista.

- De cada equipo, la página muestra qué está haciendo, cuántas películas a la vez puede convertir más o menos cada uno de sus dispositivos y lo rápida que es la red hasta este servidor.
- **Pausar** da un descanso a un equipo: no recibe películas nuevas hasta que pulsas **Continuar**. Las películas que pueden cambiar de equipo sin detenerse siguen en otro sitio si hay hueco; las demás terminan allí. Si {{product}} en ese equipo es demasiado antiguo para eso, actualízalo allí.
- **Máximo de transcodificaciones simultáneas** cuenta solo lo que convierte este servidor. Cuando el servidor llega a ese límite, los demás equipos todavía pueden aceptar películas.
- La red también cuenta: por una línea de 100 Mbit/s pasan unas tres películas Full HD a la vez.
- Un equipo cuya conexión se pierde tres veces en una hora recibe una película solo cuando nadie más la convierte con holgura, hasta que aguanta una hora sin cortes. Cuando decide tu lista, va detrás de todas las demás entradas con hueco.

El otro equipo lee cada película de este servidor y devuelve la versión convertida, así que no necesita carpetas compartidas ni copias de la biblioteca. La TV en directo, las fuentes remotas y los subtítulos de texto que hay que incrustar se quedan en este servidor.

Cuando la conexión con un equipo se corta un momento, la película sigue con lo que ya está listo y ese equipo continúa cuando vuelve. Si no vuelve, se encarga otro equipo o este servidor. No todas las películas pueden cambiar de ordenador a la mitad, por ejemplo muchas con sonido envolvente o en HEVC: una película así se detiene una vez un momento y se reanuda en el mismo punto. En una app de Jellyfin puede terminar con un error.

## Subtítulos incrustados {#burned-in-subtitles}

Cuando un dispositivo no puede mostrar una pista de subtítulos por sí mismo, el servidor la dibuja dentro de la imagen. Con VA-API, Quick Sync o NVIDIA, y cuando **Detectar hardware** muestra que *Subtítulos incrustados en la GPU* funciona, esto ocurre en la GPU y el vídeo nunca sale de ella, algo importante en las películas 4K. Si no, los subtítulos se dibujan en la CPU (la GPU sigue decodificando y codificando). Si la superposición en la GPU no logra iniciarse, {{product}} pasa por sí solo a la CPU para ese stream. El panel muestra *Subtítulos incrustados en la GPU* o *en la CPU*.

## Dar la GPU al servidor {#giving-the-server-the-gpu}

| Instalación | Qué hacer |
|---|---|
| **Docker, Intel o AMD** | Añade el dispositivo `/dev/dri:/dev/dri`. La imagen ya incluye los controladores. |
| **Docker, NVIDIA** | Instala el NVIDIA Container Toolkit y da la GPU al contenedor (`--gpus all`, capacidades `gpu,video`). `nvidia-smi` tiene que funcionar dentro del contenedor. |
| **Servicio de Linux** | Añade el usuario del servicio a los grupos `render` y `video` e instala el controlador VA-API. |
| **Windows** | Instala el controlador actual de la GPU. No hace falta nada más. |
| **Synology** | Asigna `/dev/dri`. Si la prueba dice *permission denied*, ejecuta `sudo chmod 666 /dev/dri/renderD128` (DSM lo restablece al arrancar; añádelo como tarea de arranque). |
| **Raspberry Pi 4** | `v4l2m2m`, solo H.264, aproximadamente un stream 1080p. La Pi 5 no tiene codificador por hardware. |

## Cuando el servidor es demasiado lento {#too-slow}

{{product}} hace lo que puede por sí solo; no hay que activar nada. Cuando una película se convierte más despacio de lo que se reproduce, las que van muy por delante le ceden sitio. Después recibe un ajuste más rápido. Si eso no basta, sigue en otro equipo que ayude y sea más rápido o, si no lo hay, recibe una imagen más pequeña. [Buffering y reproducción lenta](help:buffering#faster-setting) explica qué notan los espectadores y qué significan las notas de **Administración → Resumen**.

- Las películas empiezan con tu **Ajuste predefinido del codificador** (más abajo). Cuando el procesador no da abasto, se usa *superfast*, salvo que el tuyo ya sea igual de rápido. Con un ajuste más lento que *veryfast*, algunas películas no pueden cambiarlo mientras se reproducen, a menudo las que tienen sonido envolvente: una película así sigue como está hasta el final, y la siguiente del mismo tipo empieza con *superfast*.
- El servidor recuerda lo que ha necesitado una película. Otras del mismo tipo (mismo códec de salida, por encima de 1080p o no, HDR o no, con o sin subtítulos incrustados) empiezan con eso cuando hay en marcha al menos tantas conversiones como entonces, incluidas las de TV en directo y las descargas. Cuando una de ellas demuestra, durante al menos cinco minutos de película, que al servidor le sobra capacidad, las siguientes recuperan una imagen mayor o tu propio ajuste. Con *Automática*, el reproductor suele bajar antes la resolución por sí mismo. Entonces el servidor puede necesitar unos minutos de una película para aprender de ella, y a veces no aprende nada.
- El servidor lo olvida cuando se reinicia, cuando cambias los ajustes de transcodificación y después de una nueva prueba de hardware. Cuando {{product}} elige por sí mismo el equipo (en el modo Básico con otros equipos, o con *Automático*), un dispositivo que ha necesitado una imagen más pequeña recibe películas del tamaño mayor solo cuando ningún otro las convierte con holgura. Eso dura una semana; después se prueba allí otra vez una película en su tamaño completo.
- Cuando una película va demasiado lenta en otro ordenador, pasa a uno más rápido si lo hay; si no, su imagen se reduce también allí. Para eso hace falta un worker de una de las últimas versiones: dice si lo que va lento es su conexión o su conversión.
- Las películas que vienen de un proveedor de IPTV también reciben el ajuste más rápido, pero su imagen no se reduce cuando van lentas: una conexión lenta puede parecer una conversión lenta. El servidor no recuerda lo que ha necesitado una película así. Eso sí, esa película empieza con lo que han necesitado las demás películas del servidor, que puede ser una imagen más pequeña.

## Otros ajustes {#other-settings}

| Ajuste | Qué hace |
|---|---|
| **Habilitar transcodificación** | Si está desactivado, los dispositivos tienen que reproducir el original o un remux. |
| **Códecs de salida preferidos**, **Permitir codificación HEVC**, **Permitir codificación AV1** | Con un codificador por hardware, los dispositivos que reproducen HEVC o AV1 lo reciben a unos dos tercios de la tasa de bits de H.264. Nunca se codifican en la CPU. |
| **Máximo de transcodificaciones simultáneas** | Cuántas convierte este servidor a la vez. Lo que convierten [otros equipos](help:admin-transcoding#other-computers) no cuenta. Las transcodificaciones que pasen de ese número esperan o se rechazan, pero una película que ya se está reproduciendo continúa. |
| **Ajuste predefinido del codificador** | Solo codificación en la CPU: los ajustes más rápidos usan menos CPU, pero dan una imagen menos nítida. Cuando el procesador no da abasto con él, la película en curso o la siguiente del mismo tipo recibe uno más rápido (consulta [más arriba](help:admin-transcoding#too-slow)). |
| **Mapeo de tonos de HDR a SDR** y **Mapeo de tonos en la GPU cuando sea posible** | Mantiene los colores correctos en las pantallas SDR. |
| **Curva de mapeo de tonos** | Cómo se comprime el brillo HDR en SDR: BT.2390, BT.2446 Method A, Spline, SMPTE ST 2094-40 y ST 2094-10, Hable, Reinhard, Möbius, Clip, Linear o Gamma. *Automático* mantiene la curva predeterminada de cada vía. libplacebo (Vulkan) tiene todas las curvas; las vías de CPU y OpenCL tienen Hable, Reinhard, Möbius, Clip, Linear y Gamma (y BT.2390 con jellyfin-ffmpeg); VA-API y Quick Sync usan siempre la curva del controlador. Una vía que no tenga la curva elegida usa la suya predeterminada. **Curva por formato HDR** define una distinta para HDR10, HDR10+, HLG o Dolby Vision. |
| **Mapeo de tonos en vistas previas y miniaturas** | Las películas HDR tienen colores correctos en las vistas previas de la barra de progreso y en las miniaturas de los episodios, en lugar de verse grises y apagadas. Las vistas previas creadas antes se vuelven a crear en la siguiente ejecución de **Generar vistas previas de búsqueda**. |

Si una curva de mapeo de tonos elegida falla (puede que una versión antigua de libplacebo no tenga todas las curvas), {{product}} lo vuelve a intentar con la curva predeterminada. Si una transcodificación por hardware no logra iniciarse, {{product}} lo vuelve a intentar por software automáticamente y muestra *«Hardware transcoding failed, used software»* en el panel. Consulta [La transcodificación por hardware no funciona](help:hwaccel-problems).
