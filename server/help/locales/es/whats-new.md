---
title: Novedades de {{product}} {{version}}
version: 1.0.69
---

**Vibe Worker: un segundo PC ayuda con tus películas · 1.0.69**

- **¿Las películas se paran para cargar porque el PC o el NAS en el que funciona Vibe es demasiado lento? Ahora puede ayudar otro PC de casa.** Cuando un dispositivo no puede reproducir una película tal como está, Vibe la convierte, y eso es mucho trabajo. Con el nuevo programa **Vibe Worker** puede hacerlo en su lugar un PC con Windows 10 u 11, con o sin tarjeta gráfica. No guarda ninguna copia de tus películas.
- **¿No tienes un segundo PC?** Entonces no tienes que hacer nada. Tu servidor responde ahora a los PC de casa que lo buscan.
- **Cómo añadir un PC.** En ese PC, abre Vibe en un navegador como administrador y ve a **Administración → Ajustes del servidor → Transcodificando → Otros equipos**. En **Añadir otro equipo**, descarga Vibe Worker e instálalo. Si Windows avisa de un editor desconocido, pulsa **Más información** y luego **Ejecutar de todas formas**. En la página que se abre, pulsa **Empezar** y luego **Conectar**: muestra un código. Pulsa **Aprobar** en **Administración → Resumen** si el código que aparece allí es el mismo. ¿No encuentra el servidor, como pasa a menudo con Docker? Pulsa **Escribir la dirección**. El artículo de ayuda *Deja que otros equipos ayuden* explica todos los pasos.
- **No molesta.** Lo que haces en ese PC va primero. Si quieres, ayuda solo mientras nadie usa el PC. Con batería no acepta películas nuevas, y **Pausar** le da un descanso.
- **Se actualiza con tu servidor,** cuando no está convirtiendo ninguna película. Si las actualizaciones automáticas están desactivadas, pulsa **Actualizar** junto al PC.
- **¿Tu servidor es un PC con Windows?** El instalador añade una regla al cortafuegos para que otros PC de casa puedan encontrarlo. También avisa cuando otras personas podrían cambiar la carpeta en la que está instalado Vibe, y propone una más segura.
- **La app para teléfono 1.0.56** muestra cuándo un PC pide ayudar. Allí puedes aprobarlo, y también añadir y actualizar equipos.
- **Conviene saberlo.** Con *Smart App Control* (Control inteligente de aplicaciones) activado, Windows puede rechazar Vibe Worker. Un PC en reposo no puede ayudar. Si un PC se desconecta mientras convierte una película, esta puede detenerse un momento, en un iPhone, iPad o Apple TV hasta 30 segundos. En una app de Jellyfin puede terminar con un error. ¿Ya te ayuda un PC con un comando? Sigue como antes, pero nunca uses las dos cosas a la vez en ese PC.
- **Lo que no hemos podido probar.** El servidor y Vibe Worker han funcionado siempre en el mismo ordenador, sin tarjeta gráfica, nunca en dos PC de verdad, y no hemos probado ninguna película en un teléfono ni en un televisor de verdad. Tampoco hemos probado portátiles funcionando con batería, equipos que entran en reposo o se reinician durante una actualización, ni la primera actualización real. Si algo va mal, pon **Usarlo** en *Nunca* para ese PC o desinstala Vibe Worker: entonces tu servidor convierte las películas él mismo. Y cuéntanoslo, por favor.

**Menos memoria después de iniciar sesión · 1.0.68**

- **Vibe ya no se queda con memoria después de los inicios de sesión.** Se trata de los servidores en Linux y en Docker. Cada contraseña o PIN que se comprobaba podía dejar algo de memoria ocupada hasta reiniciar el servidor, con el tiempo hasta 1 GB más o menos. Ahora casi no queda nada.
- **Una contraseña nueva o un PIN nuevo cuenta desde el primer momento.** También se rechaza un dispositivo que justo está iniciando sesión con los datos anteriores.
- **No tienes que hacer nada.** Las contraseñas, los PIN y los dispositivos con la sesión iniciada siguen como están, e iniciar sesión es igual de rápido que antes.

**Las películas van al equipo que tiene más margen · 1.0.67**

- **Esto es para casas en las que más de un equipo convierte películas.** Con un solo servidor y sin ayudantes, las películas se convierten como antes.
- **Vibe sabe lo rápido que es cada equipo.** Para ello pone a prueba todos los equipos que ayudan, con sus tarjetas gráficas y su procesador, y también la red hasta ellos. Después aprende de las películas. Una película nueva va al equipo que mejor la convierte, y a uno demasiado lento para ella solo cuando ninguno es lo bastante rápido.
- **Una película que va demasiado lenta cambia de equipo, si puede.** Cuando un equipo se queda atrás, uno más rápido sigue con la película. No todas las películas pueden cambiar de equipo a la mitad, por ejemplo muchas con sonido envolvente o en HEVC: esas se quedan donde están.
- **También funciona en el modo Básico.** Abre **Administración → Ajustes del servidor → Transcodificando** y busca **Otros equipos** (antes se llamaba *Workers remotos*). En **Usarlo**, elige cuándo debe ayudar cada equipo: *Automáticamente*, *Solo con el servidor ocupado* o *Nunca*. En el modo Básico, un equipo no recibe películas hasta que hayas elegido.
- **En el modo Avanzado decide tu lista, como antes.** Si quieres que elija Vibe, pon **Balanceo de carga** en *Automático*.
- **Pausar** da un descanso a un equipo, por ejemplo mientras alguien juega en él. No recibe películas nuevas hasta que pulsas **Continuar**.
- **Máximo de transcodificaciones simultáneas** ahora cuenta solo lo que convierte el propio servidor. Cuando ha llegado a ese límite, otros equipos todavía pueden recibir películas.
- **Actualiza también los otros equipos.** Los que tienen una versión anterior siguen ayudando, pero Vibe no puede medir lo rápidos que son y no puedes pausarlos.
- **La app para teléfono 1.0.55** muestra lo mismo: qué está haciendo cada equipo, *Usarlo* y *Pausar*.
- **Lo que no hemos podido probar.** Hemos hecho las pruebas con tres programas en un solo ordenador Linux y con una red que hicimos lenta nosotros mismos, no con tarjetas gráficas de verdad ni con dos PC de verdad. Si las películas que convierte uno de tus equipos van a tirones, pon ese equipo en *Nunca* y cuéntanoslo.

**Subtítulos enseguida después de un salto · 1.0.66**

- **Salta muy adelante y los subtítulos aparecen en pocos segundos.** Se trata de los subtítulos incluidos en una película grande que Vibe aún no ha leído hasta el final. Cuando una película así llevaba un rato reproduciéndose, Vibe buscaba líneas nuevas solo cada 10 segundos, y tras un salto podían tardar 20 segundos o más. Ahora las busca en cuanto dejas de saltar: en televisores Samsung, LG y Hisense y en el navegador. En nuestras pruebas, el primer subtítulo apareció entre 2 y 7 segundos después del salto, en lugar de entre 9 y 24.
- **La app para teléfono 1.0.54** hace lo mismo, en teléfonos y en Android TV, Fire TV y Apple TV. Allí también aparecen en pocos segundos los subtítulos que activas a mitad de la película.
- **Lo que no hemos podido probar.** Lo hemos probado en Chrome, configurado como un televisor Samsung, y no en un televisor ni en un teléfono de verdad.

**Subtítulos que aparecen enseguida · 1.0.65**

- **Los subtítulos incluidos en una película ya no tardan minutos en aparecer.** Vibe solía retenerlos hasta haber leído la película entera, y con un archivo grande en un NAS eso lleva su tiempo. Ahora cada línea aparece en cuanto Vibe la ha leído: en televisores Samsung, LG y Hisense, en el navegador y en las apps para el teléfono y la TV.
- **También al reanudar.** Cuando sigues una película por la mitad, Vibe lee primero los 20 minutos siguientes a ese punto, en lugar de todo lo anterior. En nuestra prueba, con una película que tarda 45 segundos en leerse, el primer subtítulo apareció a los 3 segundos en lugar de a los 47.
- **También al saltar muy adelante o al activar los subtítulos a mitad de la película,** en esos televisores y en el navegador. En la app del teléfono y en Android TV, Fire TV y Apple TV todavía puede tardar.
- **Lo que sigue igual.** Chromecast, Roku, DLNA, las apps de Jellyfin y el reproductor propio de Vibe en Android cargan el subtítulo de una sola vez, así que ahí sigue apareciendo solo cuando se ha leído la película. Las películas de un proveedor de IPTV se leen solo desde el principio.
- **Lo que no hemos podido probar.** Lo hemos probado en Chrome, configurado como un televisor Samsung, y no en un televisor de verdad.

**Películas que superan un corte de conexión · 1.0.64**

- **Una película sigue aunque se desconecte un worker.** Cuando se corta la conexión con otro ordenador que convierte para Vibe, ese ordenador sigue convirtiendo hasta dos minutos más, y la película se reproduce con lo que ya está listo. Si no vuelve, pasa a encargarse el siguiente equipo de tu lista. Hace falta la nueva versión en los dos lados: actualiza primero el servidor y después los workers.
- **Algunas películas se detienen una vez un momento.** No todas pueden cambiar de ordenador a la mitad, por ejemplo muchas con sonido envolvente o en HEVC. Una película así se reanuda sola en el mismo punto, con el mismo sonido y los mismos subtítulos. En un iPhone, iPad o Apple TV puede tardar hasta 30 segundos. En Android, el reproductor propio de Vibe muestra en cambio su pantalla de error: elige *Reproducir con el reproductor estándar* para seguir. En una app de Jellyfin, la película puede terminar con un error.
- **Una tarjeta gráfica que falla ya no estropea las siguientes películas.** Vibe la aparta, sigue con tus otras tarjetas o con el procesador, y vuelve a probarla por sí solo hasta que funciona. **Administración → Ajustes del servidor → Transcodificando** dice qué tarjeta es y desde cuándo.
- **La tarjeta correcta en un PC con dos.** En Windows, Vibe ya reconoce una tarjeta NVIDIA que está junto a otra tarjeta gráfica, y puede usarla. Si Vibe ya convierte con la otra tarjeta, ve a **Administración → Ajustes del servidor → Transcodificando** y, en **Detección de hardware**, pulsa **Usar este** en la tarjeta NVIDIA y luego **Guardar cambios**. Además, Vibe detecta por sí solo las tarjetas y los controladores nuevos, al arrancar y cada seis horas.
- **Hasta 12 películas a la vez en las tarjetas NVIDIA** en lugar de 8, en total para todo el PC.
- **Una red lenta ya no se confunde con un ordenador lento.** Cuando una película le llega despacio a un worker, Vibe ya no pasa a un ajuste más rápido que no serviría de nada.
- **Saltar con una conexión lenta.** En un navegador, dos saltos rápidos seguidos podían dejar la imagen parada. Ahora la película sigue a los pocos segundos.
- **Vincular un worker** requiere un administrador que haya iniciado sesión. Un script ya no puede hacerlo con una clave de API. Los workers que ya has vinculado siguen funcionando.
- **Instalación en Windows.** Cuando Vibe no está instalado en Program Files, ahora solo los administradores pueden modificar su carpeta, también en el modo aplicación de la bandeja. En una unidad sin permisos, como exFAT, eso no es posible: allí la aplicación de la bandeja ya no se actualiza sola, y **Actualizar ahora** pide permiso en el PC. Para evitarlo, desinstala Vibe (conserva tus datos) y vuelve a instalarlo en Program Files. Y si tu carpeta de datos es una unidad entera o la carpeta de usuario completa de alguien, como `C:\Users\Anna`, nunca se borra al desinstalar Vibe.
- **Lo que no hemos podido probar.** Hemos probado esto con películas creadas para las pruebas, en Chrome y en ordenadores con Linux y Windows sin tarjeta gráfica. Por eso, nada de lo relativo a las tarjetas gráficas se ha probado con una tarjeta real. Tampoco hemos probado iPhones, televisores, dispositivos Roku ni aplicaciones de Jellyfin.
- **La app para teléfono 1.0.53** muestra en su página de transcodificación qué tarjeta gráfica está apartada.

**Subtítulos y sonido que corresponden al archivo · 1.0.63**

- **Una película o un episodio que has cambiado se reproduce con las pistas que tiene ahora.** Cuando una herramienta quitaba subtítulos de un archivo, o cuando lo sustituías, Vibe seguía ofreciendo los subtítulos antiguos hasta el siguiente escaneo, y esos no cargaban. Ahora Vibe detecta el cambio al pulsar **Reproducir** y antes vuelve a leer el archivo. El sonido o el subtítulo que elegiste se encuentra de nuevo. Si ya no está, deciden tus ajustes de idioma.
- **Una película que aún se estaba copiando cuando Vibe la escaneó** se reproduce en cuanto termina la copia, sin otro escaneo.
- **Algunas cosas siguen esperando al siguiente escaneo:** DLNA y Play To, y las canciones y los vídeos musicales que hayas cambiado. Para hacerlo ya, pulsa **Escanear** junto a la biblioteca en **Administración → Bibliotecas**.
- **Reanudar una descarga o una transmisión directa funciona con todos los archivos.** Con cerca de 1 de cada 2.000 archivos volvía a empezar desde el principio.

**Las películas y series eliminadas salen de tu biblioteca al momento · 1.0.62**

- **Lo que eliminas en Radarr o Sonarr se refleja en Vibe al momento.** Cuando eliminabas una película en Radarr o una serie en Sonarr, Vibe podía fallar al recibir el aviso, y el título seguía ahí hasta el siguiente escaneo completo. Ahora Vibe revisa enseguida la carpeta de ese título y lo quita si sus archivos ya no están. Si conservaste los archivos, el título se queda.
- **Los títulos eliminados que aún aparecen** desaparecen con el siguiente escaneo completo, que se hace cada 6 horas si no lo has cambiado. Para hacerlo ya, pulsa **Escanear** junto a la biblioteca en **Administración → Bibliotecas**.

**Mejoras de seguridad · 1.0.61**

