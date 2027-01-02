---
title: Deja que otros equipos ayuden
summary: Instala Vibe Worker en otro PC con Windows, apruébalo y deja que convierta películas para tu servidor.
section: admin
audience: admin
keywords: vibe worker, otros equipos, otro pc, segundo ordenador, ayudante, worker, aprobar, código, solicitud, pausa, pausar, batería, en uso, icono, reloj, bandeja, servicio en segundo plano, actualizar, memoria, quitar, pedirlo de nuevo, servidor lento, convertir, transcodificación
related: admin-transcoding, buffering, admin-updates, admin-security
order: 6.5
---

Cuando un dispositivo no puede reproducir una película tal como está, {{product}} la convierte. Es mucho trabajo para un servidor pequeño. Otro PC de casa con Windows puede hacerlo en su lugar, con o sin tarjeta gráfica. Instalas allí un programa pequeño, **Vibe Worker**, y apruebas el PC una sola vez. Desde entonces ayuda por sí solo.

El PC lee cada película por la red de casa y no guarda ninguna copia. No necesita carpetas compartidas.

## Qué necesitas {#needs}

- Un PC con Windows 10 u 11 (64 bits) en la misma red de casa que el servidor. El cable de red es mejor que el wifi: por 100 Mbit/s pasan unas tres películas Full HD a la vez.
- No el PC en el que funciona el servidor. Ese ya convierte películas.
- Para Linux, Mac o Docker hay un comando: consulta [Otros equipos](help:admin-transcoding#other-computers).

## Instalar Vibe Worker {#install}

1. En el otro PC, abre {{product}} en un navegador, inicia sesión como administrador y ve a **Administración → Ajustes del servidor → Transcodificando → Otros equipos**.
2. En **Añadir otro equipo**, pulsa el botón de descarga y abre el archivo. El instalador está en inglés.
3. Puede que Windows avise de un editor desconocido. Pulsa **Más información** y luego **Ejecutar de todas formas**. Donde está activado *Smart App Control* (Control inteligente de aplicaciones), Windows puede rechazar el programa por completo: entonces ese PC no puede ayudar.
4. Elige cómo debe funcionar (consulta [más abajo](help:admin-other-computers#background)). Si no lo tienes claro, deja lo que está marcado.
5. Al final se abre la página de Vibe Worker. Ponle un nombre al PC y pulsa **Empezar**.

El instalador rechaza una carpeta que otras personas que usan el PC podrían cambiar, y dice cuál es segura. Lo más fácil es dejar la carpeta que propone.

## Conectar y aprobar {#approve}

1. La página encuentra tu servidor por sí sola. Pulsa **Conectar**. Muestra un código de seis cifras.
2. Abre {{product}} en un navegador, o en la app más reciente del móvil, y ve a **Administración → Resumen**. Allí dice que el PC quiere ayudar, con un código.
3. **Compara los dos códigos.** Pulsa **Aprobar** solo si son iguales. Si no lo son, o si nadie en casa acaba de hacer esto, pulsa **Rechazar**.
4. El PC prueba su hardware. Tarda alrededor de un minuto. Después ya ayuda.

Una solicitud vale 10 minutos. Pasado ese tiempo, pulsa **Pedirlo de nuevo** en el PC y apruébalo otra vez.

Con **Los equipos nuevos pueden pedir unirse** desactivado, ningún PC nuevo puede pedirlo. Los que has aprobado siguen ayudando.

## Si no encuentra el servidor {#not-found}

- ¿Está encendido el servidor y están los dos equipos en la misma red? El wifi de invitados es una red aparte.
- ¿Hay una VPN activa en alguno de los dos? Desactívala y pulsa **Buscar de nuevo**.
- ¿El servidor funciona en Windows? Entonces su red debe estar como *Privada* en los ajustes de Windows.
- ¿El servidor funciona en Docker? Entonces muchas veces no se encuentra solo. Pulsa **Escribir la dirección** y escribe la que usas en casa en el navegador, por ejemplo `192.168.1.20:8484`. Si la página pregunta después por dos direcciones, pulsa **Continuar**: con Docker es normal. Si más adelante cambia la dirección del servidor, escríbela también en el PC.
- ¿Un proxy inverso lo pasa todo al servidor? Escribe la dirección del propio servidor, no la del proxy. Si el proxy está en un contenedor en el mismo PC que el servidor, aun así pueden ser rechazados otros equipos: añádelo en **Administración → Red y HTTPS** como proxy de confianza (consulta [Red y HTTPS](help:admin-network)).

## Cuándo ayuda {#use}

En **Otros equipos**, cada PC tiene la opción **Usarlo**:

| **Usarlo** | Qué significa |
|---|---|
| **Automáticamente** | El PC recibe una película siempre que sea el que mejor la convierte. Un PC que acabas de aprobar empieza así, salvo que antes se hubiera elegido para él **Solo con el servidor ocupado**. |
| **Solo con el servidor ocupado** | Recibe una película solo cuando nadie más la convierte con holgura. |
| **Nunca** | No recibe películas. |

En el modo Avanzado cuenta también tu propia lista. Los dispositivos de un PC aprobado se añaden solos al final de esa lista, y puedes moverlos. La TV en directo y algunas otras películas se convierten siempre en el servidor.

**Pausar** da un descanso al PC hasta que alguien pulsa **Continuar**. Puedes hacerlo en **Otros equipos**, y cualquiera que esté ante el PC puede hacerlo allí. Las películas que está convirtiendo siguen en otro sitio o terminan allí.

El PC también se contiene por sí solo:

- **Mientras alguien lo usa**, si así lo quieres: activa **Convertir solo cuando nadie use este equipo** en su página. Cuenta como uso una tecla o el ratón en los últimos 5 minutos, un programa a pantalla completa u otros programas que tengan ocupado el procesador. Sin esa opción sigue ayudando, pero sus propios programas van primero.
- **Durante un juego u otro programa a pantalla completa** recibe una película solo cuando nadie más la convierte con holgura. Con la opción anterior activada, no acepta entonces películas nuevas.
- **Con batería**, un portátil no acepta películas nuevas. Enchúfalo, también para la prueba de hardware.
- **En reposo** no puede ayudar. Mientras convierte una película sigue despierto. Para tenerlo siempre listo, pon un tiempo más largo en las opciones de energía de Windows.

## Qué significa cada estado {#states}

| En **Otros equipos** | Qué significa |
|---|---|
| *Garage PC quiere ayudar a convertir películas* | Te está esperando. Compara los códigos y pulsa **Aprobar** o **Rechazar**. |
| *Aprobado, pero aún no se ha conectado.* | Debería conectarse en un minuto. Si no, mira la página en ese PC. |
| *Está probando su hardware por primera vez.* | Espera alrededor de un minuto. |
| *Listo* | Ayuda cuando hace falta. |
| *Convirtiendo 2 películas* | Está trabajando. |
| *En pausa* | Alguien ha pulsado **Pausar**. Pulsa **Continuar** cuando pueda volver a ayudar. |
| *Con batería* | Enchúfalo. |
| *Espera porque alguien usa ese equipo* | Alguien ha usado allí una tecla o el ratón, hay un programa a pantalla completa en marcha u otros programas tienen ocupado el procesador. Sigue solo, como muy tarde unos 5 minutos después de que eso termine. Si sigue esperando aunque no haya nadie, abre **Vibe Worker** desde el menú Inicio en ese PC: puede que su icono esté cerrado. |
| *En reposo, última conexión: 21:40* | Se ha puesto en reposo o se ha apagado. Vuelve solo cuando está encendido. |
| *No responde, última conexión: 21:40* | Está apagado, está instalando una actualización (tarda uno o dos minutos) o se ha cortado su red: vuelve solo cuando eso termina. Como aplicación junto al reloj, tampoco responde mientras no tengas la sesión iniciada allí. Si alguien ha pulsado *Exit* en su icono, abre **Vibe Worker** desde el menú Inicio en ese PC. |
| *Ayuda solo cuando los demás están ocupados: se perdió la conexión con él tres veces en una hora.* | Su conexión no es estable. Un cable de red suele ayudar. Vuelve a recibir películas como antes cuando aguanta una hora sin cortes. |
| *Ayuda solo cuando los demás están ocupados: allí hay un programa en marcha a pantalla completa.* | Termina cuando se cierra el programa. |
| *Este equipo está dos veces en la lista.* | Antes estaba vinculado con un comando y ahora tiene Vibe Worker. Pulsa **Quitar** en la entrada antigua y detén el comando en ese PC. |
| *Actualiza primero este servidor.* | El PC no puede obtener la versión que tiene tu servidor, porque GitHub solo ofrece una más nueva. Actualiza el servidor y el PC podrá seguirlo. |
| *La actualización a Vibe 1.0.70 no ha funcionado. Pulsa Actualizar para volver a intentarlo.* | Mientras tanto sigue ayudando. Si no pulsas **Actualizar**, lo vuelve a intentar solo un día después. |

En el propio PC, la página de Vibe Worker también puede decir esto:

| En el PC | Qué hacer |
|---|---|
| *Un administrador ha quitado este equipo.* | Pulsa **Pedirlo de nuevo** si debe volver a ayudar, y apruébalo. |
| *Vibe se ha configurado de nuevo, u otro equipo se hace pasar por él.* | ¿Has configurado el servidor desde cero, sin una copia de seguridad? Entonces pulsa **Pedirlo de nuevo** y aprueba el PC. Si no, no lo pulses: averigua primero qué equipo responde ahí. |
| *Vibe ya no reconoce este equipo.* | Probablemente el servidor se ha restaurado con una copia de seguridad de antes de que aprobaras este PC. Pulsa **Pedirlo de nuevo** y apruébalo. |
| *Otro equipo usa la misma vinculación. ¿Se ha copiado este disco?* | Dos PC dicen ser el mismo, casi siempre porque el disco de uno se copió en el otro. Pulsa **Vincular este equipo de nuevo** en el PC que lo dice, y apruébalo. |

## En segundo plano o junto al reloj {#background}

El instalador pregunta cómo debe funcionar Vibe Worker. Puedes cambiarlo más adelante en su página, en **Ajustes**.

- **Como servicio en segundo plano: ayuda desde que Windows arranca**. Nadie tiene que iniciar sesión. Es lo mejor para la mayoría de los PC.
- **Como aplicación junto al reloj: ayuda solo mientras tengas la sesión iniciada**. Elige esto si la tarjeta gráfica solo funciona así. La página lo dice cuando es el caso.

Si un administrador lo cambia mientras la persona que lo configuró no tiene la sesión iniciada, de momento todo sigue igual: la página dice que la otra forma espera hasta que esa persona inicie sesión y lo permita. Si no se conoce a esa persona, ejecuta de nuevo el instalador de Vibe Worker y elige allí.

Los dos muestran un icono junto al reloj. Puede que Windows lo esconda detrás de la flecha pequeña. Haz doble clic en él para abrir la página, o clic con el botón derecho para ver su menú. Ese menú está en inglés: con *Pause*, Vibe Worker deja de ayudar por ahora, y con *Go on* vuelve a ayudar. Si no está el icono, abre **Vibe Worker** desde el menú Inicio.

Cualquiera que esté ante el PC puede ver la página y pulsar **Pausar**. La persona que lo configuró también puede cambiar lo demás, si lo abre desde el menú Inicio. Un administrador de este PC también puede: haz clic con el botón derecho en el icono y elige *Change settings…*. Si el instalador pidió la contraseña de otra cuenta, la persona que lo configuró es la que tenía la sesión de Windows iniciada.

## Actualizaciones {#updates}

Vibe Worker sigue a tu servidor. Cuando se actualiza el servidor, cada PC descarga la misma versión de GitHub y la instala cuando no está convirtiendo ninguna película. Windows no pregunta nada.

- En un servidor instalado con el programa de instalación de Windows, la opción para esto es **Instalar actualizaciones automáticamente**, en la página **Administración → Actualizaciones**. Allí también tiene que estar activada **Buscar nuevas versiones automáticamente**.
- En cualquier otro servidor es **Actualizar los otros equipos automáticamente**, en **Otros equipos**.
- Si alguna de ellas está desactivada, pulsa **Actualizar** junto al PC.

En un PC muy lento, el icono puede faltar después de una actualización hasta que alguien vuelva a iniciar sesión. Si abres **Vibe Worker** desde el menú Inicio, vuelve enseguida.

## Cuánta memoria ocupa {#memory}

| Qué hace el PC | Memoria |
|---|---|
| Espera películas | unos 100 MB |
| Cada película Full HD | unos 0,4 GB |
| Una película 4K HDR | 0,9 GB con 4 núcleos de procesador, de 1,1 a 1,3 GB con 8 |

Un PC al que le falta memoria no recibe ninguna película que no quepa en ella.

## Cuando cambia algo {#changes}

- **Otro nombre, otra prueba:** pulsa **Renombrar** o **Volver a probar el hardware** en **Otros equipos**.
- **Una tarjeta gráfica nueva** se prueba sola. En el modo Avanzado recibe una entrada propia en tu lista, y puedes quitar la de la tarjeta antigua. Si no funciona en segundo plano, ejecuta otra vez el instalador de Vibe Worker: averigua cómo la deja funcionar Windows.
- **El PC ayudaba antes con un comando:** usa una cosa u otra, nunca las dos. Vibe Worker recibe una entrada propia al final de tu lista. Lo que habías ajustado a mano en la entrada antigua no se copia. Para volver al comando, pulsa **Quitar** en la entrada nueva y cambia la antigua de **Nunca** a **Automáticamente**.
- **El servidor tiene otra dirección:** el PC lo busca por sí solo. Con un servidor en Docker, pulsa **Escribir la dirección** en el PC.
- **El servidor se ha configurado de nuevo sin su copia de seguridad:** pulsa **Pedirlo de nuevo** en cada PC y apruébalo una vez. Con la copia de seguridad no hay que hacer nada.
- **Dos servidores de la misma copia de seguridad:** deja en marcha solo uno. Los PC no pueden distinguirlos.
- **Otro servidor:** pulsa **Cambiar de servidor** en el PC. Si la página dice después que no se pudo avisar al servidor anterior, pulsa **Quitar** allí.
- **El PC debe dejar de ayudar:** desinstala Vibe Worker en los ajustes de Windows. Si borras también sus ajustes, desaparece de la lista. Si sigue ahí, pulsa **Quitar**.

## ¿Es seguro? {#safe}

- **Compara los códigos cada vez.** Un equipo que apruebas puede leer las películas que convierte y decide cómo se ve su imagen. No recibe cuentas, ni ajustes, ni la biblioteca.
- **Un equipo que solo se hace pasar por tu servidor** podría aprobar él mismo el PC y usar su potencia. De tu servidor de verdad no recibe nada. Por eso, al terminar, mira en **Otros equipos**. Si el PC no está en la lista, pulsa **No aparece ahí**.
- **Alguien capaz de desviar el tráfico dentro de tu red de casa** podría ponerse en medio. Solo lo evita un servidor que se abre con `https://` (consulta [Red y HTTPS](help:admin-network)).

Cuando pidas ayuda, el archivo de **Administración → Actividad y registros → Descargar diagnóstico** puede contener nombres de películas, de espectadores y de tus equipos. Revísalo antes de compartirlo.