- **Correcciones tras una revisión completa del código de Vibe.** Te recomendamos actualizar. Estos son los cambios que puedes notar.
- **Subtítulos, letras y descripciones de libros junto a tus archivos.** Vibe los lee solo de las carpetas que sirve. Si un archivo es en realidad un enlace a los datos de Vibe o a archivos del sistema, se ignora.
- **Inicio de sesión.** Las solicitudes de inicio de sesión tienen un límite de tamaño. En las apps de Subsonic, las contraseñas incorrectas desde una dirección ya no te bloquean en todas partes. Una aprobación de Quick Connect que aún no se ha usado termina cuando cambias la contraseña.
- **TV en directo.** Una emisión directa respeta el horario de visualización y el límite de emisiones, y se detiene cuando acaba el horario. La dirección de la guía incluida en una lista debe ser una dirección web, y se rechazan las listas de más de 256 MB y las guías de más de 2 GB.
- **Descubrir** muestra un título como disponible solo si puedes abrirlo. Los perfiles infantiles que no pueden solicitar nada ya no tienen Descubrir.
- **Reproducir en tus dispositivos.** Solo quien está viendo algo y los administradores ven qué se reproduce en un televisor o altavoz. Los demás ven que está en uso.
- **App para teléfono 1.0.52.** Un enlace ya no puede cambiar la dirección de un servidor guardado en la app. Si tu servidor se ha mudado, añade tú la nueva dirección.

**Automática se para menos con un servidor lento · 1.0.60**

- **Automática sabe cuándo el lento es el servidor.** Cuando el servidor convertía una película un poco más despacio de lo que se reproduce, Automática culpaba a tu conexión, tiraba lo que ya estaba cargado y cambiaba de resolución una y otra vez. Ahora espera un momento cuando un ajuste más rápido está en camino. Si nada hace más rápido al servidor, baja un paso y conserva lo que ya está cargado. En nuestra prueba la imagen estuvo parada 1,3 segundos en los primeros cuatro minutos, en lugar de entre 11 y 25. Funciona en el navegador y en las apps de TV para Samsung, LG y Hisense.
- **El mensaje dice por qué.** Por ejemplo, *"Calidad reducida a 720p porque el servidor convierte demasiado despacio"*. Antes decía siempre que era la conexión.
- **La siguiente película empieza bien más a menudo.** Cuando Automática deja una resolución porque el servidor era demasiado lento, Vibe lo recuerda, y las siguientes películas del mismo tipo empiezan con lo que el servidor puede manejar, también en las apps para teléfono y TV. Una conexión lenta no cuenta.
- **Volver a subir tarda más.** Después de un paso así, Automática espera hasta que al servidor le haya sobrado capacidad durante cinco minutos de película. En un servidor que solo alcanza la mitad de la velocidad de la película, la primera sigue parada mucho tiempo; en la siguiente las pausas son mucho más cortas.

**Claves de API que se quedan en su sitio · 1.0.59**

- **Una redirección ya no se lleva la clave.** Cuando la dirección de un servicio de tus ajustes redirige a otro servidor, ese servidor ya no recibe la clave de API del servicio. Vale para Radarr, Sonarr, Lidarr, Readarr, Bazarr, Gotify, Anthropic, Gemini, ElevenLabs, OpenSubtitles, Subs.ro, Schedules Direct e IntroDB. Una dirección que solo pasa de http a https, con el mismo nombre, funciona como antes.
- **El error dice adónde lleva la dirección.** Muestra el servidor al que redirige, para que puedas introducir la dirección en la que responde directamente el servicio. Si ves este error después de actualizar, puede que ese servidor ya haya recibido la clave antes: crea una nueva en el propio servicio.
- **Plugin de ejemplo para Jellyfin, Emby y Plex.** La misma corrección está en la versión 1.0.1 de Other media servers. No forma parte de esta actualización: si instalaste ese plugin, instala la nueva versión desde el código fuente de Vibe.

**Películas que siguen aunque el servidor esté ocupado · 1.0.58**

- **Las películas se ceden el sitio.** Cuando una película empieza, salta o está a punto de pararse, descansan un momento las demás conversiones que ya van muy por delante. La película que necesita el servidor dispone de más capacidad, y las otras se siguen reproduciendo con lo que ya está listo.
- **Un ajuste más rápido para las películas que se convierten demasiado despacio.** Cuando el procesador no puede convertir una película al ritmo al que se reproduce, Vibe sigue con un ajuste más rápido, o empieza con él la siguiente del mismo tipo. La imagen queda casi igual y no tienes que activar nada.
- **Después, una imagen más pequeña.** Si eso no basta, la imagen se reduce, pero nunca por debajo de 360p. En Chrome, Edge y navegadores parecidos puede pasar en mitad de la película, con Original o una calidad que hayas elegido tú; en los demás dispositivos, la siguiente película del mismo tipo empieza con una imagen más pequeña. Con Automática, el reproductor sigue eligiendo la resolución, a menudo antes de que intervenga el servidor, y Vibe puede necesitar unos minutos de una película para aprender de ella.
- **Vibe recuerda lo que puede hacer tu servidor.** Las siguientes películas del mismo tipo empiezan con lo que ha funcionado, y Motivo, en Estadísticas para nerds, lo dice cuando eso supone una imagen más pequeña. Cuando al servidor le sobra capacidad, vuelven a empezar con una imagen mayor. Se olvida al reiniciar o al cambiar los ajustes de transcodificación.
- **Administración → Resumen dice qué va lento.** Señala la película que ha recibido un ajuste más rápido o una imagen más pequeña, un disco o una carpeta de red demasiado lentos y el 4K HDR que es demasiado para el procesador.
- **Detectar el hardware ya no frena el servidor.** Las películas se siguen reproduciendo mientras Vibe busca tarjetas gráficas, aunque una de las herramientas a las que pregunta no responda.
- **App del teléfono 1.0.51.** Administración → Resumen muestra estas notas en tu idioma.

**Películas más fluidas y una radio que no da vueltas · 1.0.57**

- **Se reproduce otra copia en lugar de convertir.** Cuando una película tiene más de un archivo y tu dispositivo no puede reproducir el mejor tal cual, Vibe reproduce ahora una copia equivalente que sí puede: el mismo montaje, con tu idioma y tus subtítulos, y un sonido con los mismos canales. Empieza antes y al servidor apenas le cuesta. En una pantalla 4K, una copia 1080p se considera suficiente; elige 4K · 40 Mbps en el menú de calidad si quieres que se convierta el archivo 4K de todos modos.
- **Saltar ya no hace que la conversión empiece de nuevo.** Vibe guarda, mientras ves la película, las partes que ya ha convertido. Si vuelves a una de ellas, se reproduce al momento, y la conversión sigue con la primera parte que falta.
- **Las conversiones superan solas los problemas.** Si se desconecta otro ordenador que convierte para Vibe, una carpeta de red desaparece un par de minutos o se llena el disco del vídeo convertido, la película sigue en cuanto es posible. Administración → Resumen avisa cuando ese disco está lleno.
- **Las conversiones también descansan en Windows.** Cuando hay unos 3 minutos listos por delante, la conversión se pausa, como ya hacía en los demás sistemas, y tu PC descansa. A cambio, un salto de más de unos 3 minutos tarda unos 2 segundos o más, y la tarjeta gráfica y el archivo de la película siguen en uso mientras la ves.
- **La radio e Infinito ya no dan vueltas a las mismas canciones.** Los artistas se turnan ahora, así que oyes a muchos más. Cuando ya ha sonado todo lo que encaja, la música sigue con lo que oíste hace más tiempo. Y al volver a abrir el reproductor, una radio continúa cuando pulsas Reproducir.
- **Cada copia recibe su propio subtítulo.** Cuando un título tiene más de un archivo, la tarea Descargar los subtítulos que faltan busca ahora el que corresponde a cada uno y ya no vuelve a descargar el mismo.
- **La app del teléfono 1.0.50** reproduce otra copia del mismo modo, en teléfonos y en Android TV y Fire TV. Además, al saltar, un Chromecast en pausa sigue en pausa.
- **Por ahora no hay descargas nuevas para Mac.** Desde esta versión, el servidor sale para Windows, Linux y Docker; la 1.0.56 queda como la última para Mac.

**Menús legibles en la TV · 1.0.56**

- **Listas a tamaño completo en la TV.** En los televisores Samsung, LG y Hisense, Género, Año, el orden y todos los demás desplegables abren ahora una lista grande en el centro de la pantalla, situada en tu opción actual. Antes la TV los dibujaba como una franja estrecha en una esquina, con las opciones cortadas. OK elige y Atrás cierra; también funcionan el mando con puntero de LG y el teléfono como mando.
- **Las pulsaciones rápidas llegan a su sitio.** Los cuadros de diálogo aparecen ahora al instante en la TV. Una pulsación justo después de abrirse uno podía moverse por la página de detrás.

**Correcciones en las apps del teléfono y la TV · 1.0.55**

- **App del teléfono 1.0.49: menos cierres y bloqueos.** Las apps del teléfono y la TV pasan a React Native 0.88.2, que corrige varios cierres y bloqueos poco frecuentes en iPhone y Android, y la última línea de un texto que desaparecía en Android 15 y posteriores.
- **Base de Docker más nueva.** La imagen de Docker se crea sobre la última actualización de su imagen base de Node.js.

**Actualización de la app del teléfono · 1.0.54**

- **App del teléfono 1.0.48: componentes actualizados.** La navegación, las notificaciones, el almacenamiento seguro y el manejo del teclado de la app pasan a sus últimas versiones. No cambia nada en cómo usas la app, y el servidor funciona igual que antes.

**Guías de TV que se importan más rápido · 1.0.53**

- **Las guías de TV se cargan más rápido.** Vibe lee las guías XMLTV grandes varias veces más rápido que antes.
- **Acentos correctos en más guías.** Vibe respeta ahora la codificación de texto que indica el archivo de la guía, así que las guías con codificaciones antiguas como ISO-8859-1 muestran bien los acentos. Si los acentos de una guía se ven mal tras esta actualización, el archivo indica una codificación equivocada: pide a su proveedor que la corrija.

**Componentes actualizados · 1.0.52**

- **Piezas más nuevas.** El servidor web (Fastify), su gestión de archivos subidos y la navegación entre páginas del sitio web (React Router) reciben sus últimas correcciones. No cambia nada en cómo usas Vibe; las apps del teléfono y la TV siguen igual.

**Más de las apps de Jellyfin: apps para móvil, música y TV en directo · 1.0.51**

- **Las apps oficiales de Jellyfin para móvil y el sitio web de Jellyfin.** Con Administración → Apps de Jellyfin activado, Jellyfin para Android, Jellyfin Mobile para iOS y el propio sitio web de Jellyfin en /jellyfin/web ya funcionan con Vibe, junto a Android TV y Swiftfin. Vibe descarga el sitio web la primera vez que activas la función; Administración → Apps de Jellyfin muestra el progreso, y hay una forma de instalarlo desde un archivo cuando el servidor no tiene acceso a internet. Findroid, Streamyfin e Infuse también deberían funcionar.
- **Música en las apps de Jellyfin.** Álbumes, artistas, canciones, géneros y listas, con letras, Instant Mix desde la radio de Vibe y listas que puedes crear y editar. Las reproducciones cuentan una sola vez y llegan a tu historial y a Last.fm o ListenBrainz igual que en Vibe. Android Auto funciona a través de Jellyfin para Android.
- **TV en directo en las apps de Jellyfin.** Los canales en tu propio orden con favoritos, la guía y canales que se reproducen a través del uso compartido de sintonizadores de Vibe. Graba un programa o una serie entera (se convierte en una regla de grabación de Vibe) y mira tus grabaciones, agrupadas por serie.
- **Saltar intro, vistas previas al avanzar, búsqueda y sonido envolvente.** Las apps de Jellyfin tienen los botones de Vibe para saltar la intro y los créditos, miniaturas al avanzar o retroceder, búsqueda de personas y de TV en directo, filtros para cada biblioteca y paso directo del sonido envolvente cuando hay que convertir una película.
- **Las reglas de Vibe se siguen aplicando en todas partes.** El acceso a bibliotecas, los límites y las etiquetas del control parental, los horarios de visualización, los permisos de TV en directo y de grabación y los límites de reproducciones funcionan igual en las apps de Jellyfin. El nuevo artículo del Centro de ayuda «Usar las apps de Jellyfin con Vibe» explica cómo configurarlo.

**Apps de Jellyfin, etiquetas y horarios del control parental · 1.0.50**

- **Usa las apps de Jellyfin con Vibe.** Activa Administración → Apps de Jellyfin (viene desactivado) y Jellyfin para Android TV y Swiftfin pueden iniciar sesión, explorar y reproducir tus películas y series. Las cuentas inician sesión con su contraseña. Los perfiles, y las cuentas con inicio de sesión en dos pasos o inicio de sesión único, usan Quick Connect: aprueba el código en la página /link de la app web de Vibe. Los límites del control parental se aplican igual que en Vibe. Es una solución provisional para que puedas usar las apps de Jellyfin junto a las apps de Vibe; las apps oficiales de Jellyfin para móvil, y la música y la TV en directo en las apps de Jellyfin, llegarán en próximas actualizaciones.
- **Control parental por etiquetas y horario.** En Administración → Usuarios, cada usuario y perfil puede tener Etiquetas bloqueadas y Etiquetas permitidas, que se comparan con los géneros: los títulos bloqueados se ocultan y nunca se reproducen. Un Horario de visualización fija los días y las horas en que puede empezar la reproducción. Fuera de ellos se puede seguir explorando, pero no se reproduce nada.
- **Bibliotecas de vídeos musicales.** Un nuevo tipo de biblioteca, Vídeos musicales, agrupa los vídeos por artista. Las páginas de artista tienen una fila Vídeos musicales, una canción puede abrir su vídeo con Ver el vídeo musical e Inicio tiene Vídeos musicales añadidos recientemente.
- **Servidor Vibe para Mac.** Una descarga para macOS ejecuta ahora el servidor en Macs con Apple Silicon e Intel, además de Windows y Linux. Usa FFmpeg de Homebrew.
- **App móvil 1.0.47:** muestra las bibliotecas de vídeos musicales, los vídeos musicales de un artista y el vídeo de una canción. Sus pantallas de administración permiten poner etiquetas bloqueadas y permitidas y horarios de visualización a usuarios y perfiles.

**Estadísticas y quién reprodujo qué · 1.0.49**

- **Mira las canciones que les gustan a los demás.** Cada persona conserva su propia lista y ahora puede abrir las de los demás en Listas → Compartidas, con nombres como Canciones que le gustan a Ana. Solo los me gusta de su dueño la cambian.
- **Quién reprodujo qué en Actividad reciente.** Los administradores ven quién empezó a ver o escuchar qué y en qué dispositivo, por ejemplo Ana started watching The Bear · S1E1 on iPad. La música aparece una vez por persona cada media hora para no tapar lo demás.
- **Esta semana.** Administración → Resumen y Actividad tienen un resumen de Esta semana por persona: tiempo visto y escuchado, reproducciones y lo más reproducido. Una vez por semana el resumen también se añade a Actividad reciente.
- **Estadísticas como en Plex.** Administración → Estadísticas muestra las reproducciones por día separadas en música, películas, series y TV en directo, lo más visto por cada persona y las películas, series y artistas más reproducidos.
- **Radarr y Sonarr en un clic.** Administración → Radarr / Sonarr tiene Configurar webhook. Las nuevas descargas vuelven a escanear solo la carpeta de ese título, así que aparecen en segundos.
- **Límites de registros.** vibe.log rota a los 10 MB y guarda 3 copias antiguas. La tarea de limpieza borra los informes de fallos antiguos, y los registros de Docker también tienen límite.
- **App móvil 1.0.46:** tiene una pestaña Música en la barra inferior en lugar de Mi lista, que pasa a Más. También muestra en solo lectura las canciones que les gustan a los demás, abre la película, serie o episodio al tocar su imagen en el carrusel de Inicio y corrige la barra inferior que desaparecía al terminar una película, serie o TV en directo.

**Música que sigue donde la dejaste · 1.0.48**

- **App móvil 1.0.45: Reproduciendo se abre a pantalla completa.** Pon una canción, un álbum, una lista o la radio y Reproduciendo aparece a pantalla completa, también en la web. La música iniciada desde el coche o un mando sigue sonando sin abrirlo.
- **Sigue donde lo dejaste.** El reproductor de música recuerda en cada dispositivo tu cola, la canción y el punto en que ibas, durante 30 días. Vuelve a abrir la app y pulsa Reproducir para continuar.
- **Importa listas en el móvil.** Más → Importar listas trae listas de YouTube, Plex, un enlace de Deezer o YouTube o un archivo exportado, directamente en el móvil. Spotify y Tidal abren la página de importación de la web.

**Inicio de música y nuevas listas Hecho para ti · 1.0.47**

- **App móvil 1.0.44: la biblioteca de música se abre en Inicio.** Primero aparecen tus listas y después la radio: toca Fiesta, Entrenamiento, Relax u otro ambiente y empieza a sonar al momento, o abre Combinar para elegir ritmo y década. Debajo hay algunos géneros grandes, con Más géneros y Buscar un género para lo más concreto. La página de Radio aparte desaparece; el botón Radio de Reproduciendo abre Combinar, y en el coche hay una carpeta de radio por ambiente y género.
- **Descargas ordenadas por biblioteca.** Descargas tiene un botón por biblioteca (Música, Películas, Series…), las series se agrupan por programa y las listas y álbumes que descargaste antes vuelven a mostrarse completos en lugar de canciones sueltas.
- **Novedades vuelve a ser música nueva.** Ahora solo incluye canciones publicadas en los últimos 90 días, y Añadidas recientemente es su propia lista con la música añadida al servidor esta semana. La tarjeta de álbumes ahora se llama Novedades para pedir.
- **Mezclas por género y listas de éxitos en Hecho para ti.** Cada lunes: mezclas Latino, Hip Hop y Rap, Manele y Rumano, y una por cada género grande del que tengas muchas canciones. Cada viernes: Top 100 EE. UU., Reino Unido y Rumanía y Top mundial, con las canciones de tu servidor y una lista de lo que falta para pedirlo. Los administradores eligen los países en los ajustes de música.

**Una radio siempre fresca · 1.0.46**

- **La radio ya no repite las mismas canciones en el mismo orden.** Las canciones que escuchaste la última semana quedan fuera de la radio mientras haya otras que poner, y la radio elige entre las que mejor encajan en lugar de elegir siempre la misma. Cada radio, también las de género, mantiene el estilo y la energía con que empezó.
- **App móvil 1.0.43: un reproductor de música más sencillo.** El DJ, Tu DJ y Automix ahora solo están en la web. En el teléfono, las canciones se funden durante 5 segundos de forma predeterminada (desactivado o de 1 a 12 segundos en Fundido), los álbumes en orden suenan sin pausas y saltar una canción al principio cuenta en su contra en la radio.
- **La música nueva se analiza tras cada escaneo.** La música que añade cualquier escaneo de biblioteca se analiza para la radio y el DJ un minuto después, y los ajustes de música de la administración muestran cuánta música está analizada.

**Descargas sin conexión y mejoras del DJ · 1.0.45**

- **Las descargas se reproducen en modo avión (app móvil 1.0.42).** Las películas, episodios y música descargados ya no se bloquean por intros de cine, rutas caducadas tras actualizar iOS ni peticiones de red en segundo plano sin conexión. El audio convertido ahora usa archivos M4A estándar con inicio rápido y activar el modo avión cambia al instante al modo sin conexión.
- **Transiciones de DJ más precisas.** El DJ web admite ajustes armónicos de ±1–2 semitonos y ecualización de 3 bandas para despejar medios en los cambios de graves, vuelve a comprobar solapamientos tras cambios manuales y unifica el límite de tempo móvil al 6 %. El análisis v6 añade densidad por bandas ponderada por sonoridad, RMS por ventana, detección de swing de semicorcheas y secciones verificadas por recurrencia.

**Transiciones de DJ · 1.0.44**

- El DJ comprueba si las voces, los graves o los ritmos chocan durante la mezcla. Puede mover el punto de mezcla o hacer un corte rápido. El límite de tempo predeterminado es del 6 %, incluso a medio tiempo o al doble.
- El análisis de las canciones se actualiza por lotes. Actualiza la aplicación móvil o de TV a la versión 1.0.41 para repetir la comprobación cuando cambie el punto de mezcla.

**Películas y CarPlay · 1.0.43**

- En Samsung TV y en el móvil, las películas nuevas empiezan desde el principio aunque ya se hayan cargado varios minutos. Reanudar conserva tu posición. Si se guardó un salto anterior, elige empezar desde el principio una vez.
- **iOS / Android 1.0.40.** En CarPlay puedes activar el modo aleatorio y repetir todas las canciones, una o ninguna desde Ahora suena. Pulsa Más para variar la mezcla o iniciar la radio.

**Sesiones y transiciones de DJ · 1.0.42**

- **iOS / Android 1.0.39.** Abre Biblioteca → Tu DJ para reproducir sesiones como Formato libre y Fiesta exprés. Toca la tarjeta para cambiar las transiciones o pulsa Reproducir para usar la mezcla sugerida.
- El modo automático alterna fundidos y cambios incluso sin un ritmo fiable. El modo enérgico usa un cambio breve si no puede sincronizar el corte. La cabina respeta el compás previsto para los cortes rápidos.

**Descargas de música y CarPlay en la versión 1.0.41**

- **Aplicación para móviles y TV 1.0.38.** Encontrarás tus listas de música y las que han compartido contigo en Música → Listas de reproducción. En el móvil, abre una lista descargada para reproducirla en orden o al azar, o eliminarla de una vez. Se conservan las canciones de otros álbumes o listas que hayas descargado.
- **Carátulas sin conexión.** La aplicación recupera las rutas de las carátulas tras una actualización y busca las que faltan cuando se permiten las descargas. Si una lista antigua aparece como canciones sueltas, pulsa Descargar todo en la lista original para volver a agruparlas. Se reutilizan las descargas completadas.
- **CarPlay.** Inicio muestra listas, sugerencias de canciones y descargas. Durante una mezcla del DJ, Me gusta y la opción de informar de una canción dañada se aplican a la canción que escuchas en cada transición.

**Música y mezclas de DJ en la versión 1.0.40**

- **Mezclas más variadas.** En el teléfono, deja que el DJ elija la primera canción para que seleccione temas de toda la biblioteca disponible. El DJ sigue teniendo en cuenta el tempo y la tonalidad. También puedes empezar con una favorita o una canción concreta.
- **Aplicación para teléfono y TV 1.0.37.** El reproductor vuelve a buscar las descargas tras una actualización y puede reproducir la canción desde el servidor si la copia local falla y tienes conexión. La mezcla inmediata conserva la transición prevista, incluidos los cortes rápidos. Con la pantalla bloqueada, el DJ también usa las señales del reproductor de audio para sincronizar la mezcla.

**Descargas de IA que terminan en Windows en 1.0.39**

- **Beat This! y los subtítulos automáticos vuelven a descargarse.** En PCs con Windows que tienen Bitdefender o Microsoft Defender, la descarga del entorno de IA del modelo de ritmo Beat This! (y del programa whisper para subtítulos automáticos) podía fallar con «EPERM: operation not permitted». El antivirus revisa un momento los archivos nuevos justo al llegar, y Vibe se rendía en lugar de esperar. Ahora espera unos segundos y termina la descarga. Si viste el error, pulsa de nuevo Descargar ahora.

**Componentes actualizados en 1.0.38**

- **Piezas más nuevas.** La biblioteca de streaming del reproductor web (hls.js) pasa de 1.5 a 1.7, y el servidor web (Fastify) recibe sus últimas correcciones. No cambia nada en cómo usas Vibe; las apps del teléfono y la TV siguen igual.

**Música descargada que se reproduce y registros más claros en 1.0.37**

- **Las canciones descargadas se reproducen.** Una canción con la portada incluida fallaba siempre que el servidor la convertía para una descarga, así que la música descargada quedaba con error y no se reproducía. iPhone y iPad además convertían canciones sin pérdida (FLAC, WAV, AIFF) que reproducen tal cual. Ahora una canción convertida conserva solo el sonido, y con la app 1.0.36 las canciones sin pérdida se descargan tal cual.
- **Las descargas separan la música de las películas (app 1.0.36).** La pantalla Descargas tiene una sección **Música** y otra **Películas y series**. Un álbum o una lista guardados con **Descargar todo** ocupan una fila, con cuántas de sus canciones están descargadas, y al quitarlos se quitan sus canciones, salvo las que aún tiene otro álbum o lista guardados. Las canciones ya no muestran un icono de película ni una calidad de vídeo.
- **Registros que muestran los dos lados de un problema.** Las líneas del registro del servidor sobre la reproducción nombran el dispositivo con su app y versión, por ejemplo *Living room TV (androidtv 1.0.35)*. **Dispositivos** (Administración) muestra ahora la versión que ejecuta la app, no la del inicio de sesión. La app 1.0.36 del teléfono y la TV envía sus fallos de reproducción y descarga al registro del servidor, con la cuenta, el dispositivo y la versión de la app.

**TV en vivo que encuentra tu otro sintonizador en 1.0.36**

- **Un canal se reproduce desde tu otro HDHomeRun cuando el primero está lleno.** Dos HDHomeRun pueden dar al mismo canal números distintos, por ejemplo uno con antena y otro con cable. Vibe solo trataba como copias los canales con el mismo nombre y número, así que cuando todos los sintonizadores de un dispositivo estaban en uso, te lo decía, aunque el otro dispositivo tuviera sintonizadores libres. Ahora también se usa un canal con el mismo nombre en el otro dispositivo. Cuando ese dispositivo tiene dos canales con ese nombre y ninguno tiene el mismo número, Vibe no adivina. Se aplica cuando **Fuentes de TV en vivo con los mismos canales** (Ajustes del servidor) está en **Respaldo**, el valor predeterminado. Las grabaciones usan la misma regla.
- **El registro del servidor dice por qué no se probó otro sintonizador.** Cuando todos los sintonizadores están en uso y ninguna otra fuente tiene el canal, el registro da el motivo: ningún canal con ese nombre, dos, oculto, una fuente desactivada o **Separadas**.
- **Detener Vibe termina los canales que mantiene sintonizados.** Un canal sigue sintonizado unos segundos después de dejar de verlo, para que volver a él sea instantáneo. Cuando Vibe se detenía durante esos segundos, dejaba que el sistema operativo terminara ese canal. Ahora Vibe termina esos canales antes de detenerse.

**Reproducción más fluida en 1.0.35**

- **Televisión en directo, películas y episodios.** Cuando el reproductor actualiza la lista, el servidor mantiene la dirección de cada segmento de vídeo que ya aparecía en ella. Así se evitan repeticiones e interrupciones en los reproductores que comprueban esas direcciones.
- **iPhone y iPad.** Si una película o un episodio en línea se queda bloqueado durante 30 segundos sin mostrar un error, la aplicación intenta reanudar la reproducción desde la última posición. Si has puesto la reproducción en pausa, se mantiene la pausa.
- **Fire TV y Android TV.** La aplicación comprueba el avance con más frecuencia para evitar que la actualización de la lista de televisión en directo provoque una recarga innecesaria del canal.

**Comprobaciones de seguridad en 1.0.34**

- **Comprobaciones de seguridad más claras para las copias de seguridad y las listas de reproducción de vídeo.** El análisis de seguridad automático de GitHub señaló tres puntos del servidor. Ninguno se podía aprovechar. Restaurar, descargar o eliminar una copia de seguridad solo usa un archivo de la carpeta de copias de seguridad, y la lista de reproducción de un vídeo siempre se envía como lista de reproducción, nunca como página web. Ahora ambos hacen esa comprobación de una forma que el análisis reconoce. Su funcionamiento no cambia.
- **El explorador de carpetas da un error claro ante una petición extraña.** El tercer punto es el explorador de carpetas para elegir las carpetas de una biblioteca. Solo los administradores pueden abrirlo, y muestra nombres de carpetas, nunca archivos ni su contenido. Tiene que poder llegar a cualquier carpeta del servidor, así que se queda como está. Una petición de dos carpetas a la vez daba un error del servidor; ahora recibe un mensaje claro.

**TV en directo que comparte un sintonizador ocupado en 1.0.33**

- **Un canal que alguien ya está viendo se reproduce, en lugar de dar un error.** Desde la 1.0.32, cada calidad de un canal usa su propio sintonizador (o su propia conexión con el proveedor). Cuando no quedaba ninguno libre, una TV en casa podía decir que todos los sintonizadores estaban ocupados, para un canal que un teléfono fuera de casa ya estaba viendo con menos calidad. Un iPhone fuera de casa podía decir que el servidor estaba ocupado, aunque el canal ya se estaba convirtiendo para otra persona. Ahora Vibe prueba primero todas las fuentes que tienen el canal. Cuando ninguna tiene ya un sintonizador, una conexión o un conversor libre, se une a la emisión del canal que ya está en marcha con la calidad más cercana, que puede ser menor o mayor. Cuando solo los conversores están ocupados y no hay nada en marcha a lo que unirse, un reproductor que puede reproducir el canal tal como se emite lo recibe con la calidad completa. Cuando el servidor está así de ocupado, se puede superar el **límite de tasa de bits remota** o la tasa de bits máxima de una persona, para que el canal se reproduzca.
- **Bajar la calidad ya no acaba en un error.** Cuando la app bajaba la calidad de un canal tras varios cortes y no había ningún sintonizador libre, la imagen se convertía en un error. Ahora el canal sigue.
- **El catch-up conserva tu posición.** Bajar la calidad de un programa en catch-up lo volvía a empezar desde el principio. Ahora el catch-up mantiene la calidad con la que empezó.
- **Más canales de TV por internet se adaptan a tu conexión.** Un canal del proveedor que Vibe reempaqueta para la app del teléfono o de la TV ahora también se envía con una calidad que se adapta a tu conexión.
- **Un canal convertido se vuelve a conectar tras un corte.** Cuando la app pide al servidor que convierta un canal que no puede reproducir tal como se emite, un corte podía acabar en un error. Ahora se vuelve a conectar, como con los demás canales.
- Volver a conectar un canal convertido requiere la nueva app del teléfono y de la TV. Para las demás correcciones basta con el servidor nuevo.

**TV en directo que sigue funcionando con datos móviles en 1.0.32**

- **La TV en directo se adapta a tu conexión.** Fuera de casa, la TV en directo se enviaba siempre en Full HD (8 Mbps), fuera cual fuera la conexión, así que con datos móviles se congelaba al cabo de un minuto. Las apps del teléfono y de la TV miden ahora la conexión al empezar un canal, y Vibe lo envía en 1080p, 720p, 480p o 360p según quepa, como con las películas. En casa con Wi-Fi rápido no cambia nada. Si el canal se detiene un par de veces, la app lo reinicia con menos calidad. El **límite de tasa de bits remota** (Ajustes del servidor) y la tasa de bits máxima de cada persona se aplican ahora también a la TV en directo.
- Medir la conexión requiere la nueva app del teléfono y de la TV. Para los límites basta con el servidor nuevo.

**Grabaciones que usan tu segundo sintonizador en 1.0.31**

- **Las grabaciones usan cada fuente que tiene el canal.** Cuando dos HDHomeRun tienen el mismo canal, o un HDHomeRun y un proveedor de TV por internet, una grabación solo se marca en conflicto cuando todos están ocupados. Graba desde el que tenga un sintonizador libre. Antes, con dos HDHomeRun de 2 sintonizadores cada uno, una tercera grabación a la vez no se hacía, aunque el segundo dispositivo estaba libre. Una grabación que espera para continuar conserva su sintonizador. Una grabación de menor prioridad nunca toma el sintonizador que necesita una de mayor prioridad. Se aplica cuando **Fuentes de TV en vivo con los mismos canales** (Ajustes del servidor) está en **Respaldo**, el valor predeterminado. Con **Separadas**, cada grabación usa su propia fuente, como antes.
- **Las listas de canales grandes son más rápidas.** Con dos fuentes de decenas de miles de canales, la lista de canales y el cambio a un sintonizador de reserva son mucho más rápidos.
- **Tu DJ ya no llena la memoria del servidor.** Cada recarga de un set dejaba en memoria una nueva consulta de la base de datos mientras el servidor seguía en marcha. Ahora se reutiliza una sola consulta.
- **Los servicios de información musical saben quién pregunta.** Vibe ahora indica la página de su proyecto cuando pide información a MusicBrainz, TheAudioDB, al servicio del tiempo y a Schedules Direct, como MusicBrainz pide a todas las apps. Nunca nombra tu servidor ni a ti.

**Enlaces de servidor más seguros, sets de DJ que siguen sonando y el Galaxy Fold en 1.0.30**

- **Un enlace ya no puede enviar tu sesión a otro servidor.** La app ahora lee la dirección de un servidor igual que el código de red del teléfono. Rechaza las direcciones con una barra invertida, un nombre de usuario o espacios, así que un enlace de invitación manipulado no puede conservar tu sesión guardada mientras la app habla con un servidor que se hace pasar por el tuyo, ni llegar a una dirección de internet por http sin cifrar como si estuviera en tu red doméstica.
- **Los códigos de vinculación de la TV no se pueden adivinar.** Tras 10 códigos de vinculación incorrectos desde una cuenta en 10 minutos, o 30 desde una misma dirección, Vibe deja de aceptar códigos de vinculación de ella hasta que pasan esos 10 minutos. Nadie puede iniciar sesión con su propia cuenta en una TV en espera probando códigos.
- **Las búsquedas recientes son de cada persona.** Cada servidor, cuenta y perfil del teléfono o la TV tiene su propia lista, así que un perfil infantil ya no ve las búsquedas de sus padres. Cerrar sesión en un servidor borra sus listas.
- **Los sets de DJ siguen sonando.** Un set continuo ya no se detiene tras seis canciones cuando el DJ ha tenido que ampliar el ambiente, y ninguna canción entra dos veces en la cola al empezar. La cabina ahora dice cuándo el DJ ha ampliado el ambiente o el tempo. Si el inicio falla, se conservan el set y los filtros que elegiste, y arriba se explica por qué. Las opciones Cualquiera de época y ambiente se leen bien, un set empieza igual desde su tarjeta que desde su botón de reproducir, y las tarjetas de los sets caben en Apple TV y Android TV. Empezar una película o una emisión ahora pausa la mezcla del DJ, no solo el reproductor de música.
- **Radio vuelve a decirte en tu idioma que no hay suficiente música** cuando nada de tu biblioteca encaja, en lugar de mostrar el mensaje en inglés del servidor.
- **Los ajustes de administración de la app preguntan antes de descartar cambios.** Si sales de una página de ajustes, un usuario, un perfil o una edición masiva con cambios sin guardar, ya sea con una pestaña, con Atrás o deslizando, la app pregunta primero.
- **Los avisos en iPhone** aparecen sobre el teclado y sobre los botones Guardar, y VoiceOver los lee una sola vez sin que pierdas tu sitio.
- **Galaxy Z Fold 3, 4 y 5:** el reproductor y los paneles ahora saben en qué sentido va el pliegue, así que el modo Flex pone la imagen por encima del pliegue y la postura de libro mantiene los menús a un lado. Los menús de opciones (audio, subtítulos, calidad, orden) también evitan el pliegue. Las pantallas de Galaxy Z Flip y Razr vuelven a recibir las películas convertidas para su propia pantalla, no en 4K.
- **Pantallas más fluidas.** El espacio de la barra de pestañas se mantiene cuando un reproductor se cierra sobre una serie, así que el último episodio no queda tapado. La barra de navegación lateral se queda mientras escribes en un iPad. En Ajustes, Atrás te devuelve a donde los abriste. El índice A–Z de una biblioteca ya no aparece y desaparece con el minirreproductor, y los mosaicos de la biblioteca en una fila quedan alineados. Movie Match termina un mazo cuya película se ha eliminado en lugar de quedarse cargando para siempre. La pantalla Actividad de Administración ya no muestra una fila dos veces, y guardar un usuario que otra persona ha eliminado ya no lo vuelve a crear. En una TV, una sintonía o la pantalla ambiente ya no empieza encima de una mezcla del DJ.
- Los cambios necesitan la nueva app de teléfono y TV (el cambio para el Galaxy Fold necesita la nueva app de Android). El servidor recibe el límite de códigos de vinculación y la corrección de Movie Match.

**TV en vivo que dice por qué, teléfonos que la decodifican solos y errores que siempre puedes cerrar en 1.0.29**

- **La TV en vivo dice por qué un canal no arranca.** Cuando un HDHomeRun tiene todos los sintonizadores en uso, o un canal no tiene señal, el reproductor ahora lo dice. Vibe ya no confunde el rechazo del sintonizador con un problema de la tarjeta gráfica: antes probaba la tarjeta gráfica, luego el procesador, luego el software, una y otra vez. Cuando todos los sintonizadores están ocupados, Vibe libera los que tenía preparados para nadie y lo intenta una vez más. Un canal sin señal en un HDHomeRun se prueba en el siguiente. Vibe ahora lee cuántos sintonizadores tiene un HDHomeRun.
- **Los teléfonos y Fire TV reproducen la TV en vivo por sí mismos.** Las apps le dicen al servidor qué vídeo pueden decodificar, así que el servidor envía la imagen del sintonizador tal cual y solo convierte lo que el dispositivo no puede reproducir. **Decodificar la TV en vivo en este dispositivo** (Ajustes → Reproducción → Este dispositivo) está activado en teléfonos Android y Fire TV, y desactivado en iPhone, iPad y Apple TV. Desactívalo si los canales no empiezan, se entrecortan o se ven con rayas. En el navegador de un televisor el mismo interruptor está en el modo TV. Viene desactivado en los televisores Samsung, LG y Hisense, cuyos navegadores a menudo no pueden mostrar la imagen del sintonizador tal como llega, y activado en los navegadores de Fire TV y Android TV. Los recuadros de Multivista solo se convierten cuando el navegador no puede reproducir su vídeo. Los navegadores de ordenador ahora reciben los canales MPEG-2 de un HDHomeRun convertidos desde el principio, en lugar de sonido con la imagen en negro.
- **Un error en la app siempre se puede cerrar.** La pantalla de error tiene Cerrar y una flecha para volver, legibles también en los temas claros, y el botón Atrás de Android la cierra. Reintentar empieza de cero. El reproductor, la TV en vivo, el multiview, las fotos y Wrapped tienen su propia pantalla de error con una forma de volver, así que ya no tienes que cerrar la app.
- **El DJ en teléfonos y sticks de TV suena como el estilo que elegiste.** Suave mantiene mezclas largas y delicadas. Automático mezcla en unos 8 compases, con cambios rápidos. Enérgico usa mezclas cortas, y un corte rápido en el tiempo cuando dos canciones no se pueden cuadrar. Mínimo usa fundidos cortos y sencillos. Los cambios se hacen en un tiempo, o en un compás con Suave. La pantalla del DJ empieza con tu Estilo de transición (un set elige el suyo), y Ajustes → Reproducción lo muestra aunque Automix esté apagado. La duración de las mezclas también sigue el estilo en la web.
- **Your DJ ya no bloquea el servidor.** Con bibliotecas de música grandes, empezar o ampliar un set podía bloquear todo el servidor de 3 a 6 segundos mientras reconstruía su índice de música. Ahora el índice se reconstruye en segundo plano, los sets pequeños se buscan directamente, y editar un álbum o un artista recarga solo sus canciones.
- **Menos avisos de los servicios de música.** Cuando MusicBrainz o TheAudioDB dicen que están ocupados, Vibe deja de preguntarles durante un rato y lo anota una sola vez en el registro, no una vez por artista. Esos títulos se vuelven a pedir en la siguiente pasada en lugar de contar como fallidos. El resumen de Reconocer música dice si la identificación está activada y qué servicios no respondieron. Las líneas del registro del servidor se colorean según su nivel, así que una línea informativa que menciona errores ya no sale en rojo.
- **Menos conversiones de películas en televisores.** La pantalla de 1280 × 720 del navegador de un televisor ya no le impide reproducir películas 1080p, así que Vibe las reempaqueta en lugar de convertirlas. La línea de inicio de la película en el registro nombra el dispositivo.
- La decodificación de la TV en vivo, las pantallas de error y los estilos de DJ necesitan las nuevas apps de teléfono y TV. Lo demás está en el servidor y en la app web.

**Una barra de pestañas en cada pantalla, sets de DJ y el iPhone Duo en 1.0.28**

- **La barra de pestañas se queda en todas las pantallas de la app del teléfono.** Antes desaparecía en las páginas abiertas desde una pestaña, como el modo DJ, Radio, Solicitudes o un álbum, y el minirreproductor se quedaba flotando sobre el hueco que dejaba la barra. Ahora la barra se queda, el minirreproductor va justo encima y tocar una pestaña te devuelve a ella en lugar de abrir una segunda copia. En las tabletas, la barra de navegación lateral también se queda.
- **El modo DJ tiene sets prediseñados:** Calentamiento, Hora punta, Fiesta en casa, Fiesta retro, Entrenamiento, Viaje por carretera, Domingo por la mañana, Cena con amigos, Concentración, Hora dorada, After hours y Tus favoritas, además de una Fiesta de Navidad del 1 de diciembre al 6 de enero y Nochevieja. Un set rellena la configuración y puedes cambiar lo que quieras antes de empezar. Los sets basados en un solo tipo de música solo aparecen si tu biblioteca lo tiene.
- **Elige la música por tipo, época y ambiente.** Tipos de música como Electrónica, Hip-hop y R&B o Soul, funk y disco reúnen los géneros propios de tu biblioteca, así que un solo toque elige Deep House, Techno y Drum & Bass a la vez. Las épocas van de los años 60 a los últimos tres años, además de «De los 80 a los 2000» y «Clásicos (antes de 1980)». Los botones de tempo ahora acotan de verdad la música, y los de lento y rápido también piden canciones tranquilas o animadas. Cuando nada de tu biblioteca encaja con un ambiente o un tempo, el DJ lo amplía y te lo dice en lugar de detenerse con un error.
- **La cabina del DJ** muestra sus etiquetas y números en tu idioma, pregunta antes de que Detener descarte una mezcla que no has guardado (o la guarda por ti) y usa dos columnas en las tabletas.
- **Preparada para el iPhone Duo y otros plegables.** La app ocupa toda la pantalla interior. El reproductor se reparte a ambos lados del pliegue cuando el teléfono está medio abierto, los paneles evitan el pliegue y las cuadrículas eligen sus columnas según el ancho. Plegar o desplegar el teléfono conserva tu sitio en las cuadrículas, el carrusel de Inicio, las fotos, la cola y la letra. Las páginas de álbumes, listas y pódcasts ponen la portada junto al título en pantallas bajas y anchas. Una película que empiezas con el teléfono plegado ya no se queda limitada a la calidad de la pantalla pequeña al desplegarlo.
- **Reproduciendo ahora** se desplaza y avanza por la letra con más fluidez, el corazón junto a cada canción de A continuación funciona con VoiceOver y TalkBack, Detener pregunta antes de vaciar una cola larga y arrastrar la barra de progreso ya no choca con el desplazamiento de la página. Radio explica por qué no pudo empezar en lugar de culpar siempre a tu biblioteca.
- **Más fácil de usar en todas partes.** Una revisión completa de la app ha corregido unos cien problemas. Los mosaicos de la biblioteca se leen bien en los temas claros. Los lectores de pantalla anuncian el progreso y el estado de visto en los pósteres, lo que hay en cada canal y cada dígito del PIN. Cancelar una descarga a medias, desvincular una TV, eliminar un marcador y restablecer el orden de los canales preguntan primero. Las horas siguen tu ajuste de 12 o 24 horas, y las valoraciones, tu idioma. El teclado ya no tapa los campos de comentarios, respuestas y ajustes. El botón Atrás de Android funciona en Ajustes y Descubrir. Movie Match mantiene sus botones en pantalla, y un voto que falla ya no hace que se pierda la tarjeta. En iPhone, avisos como «Añadido a la cola» aparecen un momento sobre la barra de pestañas en lugar de como una alerta que tienes que cerrar.
- **Android:** los vídeos se pausan al desconectar los auriculares y dejan paso a las llamadas y al sonido de otras apps.
- Los cambios necesitan la nueva app de teléfono y TV; el servidor no cambia, salvo por las traducciones.

**Configuración inicial y contraseñas guardadas más seguras en 1.0.27**

- **Configurar un servidor nuevo pide un código de configuración, salvo que lo abras desde tu red doméstica.** Abierta con la dirección del servidor en tu red doméstica, la configuración funciona como antes. Abierta de otra forma (tu dominio o desde internet), el paso de la cuenta de administrador pide un código de configuración de un solo uso. El instalador lo muestra al terminar, y Vibe lo escribe en su registro y en `setup-code.txt` en su carpeta de datos. Cinco códigos incorrectos bloquean esa dirección 15 minutos. Nadie que llegue primero a un servidor nuevo puede quedárselo, ni siquiera con una página web que apunte su propio nombre a tu servidor.
- **Una sesión robada ya no puede añadir una contraseña, un PIN ni la verificación en dos pasos a una cuenta que no los tiene.** Las cuentas con inicio de sesión único (single sign-on) y los perfiles de casa sin contraseña deben haber iniciado sesión en ese dispositivo en los últimos 10 minutos para añadir uno (con single sign-on, en una cuenta de single sign-on). Si no, Vibe te pide cerrar sesión y volver a iniciarla.
- **Las claves y contraseñas guardadas se quedan con la dirección para la que se guardaron.** Al cambiar la dirección de Radarr, Sonarr, Bazarr, un servicio de IA, un servicio de notificaciones, Home Assistant, el single sign-on, una fuente de Live TV, el panel de seguridad o una importación de Emby, Jellyfin o Plex, Vibe vuelve a pedir la clave o contraseña en lugar de enviar la guardada a la nueva dirección. Una ruta nueva en el mismo servidor la conserva.
- **Instalador: se puede bloquear a los visitantes por IPv6.** Con Caddy, Nginx o sin proxy, el instalador da IPv6 a la red de Vibe cuando el servidor lo tiene y Docker es 27 o posterior. Vibe ve entonces la dirección IPv6 propia de cada visitante, así que fail2ban y CrowdSec pueden bloquear a uno; antes todos llegaban desde la misma dirección de Docker y no se podía. Activarlo reinicia los contenedores una vez. `--no-ipv6` mantiene solo IPv4, y el instalador vuelve a IPv4 por sí solo si Docker no puede crear la red.
- Los cambios están en el servidor y el instalador; las apps de teléfono y TV no cambian. En un servidor ya instalado, el primer `install.sh --upgrade` (o la primera actualización automática semanal) actualiza el instalador y el siguiente activa IPv6.

**Inicios de sesión más seguros, una biblioteca que conserva su historial y listas Subsonic completas en 1.0.26**

- **Tu historial se conserva cuando mueves archivos.** Mover o renombrar música (con Picard, beets o a mano), audiolibros o episodios conserva las reproducciones, los me gusta, las listas y las correcciones de letras. Una carpeta enlazada cuya carpeta compartida responde con un error, o un escaneo de solo algunas carpetas, ya no elimina títulos ni divide una serie en dos.
- **Mejor lectura de nombres:** los episodios de anime llamados «Serie - 01» reciben su número de episodio, y un nombre como «Blade.Runner.2049.2017» encuentra la película de 2017. Ya no se pueden dar a dos bibliotecas carpetas que se solapan, lo que hacía que los escaneos movieran archivos entre ellas.
- **Inicios de sesión más seguros.** Activar la verificación en dos pasos pide tu contraseña actual, para que alguien con una sesión robada no pueda dejarte fuera. Cambiar **Admin → Red** requiere un administrador con sesión en un dispositivo, no una clave de API. Un perfil pierde los permisos de solicitudes que perdió su titular. Los inicios de sesión único (SSO) en espera ya no pueden llenar la memoria del servidor.
- **«Máximo de transcodificaciones simultáneas» cuenta todo:** películas, descargas convertidas, DLNA y Play To, y conversiones de TV en directo. Antes, el servidor podía ejecutar varias veces más conversiones de las que permitía el ajuste.
- **Grabaciones:** volver a grabar un programa después de cancelarlo ya no sobrescribe la grabación que conservaste, y una grabación que no arranca ya no detiene las demás previstas a la misma hora.
- **Las apps Subsonic ven toda tu biblioteca:** las listas de artistas, carpetas, favoritos y listas de reproducción ya no se detienen en 500. Explorar por año, Reproducidos recientemente, Más reproducidos y la búsqueda ya funcionan. Las reproducciones desde apps Subsonic cuentan en Estadísticas, Hecho para ti y Your DJ, y sus conversiones están limitadas para que una app no mantenga ocupado el servidor.
- **Los scrobbles de Last.fm ya no se pierden** cuando Last.fm no responde: se guardan y se envían más tarde. El tiempo en pausa ya no cuenta como escucha, y el número de reproducciones pasa de 1.
- **Las copias de seguridad ya no congelan el servidor** mientras se hacen, y una copia que falla a medias ya no retiene las siguientes.
- **App del teléfono:** bloquear el iPhone mientras envías a una TV ya no devuelve la reproducción al teléfono. **Vincular una TV** muestra el dispositivo y desde dónde lo pide antes de aprobar. Quitar un servidor guardado pregunta primero, dice qué borra y cierra la sesión del teléfono en él. Una descarga convertida que falla a medias ya no se guarda como película completa.
- **Web:** **Admin → Red** ya no falla cuando la dirección pública no lleva https://, los perfiles infantiles creados en **Admin → Usuarios** usan tus ajustes infantiles predeterminados, y la Calidad automática ya no deja el reproductor mostrándose en pausa tras cambiar de calidad.
- **Instalador:** la actualización automática semanal (y `install.sh --upgrade`) vuelve a funcionar; se detenía con un error en cada ejecución.
- La actualización del servidor trae las correcciones de biblioteca, inicio de sesión, transcodificación, grabaciones y música. Los cambios del teléfono necesitan la nueva app, y las apps de teléfono anteriores a 1.0.26 no pueden activar la verificación en dos pasos (la web sí).

**Detección de bibliotecas fiable y reproducción más fluida en iPhone en 1.0.25**

- **Las películas ya no desaparecen cuando una carpeta de red tarda en despertar.** Una carpeta compartida que tardaba en responder durante un escaneo podía perder sus películas, series y el historial de visionado de todos; volvían más tarde como nuevas, sin historial. Ahora no se elimina nada de una carpeta que no respondió, dejó de responder o no se pudo leer.
- **Ya no se pierden archivos nuevos en carpetas de red.** La detección automática marcaba una carpeta como revisada antes de que el escaneo la hubiera leído, así que una carpeta que se desconectaba o un reinicio a medias perdían el cambio hasta el siguiente escaneo completo. Ahora una carpeta sigue pendiente hasta que un escaneo confirma que la leyó, y un archivo que aún se estaba copiando cuando se encontró se vuelve a leer cuando termina la copia.
- **Una carpeta de red lenta ya no retrasa a las demás**, y esperar a una que no responde ya no mantiene ocupado un núcleo del procesador.
- **Escanear todas las bibliotecas avisa cuando una carpeta de red estaba desconectada.** **Administración → Tareas** muestra un error con la biblioteca y las carpetas que no pudo leer, y lo vuelve a intentar a los 30 minutos (luego a 1, 2 y 4 horas) en lugar de al día siguiente. Un escaneo ya no se queda colgado cuando una carpeta deja de responder a medias, y ya no espera horas detrás de las miniaturas o del análisis de música.
- **Modo respetuoso con los discos:** una biblioteca repartida en varios discos se escanea disco a disco, y un disco solo cuenta como hecho cuando se ha leído de verdad.
- **Se encuentra más automáticamente:** archivos en carpetas enlazadas (symlink), una carpeta de biblioteca que es un enlace a una carpeta de red, dos bibliotecas en la misma carpeta, un disco montado en una carpeta de biblioteca después de que arrancara el servidor (Linux) y series que contienen una carpeta que el servidor no puede abrir. Una carpeta en la que se escribe sin parar, como una grabación o una descarga, ya no retrasa otros archivos nuevos más de 5 minutos, y los discos que se montan bajo demanda pueden seguir dormidos cuando no se usan.
- **Se ignoran las carpetas del sistema, de papelera y de instantáneas:** lost+found, System Volume Information, las papeleras de NAS (@Recycle, #recycle) y #snapshot. Los archivos que se habían añadido desde ellas salen de la biblioteca.
- **La TV en directo ya no se congela en iPhone, iPad y Apple TV** unos segundos después de sintonizar o de que un canal se reconecte. Ahora el servidor mantiene estable la lista de reproducción de cada canal, con fragmentos de una sola duración, y un canal empieza con dos fragmentos listos. Los canales en definición estándar ya no se amplían a 1080p en el procesador, los fragmentos viejos ya no se acumulan en el disco tras una reconexión, y una calidad que el reproductor ha dejado deja de convertirse en segundos.
- **La calidad automática de la app del móvil sigue tu conexión.** Recuerda tu velocidad por separado para Wi-Fi y datos móviles, así que una película empezada con 4G al salir de casa ya no arranca con la calidad de la Wi-Fi. Si una película no deja de pararse a cargar, la app vuelve a medir y pasa a una calidad más baja donde estabas. Los teléfonos y tabletas reciben conversiones a la medida de su pantalla (1440p en vez de 4K en un iPhone), lo que ahorra datos y trabajo del servidor. Un canal en directo que no arranca se intenta una vez más convertido, como en el navegador.
- **La carga ya no se comunica como una pausa**, así que ya no dispara webhooks de pausa, automatizaciones de Home Assistant ni Trakt. Los administradores ven en los detalles de una sesión cuándo el reproductor de alguien no dejaba de pararse a cargar («Player stalled 3 times (20 s in all)»), y el registro del servidor lo anota al terminar la sesión.
- **Corregido:** desactivar los subtítulos o cambiar de pista ya no congela brevemente la app de iPhone mientras carga un vídeo.
- La actualización del servidor trae las correcciones de bibliotecas, escaneos y TV en directo. Los cambios de calidad automática, carga y tamaño según la pantalla necesitan la nueva app del móvil.

**Tu DJ, un menú en cada canción y música sin cobertura en 1.0.24**

- **Tu DJ ya no congela el servidor.** En una biblioteca de música grande, cada vez que Tu DJ pedía más canciones el servidor se detenía 4–5 segundos y pausaba las películas y la música de todos. Ahora tarda mucho menos de medio segundo.
- **La app de TV mantiene tu sesión.** En televisores LG y Samsung, cambiar de perfil o que el servidor se reiniciara tras una actualización podía devolverte a la pantalla de inicio de sesión. Ahora, si el servidor se está reiniciando, aparece **Reintentar** y sigues con la sesión iniciada. Los botones de filtro como Género y Año muestran un solo marco claro al seleccionarlos, en lugar de dos, y la barra superior queda sólida al desplazarte.
- **La TV en directo sigue pese a los cortes.** En televisores y en el navegador, un canal podía reproducirse unos segundos, pararse a cargar y volver a empezar. Tras un corte, el reproductor espera ahora a tener unos segundos de reserva, así que los siguientes pasan desapercibidos. El registro del servidor muestra ahora cada canal que se inicia, cómo llega al reproductor y un aviso cuando un canal no se puede convertir tan rápido como se reproduce.
- **Un menú en cada canción de la app del teléfono:** reproducir a continuación, agregar a la cola, agregar a una lista, iniciar radio, ir al álbum o al artista, descargar e informar de que está dañada.
- **La música sigue aunque la señal sea débil.** Mientras escuchas, el teléfono guarda por adelantado las siguientes canciones (5 por defecto, de 0 a 20 en **Ajustes → Canciones preparadas**), con Wi-Fi o datos móviles.
- **Los álbumes y listas descargados suenan sin conexión.** Tras **Descargar todo** en un álbum o una lista, aparece en **Descargas → Álbumes y listas** y se reproduce entero sin conexión.
- **Descargar con Solo Wi-Fi, o Wi-Fi y datos móviles**: una elección clara en Ajustes. Solo Wi-Fi sigue siendo la opción por defecto.
- **Las mezclas DJ en el teléfono siguen el ritmo.** Las transiciones empiezan justo en el tiempo, y una que no puede mantenerse a tiempo se convierte en un fundido corto en lugar de dos canciones descompasadas.
- **Más en CarPlay y Android Auto.** Reproduciendo ahora incluye **Dale un giro**, **Iniciar radio** e **Informar de que está dañada**. La pestaña Música añade Álbumes, Canciones, Radio de canción y Descargas, que suenan sin conexión.
- **Las canciones reproducidas desde el teléfono cuentan.** Las canciones descargadas y las preparadas se suman ahora a tu historial, a las estadísticas («Desde un archivo del teléfono»), a Last.fm, a ListenBrainz y a Tu DJ.
- **Inicios de sesión más seguros.** El token de un enlace multimedia ahora solo reproduce contenido, se envíe como se envíe, así que no puede leer ni cambiar una cuenta. El control remoto y las actualizaciones en directo solo aceptan un pase de un solo uso (las apps desde la 1.0.11 ya lo usan). La app del teléfono te pide iniciar sesión de nuevo cuando un servidor guardado aparece en otra dirección; la app de Roku ya no envía tu sesión a un servidor que solo está comprobando; y la página de inicio de Samsung, LG y Hisense llega a un servidor en internet solo por https://, salvo que escribas http://.
- **Corregido:** en el navegador, un vídeo que no cargaba una vez seguía fallando hasta recargar la página.
- La actualización del servidor trae las correcciones de Tu DJ, de la app de TV, de la TV en directo y de seguridad del servidor. Los cambios del teléfono, de Roku y de la página de inicio de Samsung, LG y Hisense necesitan la nueva versión de esas apps.

**TV en directo en iPhone, iPad y Apple TV en 1.0.23**

- **Los canales de TV de un HDHomeRun u otro sintonizador de TV se reproducen en iPhone, iPad y Apple TV.** Se quedaban cargando porque el reproductor de Apple no puede mostrar el formato de vídeo que envían los sintonizadores. Ahora el servidor lo convierte para estas apps, así que no hace falta actualizar la app. Cada canal que se ve en un dispositivo de Apple se convierte una sola vez, lo vean cuantas personas lo vean. La radio y los canales de TV por internet no cambian.

**Decisiones de seguridad y una revisión completa en 1.0.21**

- **Salir de un perfil infantil requiere a un adulto.** Un perfil infantil que cambia a un perfil sin PIN ahora pide la contraseña del titular de la cuenta. Si el titular solo inicia sesión con inicio de sesión único, pon un PIN a ese perfil.
- **Las grabaciones son para quien usa el DVR.** Solo los administradores y las personas con permiso para usar el DVR ven la TV grabada. Los perfiles infantiles de esas cuentas ven las grabaciones dentro de su clasificación.
- **Nadie más puede bloquear tu cuenta.** Las contraseñas incorrectas ahora bloquean una cuenta solo para la red de la que vienen, así que otra persona no puede impedirte iniciar sesión. Las comprobaciones de tu contraseña actual o de tu código de verificación en dos pasos se detienen tras 5 intentos fallidos.
- **Los enlaces solo abren contenido.** Un token de sesión en una dirección web ahora solo abre vídeos, música, imágenes y descargas. Otros sitios web ya no pueden usar tu cuenta desde el navegador, salvo los que un administrador añada en **Administración → Red → Otros sitios web**. Los scripts que ponen un token en la dirección para llamar a la API deben enviarlo en la cabecera Authorization.
- **Corregido:** cancelar una grabación entre dos partes borraba lo ya grabado; los ajustes de Hogar inteligente perdían lo que escribías cada pocos segundos; tocar una estrella de valoración en el móvil abría un miembro del reparto; el botón Ir del explorador de carpetas guardaba el formulario de la biblioteca que había detrás.
- **Reproductores:** el menú del temporizador, Escape, el orden aleatorio, vaciar la cola, Ver de nuevo y marcar como reproducida la última pista o parte del audiolibro funcionan como deben.
- **Administración:** las tareas y los análisis de biblioteca ya no se quedan en «Ejecutando…», Editar permisos en bloque cambia solo lo que cambias, las claves ocultas ya no se estropean al escribir junto a ellas y los errores del inicio de sesión único se muestran como mensajes.
- **Un servidor más ligero:** menos código, y Administración → Usuarios carga con 3 consultas a la base de datos en lugar de una por usuario.

**Sesiones de DJ más fluidas, notificaciones a tu elección y portadas de listas en 1.0.20**

- **Las sesiones de DJ mantienen el tempo.** Reproducir como mezcla y Tu DJ eligen la siguiente canción con un tempo cercano al actual (la mitad y el doble cuentan como cercanos), así que la sesión ya no salta de lento a rápido.
- **Las mezclas llegan en el momento justo.** Una transición empieza en el último cuarto de la canción que termina y entra en el primer cuarto de la siguiente, en una frase o una línea de 8 compases: al salir de un breakdown o un outro y no en mitad de un drop, hacia la intro o el drop de la siguiente.
- **Elige tus notificaciones** en **Ajustes → Notificaciones** (web y app): nuevos episodios de series que sigues, nuevas películas, nuevas series, nueva música, nuevos audiolibros, solicitudes y problemas notificados. La música y los audiolibros nuevos están desactivados hasta que los actives. Solo te avisamos de títulos que puedes ver o escuchar.
- **Las listas tienen portada.** Las listas sin imagen, también las importadas, reciben una portada hecha con sus primeros álbumes, su nombre y un color propio. Nunca se sustituye una portada que hayas elegido.
- **Un botón Atrás en pantallas anchas** en la barra superior de la app web.
- **La detección de ritmo funciona en la versión independiente.** El modelo «Beat This!» ahora funciona también en las descargas independientes para Windows, macOS y Linux, no solo en Docker y Node. Las apps del móvil y la TV también se benefician: sus mezclas usan el análisis de ritmo y frases del servidor.
- **OpenRouter (modelos gratuitos) vuelve a funcionar.** El preajuste usa ahora el enrutador de modelos gratuitos de OpenRouter; los proveedores que seguían con el modelo gratuito retirado Llama 3.3 se cambian solos.

**Importaciones más limpias en 1.0.19**

- **Importar desde Emby, Jellyfin o Plex ya no añade listas ni colecciones vacías**: solo se crean cuando algo de su contenido está en tus bibliotecas. Las vacías que creó una importación anterior se pueden eliminar desde la página de Listas de reproducción.

**Radio, DJ como en un club e informes de pistas dañadas en 1.0.18**

- **Radio en la app del teléfono.** Inicia una radio a partir de una canción, un álbum, un artista o toda una biblioteca de música, o elige género, estado de ánimo, ritmo y década. **Reproducción aleatoria** mezcla la biblioteca (o un solo género) con cambios de pista normales, sin mezclas de DJ.
- **Your DJ suena como una sesión de club.** Una sesión empieza en un tipo de música (EDM y dance, hip-hop y rap, latino y reguetón, manele, una década, música de club o para conducir…) y se queda ahí. **Cambiar el ritmo** pasa cada vez a otra sesión en lugar de alternar entre las mismas dos.
- **Mejores mezclas en el teléfono.** Las transiciones ya no suenan todas igual: el cambio de graves, el eco, el filtro y el fundido suenan distintos y varían de una pista a otra. **Anterior** vuelve a la canción anterior durante una mezcla en lugar de reiniciar la actual. Los iPhone ya no se entrecortan tras una mezcla larga (esto necesita la nueva versión de la app).
- **Reproduciendo en el teléfono se desplaza.** Desplázate hacia abajo para ver toda la lista A continuación, el visualizador completo o la letra. A continuación siempre empieza por la canción que suena, también con el DJ.
- **Informa de pistas dañadas con un toque** en Reproduciendo, en la app y en la web; tócalo otra vez para cancelar un informe hecho por error. Los administradores tienen la lista en **Administración → Pistas dañadas**, pueden añadir los archivos que el servidor no pudo leer y borrar del disco las pistas seleccionadas tras confirmarlo. Solo se borran archivos dentro de las carpetas de la biblioteca.

**Inicio de sesión con Plex corregido en 1.0.17**

- **Iniciar sesión con Plex vuelve a funcionar** en Importar listas e Importar mi historial. El enlace «Abrir el inicio de sesión de Plex» terminaba con «We were unable to complete this request». Ahora inicia la sesión, y también puedes escribir el código de 4 caracteres en plex.tv/link desde cualquier dispositivo.

**Listas por tipo, números del Top 10 en la app y música nueva para quien empieza en 1.0.16**

- **Las listas de reproducción se separan por tipo.** Listas de reproducción tiene pestañas para Música, Pódcasts, Audiolibros y Otros contenidos, en la web y en las apps del móvil y la TV. «Añadir a una lista» solo ofrece listas del mismo tipo, y una lista nueva toma el tipo de lo primero que añades. Las listas existentes se ordenan según lo que son la mayoría de sus elementos.
- **El Top 10 muestra sus números en las apps del móvil y la TV**, los mismos números grandes con contorno que en la web.
- **Quien empieza a escuchar recibe música nueva.** Hasta que te gusten canciones o hayas puesto unas cuantas, Hecho para ti y Tu DJ empiezan por la música añadida más recientemente al servidor y la publicada más recientemente, en lugar de esperar a un historial.

**Tus propias imágenes para más películas en 1.0.15**

- **Las carpetas de películas con un punto en el nombre** ("Guardians of the Galaxy Vol. 2 (2017)", "U.S. Marshals (1998)", "J. Edgar (2011)") ahora usan el póster, el fondo, el logotipo y el movie.nfo de esa carpeta en lugar de las imágenes de internet. El historial de reproducción se conserva. Se actualizan en el próximo análisis de la biblioteca.

**Correcciones de seguridad en 1.0.14**

- **Imágenes**: las direcciones de las imágenes ya no se pueden deducir de los nombres de archivo, así que las fotos y demás imágenes de tus carpetas no se pueden abrir adivinando. Las aplicaciones usan las nuevas direcciones por sí solas.
- **Subtítulos**: un archivo de subtítulos descargado o junto al vídeo que en realidad no es un subtítulo se rechaza en lugar de abrirse.
- **Inicio de sesión en la red doméstica**: los perfiles sin contraseña solo se ofrecen en la página del propio servidor, abierta con su dirección IP, un nombre de la red doméstica (como nas.local) o la dirección pública configurada en Ajustes. Con otros nombres se pide la contraseña. Un servidor nuevo solo se puede configurar desde su propia página.
- **Límites**: un pódcast conserva sus 5000 episodios más recientes, y la importación de tu historial desde tu propio servidor Plex, Jellyfin o Emby lee una cantidad de datos limitada.
- **Enlaces en las bibliotecas**: en Windows se bloquean los enlaces a carpetas ocultas de cuentas, recursos administrativos (C$) y rutas de dispositivo; en macOS, también los enlaces a carpetas del sistema y a ~/Library.
- **PIN**: para poner o cambiar un PIN ahora se pide tu contraseña actual, así nadie puede poner su propio PIN en una sesión abierta. Un enlace para restablecer la contraseña también borra el PIN.
- **Archivos del servidor**: en Linux y Docker la base de datos y las copias de seguridad solo las puede leer la cuenta con la que se ejecuta Vibe.
- **Instalador de Docker**: con Caddy, nginx o un túnel de Cloudflare, Vibe solo cree las direcciones de cliente que le da ese proxy, no las de cualquier contenedor de la misma red de Docker. Ejecuta el instalador con --upgrade para aplicarlo.

**Arreglos de imágenes en 1.0.12**

- **Las fotos de los artistas se completan solas**: a los artistas y álbumes sin imagen se les vuelve a buscar una, al cabo de un día y después cada vez con menos frecuencia. Las bibliotecas que se completaron antes de que llegaran las fotos de artistas de Deezer se ponen al día en los próximos días.
- **Los álbumes acreditados a varios artistas** ("J Balvin; Bad Bunny") muestran la imagen del primer artista de tu biblioteca hasta que se encuentra una propia.
- **Pósteres en Windows**: las imágenes guardadas junto a tus archivos vuelven a verse cuando las mayúsculas de la carpeta no coinciden con la ruta de la biblioteca.
- **El contenido nuevo vuelve a detectarse con la comprobación automática o programada**: un reinicio ya no hace que el servidor pase por alto lo que cambió mientras estaba apagado.

**Trae tus listas de otros servicios en 1.0.10**

- **Importa listas** de Spotify, Tidal, YouTube / YouTube Music, Deezer o Plex, o desde un archivo exportado (datos de la cuenta de Spotify, Exportify, TuneMyMusic, Soundiiz, Google Takeout, CSV, M3U, XSPF). Ve a **Listas de reproducción → Importar listas**. También puedes traer tus **canciones que te gustan**.
- **Cada canción se empareja con una de tu biblioteca.** Las que el servidor no tiene se omiten y se listan, y puedes descargar la lista. Las que no son una coincidencia segura (otra versión, solo coinciden algunos artistas) se añaden y aparecen en **Revisa estas**.
- **Importar de nuevo completa la lista**: solo se añaden las canciones nuevas en el origen, y las que quitaste no vuelven.
- **Tus inicios de sesión nunca se guardan**: MediaMax lee tus listas y olvida el inicio de sesión en 30 minutos como máximo.
- **Administradores**: los enlaces de Deezer y YouTube, Plex y los archivos funcionan sin más. Iniciar sesión con Spotify, Tidal y Google requiere una app de desarrollador gratuita para cada uno; **Admin → Ajustes del servidor → Importar listas** te guía paso a paso.

**Pósteres, imágenes y contenido nuevo en la 1.0.9**

- **Superposiciones en pósteres**: valoraciones e insignias sobre los pósteres, para cada perfil, en **Ajustes → Pantalla → Superposiciones en pósteres**, con vista previa. Activa las valoraciones y las insignias por separado.
  - **Valoraciones**: hasta cuatro fuentes en tu orden (IMDb, Rotten Tomatoes, Metacritic, TMDB, Trakt, Letterboxd y más), arriba o abajo, en barra, bloques o mínimo. Si un título no tiene la puntuación de una fuente elegida, puede mostrar la siguiente que tenga.
  - **Insignias**: NUEVO, resolución, HDR, Dolby Vision, Atmos, códec de vídeo, formato de audio, canales, clasificación por edad y edición, en el orden que elijas, en cualquier esquina y en tres tamaños.
- **Cambiar imágenes**: los **administradores** eligen el póster, fondo, logotipo o miniatura de un título entre todo lo que tienen TMDB y fanart.tv, en **Más → Cambiar imágenes**. La imagen elegida se mantiene al actualizar los metadatos.
- **Imágenes para títulos que no tienen**: los títulos sin metadatos muestran una imagen generada con su propio color. Los **administradores** pueden ejecutar **Generar las miniaturas que faltan** para crear pósteres a partir de un fotograma del vídeo. Las imágenes reales los sustituyen en cuanto se encuentran los metadatos.
- **Portadas para todas las mezclas de Hecho para ti**, Canciones que te gustan y Novedades.
- **Los metadatos que no se pudieron cargar se vuelven a pedir**: si TMDB está caído u ocupado, los títulos ya no se quedan sin metadatos para siempre. La nueva tarea **Completar metadatos que faltan** lo reintenta cada vez con menos frecuencia.
- **El contenido nuevo en unidades de red se encuentra antes**: las unidades asignadas, los recursos montados y las carpetas de WSL y Docker Desktop se revisan periódicamente (cada 15 minutos, hasta cada 5), donde la vigilancia en directo no ve los cambios. **En Windows**, los recursos compartidos también se vigilan en directo, así que el contenido nuevo aparece en un minuto.

**Canciones reconocidas por cómo suenan en 1.0.8**

- **La radio y las mezclas emparejan canciones por cómo suenan**: cada canción se mide ahora de forma mucho más rica (timbre, ritmo, armonía, voz y dinámica), y la radio, Sin fin, Reproducir como mezcla, Tu DJ y Similares la usan para encontrar canciones que de verdad suenan parecido.
- **Las canciones sin género reciben un estilo aprendido de cómo suenan**, para que acaben en el tipo de música adecuado. **Los géneros que pones tú o tus etiquetas nunca cambian**: los géneros que ves en tu biblioteca se quedan como están, y un estilo aprendido nunca sustituye los géneros propios de una canción, los de su álbum o artista ni los de internet.
- **Las canciones navideñas sin etiquetas se reconocen por su sonido solo cuando el aprendizaje demuestra ser preciso** con tus canciones etiquetadas. Los **administradores** pueden seguir el aprendizaje en **Precisión del aprendizaje**, que indica *todavía no* hasta que haya al menos 200 canciones etiquetadas en al menos dos familias de géneros, algunas con sus propios géneros o con géneros en línea.
- **Todo ocurre en tu servidor**: no se envía nada a ningún sitio.
- **El primer análisis tras la actualización mide tus canciones existentes en segundo plano**, unos pocos miles por ejecución, así que una biblioteca grande necesita varias ejecuciones. Los **administradores** pueden seguirlo en **Administración → Ajustes del servidor → Metadatos → Identificación de música**.

**Detección de pulsos con IA en 1.0.7**

- **Opcional: el modelo de IA Beat This!** encuentra los pulsos y el primer tiempo de cada compás con más fiabilidad que el análisis integrado. Ayuda sobre todo con hip-hop, drum and bass y canciones con charles fuertes a contratiempo. El Automix y las mezclas DJ alinean así los compases en el pulso correcto.
- **Los administradores** lo activan en **Administración → Ajustes del servidor → DJ con IA → Detección de pulsos**. Descarga unos 83 MB más el entorno de IA nativo y se ejecuta en segundo plano, unos 10 segundos por canción con 4 núcleos. Las mezclas nunca lo esperan.
- **Ajustes de karaoke**: la tarjeta del modelo ya no aparece apretada en una columna estrecha.

**Automix más suave en 1.0.6**

- **Los cambios de bajos son más suaves** en el Automix del reproductor web y en las mezclas del DJ. Las dos líneas de bajo se cruzan durante uno o dos compases, en lugar de cambiar de golpe. Además, el bajo saliente queda suavemente por debajo del nuevo en lugar de cortarse.
- **El ajuste Fundido ahora funciona en las apps de móvil y TV** cuando Automix está desactivado. Antes lo ignoraban.
- **Los fundidos se adaptan a las canciones.** Cuando dos canciones no se pueden sincronizar al ritmo, Automix funde durante unos 6 segundos si se parecen. Si difieren en tonalidad, energía, tempo o volumen, el fundido dura 2–4 segundos.
- **Automix respeta las canciones.**
  - Se salta como mucho 10 segundos de la intro de la siguiente canción.
  - Deja sin sonar como mucho 20 segundos de la canción actual.
  - La canción actual suena al menos la mitad (o 30 segundos) antes de la mezcla.
  - Después de la mezcla suenan al menos 10 segundos de la siguiente canción.
- **Las apps de móvil y TV** solo pueden cambiar el volumen, así que su Automix ahora usa fundidos cortos y limpios en lugar de imitar efectos de ecualizador. Ya no suenan dos líneas de bajo completas a la vez durante mucho tiempo.

**Canciones reconocidas por su sonido y por su nombre en 1.0.5**

- **La radio, las mezclas y Tu DJ conocen mejor tus canciones**: los géneros de cada canción y los artistas similares se buscan en MusicBrainz, ListenBrainz y, si el servidor tiene una clave de Last.fm, en Last.fm, así que las canciones con etiquetas de género vagas o ausentes también acaban en el tipo de música adecuado. Los géneros que muestra tu biblioteca no cambian.
- **Se identifican más canciones por su sonido**: con una clave de AcoustID y la identificación automática activada, se identifica cada canción sin id de MusicBrainz, no solo las que no tienen etiquetas. Las canciones con etiquetas de artista y título conservan su título.
- **Solo se envía la identidad de las canciones**: huellas acústicas, ids de MusicBrainz, artista y título. Nada sobre ti ni sobre lo que escuchas.
- **Los administradores** pueden desactivarlo, ver su progreso o ejecutarlo ahora en **Administración → Ajustes del servidor → Metadatos → Identificación de música**.

**Música que se mantiene en su estilo en 1.0.5**

- **La radio, Endless y Tu DJ se quedan en el tipo de música con el que empezaste**: una radio de rock ya no salta a dance o drum and bass. Solo se amplían a estilos cercanos cuando tu biblioteca tiene muy pocas canciones de ese tipo, y **Cambia de aires** en Tu DJ cambia de estilo a propósito.
- **Las canciones navideñas suenan solo cuando las pides**: no en la radio, Endless, Daily Mix, Discover Weekly ni en el botón **Mix** de una biblioteca entera, una carpeta, un artista o un género. Pide al DJ *«Christmas music»*, empieza una radio desde un villancico o reproduce un álbum o una playlist. Del 1 de diciembre al 6 de enero aparece un **Mix navideño** en **Hecho para ti**.
- **Mix** reproduce en tandas del mismo estilo.
- **Los administradores** pueden corregir un error con **Música navideña** en el diálogo de edición de un álbum o una canción.

**Detección de contenido nuevo en 1.0.4**

- **Las películas y episodios nuevos de un recurso compartido de red aparecen en minutos**: las carpetas en rutas `\\servidor\recurso` y montajes de red en Linux se comprueban cada 15 minutos de forma predeterminada (antes cada 6 horas), y puedes bajarlo hasta 5 en **Administración → Almacenamiento → Sondear cada (minutos)**. Un valor guardado antes se mantiene, así que bájalo ahí si sigue en 360.
- **Cada comprobación analiza solo las carpetas que cambiaron**, no toda la biblioteca, así que no ralentiza lo que se está reproduciendo.
- **Una carpeta de biblioteca a la que no se podía acceder al arrancar el servidor** (NAS dormido o desconectado, unidad aún sin montar) se vuelve a intentar cada pocos minutos y se analiza cuando vuelve. Antes no se vigilaba hasta el siguiente reinicio.

**Privacidad y seguridad en 1.0.3**

- **Los servicios de IA alojados necesitan tu permiso**: cuando tu servidor usa un servicio de IA alojado (como OpenAI o ElevenLabs) para Preguntar, el DJ con IA o los resúmenes, las apps de teléfono y TV te preguntan antes de que reciba tus preguntas, tus peticiones al DJ y los títulos que reproduces. Cambia tu respuesta cuando quieras en **Ajustes → Servicios de IA**. La IA que funciona en el servidor o en la red de tu casa sigue como antes.
- **Preguntar envía tu pregunta cuando pulsas buscar o Preguntar**, no mientras aún escribes.
- **Los servidores en internet necesitan HTTPS** en las apps de teléfono y TV. En la red de tu casa, la app pregunta antes de conectarse sin cifrado.

**Corrección de seguridad en 1.0.2**

- **Windows, modo aplicación de la bandeja**: ahora solo la cuenta de Windows que ejecuta Vibe (y los administradores) puede abrir su carpeta de datos. El instalador permitía a cualquier usuario del PC leerla y modificarla, incluida la base de datos con los hashes de contraseñas y las claves de proveedores. Al actualizar, los permisos de la carpeta se corrigen solos.
- Si se abre desde otra cuenta de Windows, la aplicación de la bandeja ahora indica para qué cuenta está configurado Vibe en lugar de intentar iniciar un servidor que no puede abrir sus datos.

**También en 1.0.2**

- **El inicio de sesión único vuelve a funcionar en la app del teléfono**: iniciar sesión con el botón SSO de tu servidor (Authentik, Keycloak, Google…) fallaba desde la 0.9.21.

**Correcciones de seguridad en 1.0.1**

- **Vincular una TV o un teléfono con un código** ahora muestra qué dispositivo lo pide y si está en la red de tu casa antes de aprobarlo, para que un código que alguien te envíe en un enlace no pueda iniciar sesión en tu cuenta sin que lo notes.
- **Cambiar o restablecer una contraseña también quita el PIN**: crea un PIN nuevo después en **Ajustes → Seguridad** si usas uno.
- **Límites más estrictos para enlaces y claves API**: un enlace de contenido (el `token=` en la dirección de una transmisión) solo sirve para reproducir, y cambiar el inicio de sesión único, la pantalla de inicio de sesión o el acceso remoto requiere un administrador conectado en un dispositivo, no una clave API.
- Las apps de teléfono y TV ya no envían tu inicio de sesión a un proveedor IPTV cuando un canal en directo se reproduce directamente desde él, y las importaciones, el audio de podcasts y las peticiones DLNA se comprueban con más rigor.

**Imagen**

- **El HDR se ve bien en todas partes**: las vistas previas de la barra de búsqueda y las miniaturas de episodios de películas HDR ahora tienen sus colores reales en lugar de un aspecto gris y desvaído.
- **Elige cómo se convierte el HDR en SDR**: once curvas de mapeo de tonos (BT.2390, BT.2446 Method A, Spline, SMPTE ST 2094, Hable, Reinhard, Möbius y más), con una distinta para cada formato HDR si quieres.

**Subtítulos**

- **Subtítulos incrustados en la GPU**: cuando un dispositivo no puede mostrar una pista de subtítulos por sí mismo, las gráficas Intel, AMD y NVIDIA ahora la dibujan en la imagen sin que el vídeo salga de la GPU, así que las películas en 4K se reproducen con fluidez. Los subtítulos de Blu-ray ahora también llenan bien una imagen 4K.
- **Los subtítulos de imagen pasan a texto**: las pistas de subtítulos de Blu-ray, DVD y DVB se pueden convertir a texto, así que los dispositivos que no pueden dibujarlas reciben texto limpio en lugar de imágenes incrustadas (necesita Tesseract en el servidor).
- **Filtro de palabrotas y sustitución de palabras** para los subtítulos, por perfil, activado por defecto en los perfiles infantiles (**Ajustes → Subtítulos**).

**Para administradores**

- **Varias GPU**: el modo de transcodificación **Avanzado** enumera las GPU en el orden en que se usan, cada una con su propio límite, ajustes del codificador y condiciones (solo HDR, algunos códecs, usuarios o bibliotecas…), con reparto de carga y alternativas si una falla. La misma GPU puede aparecer dos veces con ajustes distintos.
- **GPU de otros ordenadores**: vincula un ordenador Windows, Linux o Mac como **worker remoto** y su GPU transcodificará para este servidor. Lee las películas del servidor, así que no hacen falta carpetas compartidas, y si se desconecta en mitad de una película, la reproducción continúa.
- **Detectar hardware de transcodificación** ahora es una tarea programada que vuelve a hacer las pruebas sola cuando cambian las GPU o los controladores, y también prueba la incrustación de subtítulos en la GPU.
- El panel muestra qué GPU hace cada transcodificación, la curva de mapeo de tonos y dónde se incrustan los subtítulos.

**Desde la 0.9.0**

- **Sintonías en Android TV**: la app de Android TV ahora también reproduce en voz baja la sintonía de una película o serie en su página, y se detiene al empezar a reproducir o al salir de la página. Se desactiva en **Ajustes → Reproducción → TV**.
- **Tus metadatos van primero**: los archivos `.nfo` y las imágenes de la carpeta de un título (`poster.jpg`, `fanart.jpg`, `logo.png`…) ahora siempre tienen prioridad sobre los metadatos en línea, en cada escaneo, y los proveedores en línea ya no sobrescriben lo que dice un NFO (los campos que bloquees siguen ganando a ambos). Un NFO o una imagen añadidos después del primer escaneo se recogen en el siguiente escaneo o con **Actualizar metadatos**, que ahora vuelve a leer la carpeta primero.
- **Sintonías y vídeos de fondo**: la página de una película o serie reproduce en voz baja su sintonía (`theme.mp3` o una carpeta `theme-music`) y, sin sonido, su vídeo de fondo (una carpeta `backdrops`). Cada uno se puede desactivar en **Ajustes → Pantalla**.
- **El mando funciona en el reproductor de la TV**: en las TV Samsung, LG y Hisense, Arriba o Abajo muestran ahora los controles del reproductor y las flechas se mueven entre ellos, así que puedes llegar a **Audio y subtítulos**, la calidad y los demás botones (antes, Arriba y Abajo cambiaban el volumen e Izquierda y Derecha siempre saltaban). OK pausa y muestra los controles, y Atrás los oculta antes de salir del reproductor. Un título de **Seguir viendo** abre ahora su página con **Reanudar** seleccionado y las opciones de audio y subtítulos al lado, en lugar de empezar directamente.
- **Páginas más ligeras en las TV**: en las TV Samsung, LG y Hisense, los pósteres y las imágenes se cargan ahora a medida que se acercan a la pantalla en lugar de todos a la vez (las TV Samsung más antiguas descargaban todas las imágenes de la página), la guía de TV y TV en vivo cargan los canales en tandas más pequeñas, e Inicio, las bibliotecas y la búsqueda envían a las TV solo lo que muestran sus tarjetas. Inicio carga aproximadamente la mitad de imágenes al abrirse y la guía de TV, la mitad de datos.
- **Una pantalla de inicio más ligera en los televisores**: Samsung, LG, Hisense y Android TV muestran una pantalla de inicio más corta (el carrusel de destacados, Seguir viendo, A continuación, las novedades, TV en directo y las recomendaciones, con menos títulos por fila), así que se abre antes y el mando se mueve con fluidez. El carrusel de destacados ahora también avanza solo en los televisores. Los móviles, tabletas y ordenadores mantienen la pantalla de inicio completa.
- **Navegación con el mando más fluida en televisores Samsung, LG y Hisense**: la tarjeta de vista rápida ahora espera 2,5 segundos antes de abrirse, abrirla y cerrarla ya no bloquea el televisor, y con ella abierta Izquierda/Derecha van al título siguiente en lugar de entrar en la tarjeta. Moverse por una biblioteca grande sigue siendo rápido aunque se hayan cargado muchos pósteres, y las pulsaciones hechas mientras el televisor estaba ocupado ya no se acumulan ni saltan varios títulos de golpe.
- **Ancho de banda de streaming en el Resumen**: **Administración → Resumen** muestra lo que el servidor está transmitiendo ahora (red de casa y remoto), con un gráfico de 24 horas, y cada stream en **Reproduciendo ahora** muestra el ancho de banda que usa y la velocidad de conexión del espectador. Selecciona el título de un stream para abrirlo.
- **Tráileres en Descubrir**: las películas y series de Descubrir tienen un botón **Tráiler**, para ver el tráiler antes de pedirlas.
- **Normal o mezcla DJ**: el reproductor de música tiene un interruptor visible entre la reproducción normal y la mezcla DJ (fundidos y transiciones al ritmo), en la pantalla Reproduciendo.
- **Ecualizador** para la música en la aplicación web y en los televisores (**Reproduciendo → EQ**), con ajustes predefinidos y los tuyos, guardados en cada dispositivo.
- **Ordena tus canales**: cada perfil puede poner los canales de TV en directo en su propio orden (**TV en directo → Ordenar**); la lista de canales, la guía y las filas de TV en directo de Inicio lo siguen en todos los dispositivos.
- **Etiquetas de contenido explícito en la música**: las canciones y los álbumes marcados como explícitos muestran una insignia **E** en la aplicación, el minirreproductor, la pantalla de bloqueo, CarPlay y Android Auto. Vibe lo lee de las etiquetas de los archivos y de Deezer.
- **Deezer para las imágenes y los datos de la música**: gratis y sin clave, añade fotos de artistas, portadas grandes, géneros, sellos y fechas de lanzamiento. Está activado por defecto (**Administración → Metadatos**); el primer escaneo tras actualizar vuelve a leer las etiquetas de la música.
- **La radio en el minirreproductor**: las emisoras de radio de un HDHomeRun o de una lista de reproducción suenan en el minirreproductor de música como una canción, y aparecen en CarPlay y Android Auto (**Música → Radio**). Los teléfonos y tabletas necesitan la actualización de la aplicación para CarPlay y Android Auto.
- **Los perfiles infantiles omiten la música explícita**: las canciones marcadas como explícitas se ocultan en los perfiles infantiles y nunca suenan, en álbumes, listas, mezclas y radio. Cualquier perfil puede activar o desactivar **Omitir música explícita** en sus ajustes de perfil, y los administradores eligen el valor predeterminado para los nuevos perfiles infantiles (**Administración → Usuarios → Ajustes de perfiles**).
- Los workers remotos solo ejecutan los comandos que necesita una transcodificación: su comprobación de comandos se ha endurecido dos veces (actualiza también los workers, no solo el servidor), y el mapeo de tonos con libplacebo ya funciona en ellos.
- Un worker que se reconecta tras un corte de red ya no deja sus películas atascadas; continúan en la siguiente entrada.
- Con varias GPU, el paso de una entrada a otra sigue reproduciéndose en todos los dispositivos (nunca se envía HEVC en un formato que el reproductor no pueda leer), y el HEVC en la GPU de un worker remoto se ofrece a los dispositivos que pueden reproducirlo.
- El filtro de palabrotas ya no oculta palabras normales ("curve", el rumano "arse").
- Las películas de las fuentes de TV en vivo en MKV o TS se reproducen con imagen y duración completa: se comprueban una vez en la primera reproducción en lugar de tomarse por audio.
- Los archivos de subtítulos con codificaciones antiguas (Windows-1252, ISO-8859) conservan sus líneas con acentos.
- El filtro de palabrotas y la sustitución de palabras también se aplican en Cast y en el Vibe player de la app.
- Una película en pausa ya no hace que el servidor siga codificando hasta el final; cambiar la calidad empieza donde estás; una reproducción detenida responde al momento en lugar de tras 45 segundos.
- Al vincular un worker remoto desde el propio ordenador del servidor se muestra su dirección de red, no "localhost"; Copiar funciona en páginas http sin cifrar.
- Renombrar o mover la carpeta de una película o serie conserva el estado de visto, los puntos de reanudación, los favoritos, Mi lista y las colecciones de todos.
- Escaneos de biblioteca: los episodios con nombres de escena ("S01E05.720p") reciben sus títulos reales, las películas sin año en una carpeta compartida son películas separadas, una serie llamada "Extras" o una carpeta "Shorts" de películas ya no se ocultan, y una serie repartida en dos carpetas de biblioteca es una sola serie.
- El filtro Visto y el orden Última reproducción funcionan con las series; Aleatorio ya no repite títulos al desplazarte; las colecciones cuentan solo lo que cada perfil puede ver.
- TV en vivo: una respuesta vacía de un proveedor ya no borra la lista de canales (con tus números y nombres) ni sus películas; aparecen los nuevos episodios de series de esas fuentes; los programas sin hora de fin se quedan en la guía.
- Grabaciones: una emisión que se corta a mitad se reanuda y se une en lugar de guardarse incompleta; el mismo programa en dos canales se graba en dos archivos; las reglas de series de un canal concreto encuentran todas sus emisiones.
- Los álbumes recopilatorios siguen siendo un solo álbum; los títulos de los pódcasts muestran sus apóstrofos.
- **Español, Français e Italiano**: la interfaz ahora también está en español, francés e italiano (**Ajustes → Pantalla → Idioma**), y el rumano se puede elegir como idioma preferido de subtítulos y audio.
- **Todas las pantallas en tu idioma**: más de 100 lugares que aún mostraban palabras en inglés en español, francés, italiano y rumano (pantallas de listas de reproducción y colecciones, recuentos de la biblioteca, cuotas de solicitudes, papeles del reparto y del equipo, las estadísticas del reproductor, listas de dispositivos, encabezados de CarPlay y Android Auto, mensajes de error…) ahora están traducidos, y las frases ya no se montan con trozos en inglés.
- **Ayuda en tu idioma**: todos los artículos del Centro de ayuda ahora están también en español, francés, italiano y rumano, y la búsqueda funciona en tu idioma.
- La línea **Motivo** del reproductor (en *Estadísticas para nerds*) y el panel de administración explican la transcodificación en tu idioma, y la página "Servidor sin conexión" también lo habla.
- Los nombres de dispositivos ya no mezclan idiomas: los navegadores inician sesión como, por ejemplo, "Chrome · Windows" (los existentes se renombran al actualizar).
- Las páginas de administración también hablan tu idioma: el informe de detección de hardware, los detalles de cada emisión en el panel, el progreso de importación, el estado de las descargas y estas notas de la versión.
- **Subtítulos con el nombre del idioma** ("Film.English.srt", "Subs/English.srt", "Subs/2_Romanian.srt") ahora se reconocen, así que tu idioma de subtítulos preferido los activa (antes se ofrecían, pero nunca se elegían automáticamente). Vuelve a escanear la biblioteca para detectarlos.
- **Elige el audio y los subtítulos antes de pulsar Reproducir**: la página de una película o episodio tiene selectores de audio y subtítulos junto a Reproducir (web, TV y app del móvil). *Automático* muestra lo que elegirían tus preferencias.
- **Iniciar radio** desde la canción que suena funciona en bibliotecas de música grandes (fallaba con "No playable tracks for that seed").
- **Hecho para ti**: Mix diario 1–4 y En repetición cada día, Descubrimiento semanal los lunes y Novedades en {{product}} los viernes, creados a partir de lo que escucha y le gusta a cada persona. Son privados y no se pueden editar, y aparecen en una fila **Hecho para ti** en Inicio, en la página de la biblioteca de música y en Listas de reproducción; quien acaba de empezar ve cuánto le falta escuchar para conseguir cada uno. La fila viene activada; los administradores pueden ocultarla en **Estudio de marca → Filas de inicio**. Consulta [Canciones que te gustan, playlists compartidas y Hecho para ti](help:made-for-you).
- **Canciones que te gustan**: cada canción tiene un corazón (listas de canciones, reproductor de música, Reproduciendo ahora, cola), y las que marcas se reúnen en la playlist **Canciones que te gustan**, las más recientes primero, al principio de tus playlists.
- **Comparte una playlist** con todos en el servidor con **Compartir con todos** en su página. Las playlists siguen siendo privadas hasta que lo hagas (tampoco las ven los administradores). Ahora puedes renombrar tus playlists y reordenar sus canciones (arrastrando o con **Subir** / **Bajar**), y cualquiera puede usar **Guardar una copia** en una playlist compartida o hecha para él. Las apps Subsonic ven las playlists compartidas como públicas.
- **Radio con toda tu biblioteca**: **Iniciar radio**, Tu DJ y los mixes eligen ahora entre todas las canciones que puedes reproducir, no solo entre una parte de una biblioteca grande.
- **Nuevos lanzamientos** (los viernes): álbumes, EP y sencillos nuevos de artistas que escuchas y que el servidor aún no tiene, cada uno con un botón **Pedir** que luego muestra **Solicitado** y, al final, **Disponible**.
- Actualiza la app para móvil y TV para tener los corazones, Hecho para ti, Nuevos lanzamientos y los botones para compartir playlists; las playlists compartidas, Canciones que te gustan y la nueva radio ya funcionan con la app actual.
- **Reproduciendo ahora cabe en teléfonos pequeños**: en los iPhone pequeños, los botones de reproducir, pausa y saltar ya no se salen por abajo de la pantalla Reproduciendo ahora de la app del teléfono; la carátula se reduce para dejarles sitio.
- **Descargas por persona**: en un teléfono o tableta compartidos, cada persona y perfil ve, reproduce y borra solo sus propias descargas, y su progreso sin conexión se envía con su propia cuenta. Las descargas hechas antes de esta actualización pasan al titular de la cuenta, nunca a un perfil infantil.
- **Arreglos en la app del teléfono y la TV**: ya no se cierra al abrirla desde un enlace; la música se detiene al cerrar sesión o cambiar de perfil; el mando de la TV ya no inicia música oculta; conectar un Chromecast mantiene en pausa la música pausada; Reproduciendo ahora cabe en teléfonos en horizontal y en iPad; las listas se actualizan tras un cambio; el minirreproductor ya no tapa botones; la cabecera de la guía de TV cabe en teléfonos pequeños; las etiquetas largas pasan a otra línea; la app se reconecta sola tras estar sin conexión.
- **Arreglos en la web**: las páginas de películas y episodios vuelven a caber en el teléfono cuando aparecen los selectores de audio y subtítulos; el menú de la canción (⋯) se ve en el teléfono y se alcanza con el mando de la TV; el error de inicio de sesión está traducido.
- **Grabaciones y Subsonic**: las reglas de series solo graban canales que su dueño puede ver y se detienen si pierde el permiso; las apps Subsonic ya no pueden descargar con las descargas desactivadas; los controles de los podcasts solo aparecen a quien puede gestionarlos.
- **iPhone Duo y plegables**: la app de iPhone se compila ahora con el SDK de iOS 27.1, así que ocupa las dos pantallas del iPhone plegable en lugar de verse en una ventana pequeña con bandas negras. El diseño sigue el ancho y el alto de la ventana, de modo que la pantalla exterior baja, el Galaxy Z Fold abierto y la pantalla dividida del iPad tienen el diseño adecuado. Las pantallas grandes tienen una barra de navegación lateral, Reproduciendo ahora ocupa toda la pantalla y el reproductor de vídeo aparta los controles del pliegue cuando el teléfono está medio plegado.
- **Más fácil de usar**: zonas táctiles más grandes, compatibilidad completa con VoiceOver y TalkBack (incluido avanzar en audiolibros y podcasts), colores más claros en todos los temas, la opción «Igual que el sistema» para claro/oscuro, etiquetas bajo los botones de acción en las páginas de títulos y nada de contenido bajo la cámara o la muesca en horizontal.
- **Reproductor de vídeo**: toca dos veces el lado izquierdo o derecho para saltar 10 segundos; los deslizamientos de brillo y volumen ya no chocan con los gestos del sistema; el botón de saltar la intro ya no tapa los controles.
- **TV**: texto más grande y márgenes seguros para televisores que recortan los bordes de la imagen.
- **Android**: el teclado ya no tapa los campos de inicio de sesión y emparejamiento, plegar el teléfono conserva tu sitio y el gesto de volver muestra su vista previa.
- **CarPlay y Android Auto en tu idioma**: las pantallas del coche (A continuación, mensajes de carga y de error, botones de salto y de velocidad) siguen ahora el idioma de la app en inglés, rumano, español, francés e italiano.
- **Privacidad en Android Auto**: solo Android Auto, el centro multimedia del coche, el Asistente de Google, Bluetooth, la pantalla de bloqueo y otros controladores de confianza del sistema pueden explorar tu biblioteca desde el servicio del coche; las demás apps pueden pausar y reproducir, pero no ven nada.
- **Mensajes de inicio de sesión traducidos**: los avisos «Demasiados intentos» y «Cuenta bloqueada» aparecen ahora en tu idioma en la web y en la app del teléfono y la TV, con los minutos que hay que esperar.
- Cada cliente está limitado a 1200 solicitudes por minuto (muy por encima del uso normal); consulta `MEDIAMAX_RATE_LIMIT`.
- Las notas de la versión se han trasladado aquí desde la ventana emergente que aparecía tras una actualización.
- Los años se muestran como "2026" en todas partes, no "2,026".

Consulta [Transcodificación por hardware y Detectar hardware](help:admin-transcoding) para más detalles.
