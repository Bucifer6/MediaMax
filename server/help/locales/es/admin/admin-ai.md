---
title: Funciones de IA (modelo de lenguaje, subtítulos automáticos, Preguntar, resúmenes)
summary: Conecta un único modelo de lenguaje para todas las funciones de IA, genera subtítulos con voz a texto por la noche y activa la búsqueda semántica y los resúmenes de series.
section: admin
audience: admin
keywords: ia, ai, llm, modelo de lenguaje, ollama, openai, groq, gemini, whisper, whisper.cpp, voz a texto, speech to text, transcripción, subtítulos automáticos, generados automáticamente, traducir, traducción, rumano, embeddings, búsqueda semántica, preguntar, ask, resumen, recap, anteriormente en, ventana nocturna
related: admin-transcoding, admin-storage, admin-backups
order: 19
---

**Administración → IA** reúne todo lo relacionado con la IA en {{product}}. Todas las funciones van sin modelo de lenguaje;
un modelo solo las hace más inteligentes. Nada de esto es obligatorio.

## El modelo de lenguaje {#the-language-model}

Un único modelo se comparte entre el DJ con IA, Preguntar, los resúmenes y la traducción de subtítulos (antes se
configuraba en el DJ con IA: tu modelo del DJ se ha trasladado aquí automáticamente).

- **Ollama** u otro servidor autoalojado (LM Studio, llama.cpp, LocalAI, vLLM) es gratuito y privado. Un modelo de 3B
  basta para el DJ y Preguntar; para la **traducción de subtítulos al rumano** usa uno más grande (7-8B o más) o un servicio alojado.
- Los servicios alojados con planes gratuitos (Groq, Gemini, OpenRouter, Mistral, Cerebras) o precios muy bajos (DeepSeek, OpenAI)
  necesitan una clave de API. La clave es de solo escritura: no se vuelve a mostrar nunca.
- **Límite diario** cuenta las llamadas de todas las funciones juntas. Al superar el límite, todas las funciones vuelven
  discretamente a su comportamiento integrado hasta la medianoche (UTC). 0 significa sin límite.
- Pulsa **Probar el modelo** después de guardar.

Lo que recibe un servicio alojado: las peticiones al DJ con títulos de canciones, las preguntas de Preguntar, las descripciones de los episodios que se
resumen y las líneas de subtítulos que se traducen. Nada más de tu biblioteca.

**Cada persona decide.** Un servicio en este ordenador o en la red local (Ollama, Piper, un servidor propio) se usa para
todos. Uno alojado se usa para alguien solo después de que lo haya permitido: las apps de teléfono y TV preguntan antes
de la primera pregunta a Preguntar, el DJ con IA o un resumen, nombrando cada servicio alojado, y cualquiera puede cambiar
su respuesta en **Ajustes → Servicios de IA** de la app. Hasta que alguien responde en una app, sus peticiones desde las
apps usan solo los servicios locales o el comportamiento básico de cada función. La app web sigue usando todos los
servicios para quien no ha respondido.

En **Funciones** puedes activar o desactivar una a una Preguntar, los resúmenes, los subtítulos automáticos y el uso del modelo por parte del DJ.

## Subtítulos automáticos {#automatic-subtitles}

La tarea **Generar los subtítulos que faltan** es un *último recurso*: solo elige títulos que siguen sin subtítulos en tus
idiomas después de que la tarea **Descargar los subtítulos que faltan** haya tenido 12 horas para encontrar alguno. Está desactivada por defecto.

Para cada título toma la pista de diálogo principal (no la de comentarios), la convierte en audio mono a 16 kHz, la divide en las
pausas, pasa voz a texto por cada fragmento, ajusta los tiempos y escribe un archivo SRT. Si la película está en otro
idioma distinto del que quieres, el modelo de lenguaje traduce las líneas por lotes (los tiempos nunca salen del
servidor, se conservan los saltos de línea y el rumano lleva ș y ț correctas). El inglés es la excepción: whisper traduce al inglés
por sí solo, sin necesidad de modelo. El resultado pasa por la misma limpieza que los subtítulos descargados y aparece en todos los
reproductores como **Generados automáticamente (IA)**, después de los subtítulos descargados e incrustados.

### Motores {#engines}

- **whisper.cpp en este servidor** (gratuito). En Windows pulsa **Descargar whisper.cpp** para obtener el programa de la versión oficial
  y después **Descargar el modelo** que hayas elegido. En Linux o macOS instala whisper.cpp con tu gestor de paquetes (por ejemplo
  `brew install whisper-cpp`) o compílalo. Si `whisper-cli` no está en el PATH, define la variable de entorno `VIBE_WHISPER`
  con su ruta completa y reinicia {{product}} (por seguridad, las páginas de administración no pueden elegir qué programa ejecutar). Las
  versiones antiguas llaman al programa `main`.
- **API de voz a texto**: cualquier endpoint `/audio/transcriptions` compatible con OpenAI, por ejemplo un servidor
  faster-whisper autoalojado (`http://localhost:8000/v1`) u OpenAI.

### ¿Cuánto tarda en una CPU? {#how-long-does-it-take-on-a-cpu}

Cifras aproximadas para whisper.cpp en una CPU Intel moderna de sobremesa de 6 núcleos con 3-4 hilos (por defecto usa la mitad de tus núcleos, para que
la reproducción siga fluida). Las CPU más antiguas o de portátil pueden ser 2-3 veces más lentas. Quick Sync no ayuda con la voz a texto.

| Modelo | Descarga | Velocidad | Una película de 2 horas | Calidad |
|---|---|---|---|---|
| tiny | 75 MB | ~20-40× tiempo real | ~3-6 min | Tosca; sufren los nombres y las frases en voz baja |
| base | 142 MB | ~10-20× tiempo real | ~6-12 min | Buena opción por defecto para una CPU |
| small | 466 MB | ~3-6× tiempo real | ~20-40 min | Claramente mejor |
| medium | 1.5 GB | ~1-2× tiempo real | ~1-2 horas | La mejor de estas; solo para ejecuciones nocturnas |

La traducción añade unos minutos por película con un modelo alojado rápido, y puede tardar mucho más con un modelo local grande en
una CPU. Una ventana nocturna de 6 horas con el modelo **base** procesa unas 25-50 películas.

### Ventana nocturna, prioridad y progreso {#night-window-priority-and-progress}

Los trabajos solo empiezan dentro de la ventana nocturna (por defecto 01:00-07:00, hora del servidor), de uno en uno y con baja prioridad de proceso.
Al final de la ventana el trabajo en curso se pausa y se reanuda la noche siguiente desde el último fragmento terminado; un reinicio
hace lo mismo. **Ejecutar ahora** procesa la cola inmediatamente, sin tener en cuenta la ventana. La página de IA muestra la cola, el
trabajo en curso con su progreso y una estimación del tiempo restante, y lo que se ha hecho recientemente (con el motivo cuando se ha
omitido un título, por ejemplo "necesita un modelo de lenguaje para traducir").

También puedes generar un título concreto cuando quieras: abre **Buscar subtítulos en línea** en su página y elige **Generar con IA**.

## Preguntar {#ask}

Preguntar permite buscar con tus propias palabras, en inglés o en rumano, desde la página de búsqueda (web, TV y teléfono): *"something
funny under 90 minutes we haven't seen"*, *"comedii românești din anii 2000"*, *"like Inception but lighter"*. Un
analizador integrado entiende al instante la duración, las décadas y los años, los géneros y los estados de ánimo, si se ha visto o no, las valoraciones, el idioma
hablado, las personas y "como ⟨título⟩". Cuando no consigue explicar todas las palabras y hay un modelo conectado, el modelo
convierte la pregunta en el mismo tipo de filtro (que se comprueba de forma estricta antes de usarlo). Los resultados siempre respetan el acceso a la biblioteca
y los límites parentales de cada usuario.

La **coincidencia semántica** (opcional) también compara la pregunta con las sinopsis y los lemas, así que funcionan descripciones como *"that heist
film with red jumpsuits"*. Actívala, elige de dónde salen los embeddings, guarda, y la tarea **Generar embeddings de búsqueda**
procesa tu biblioteca en segundo plano:

- **Este servidor**: un pequeño modelo en inglés (unos 25 MB) que se descarga la primera vez y se ejecuta en la CPU con el mismo
  runtime que el karaoke con IA. Cuenta con unos 10-20 minutos para 20.000 películas, una sola vez.
- **El servidor del modelo de lenguaje**: su endpoint de embeddings, por ejemplo `nomic-embed-text` o `bge-m3` en Ollama.
  Los modelos multilingües entienden mejor las preguntas en rumano.

## Resúmenes {#recaps}

Cuando alguien vuelve a una serie tras una pausa (7 días por defecto) o empieza una temporada nueva, la página del episodio y
el inicio de la reproducción ofrecen una tarjeta **Anteriormente en…**. Se crea solo a partir de los episodios que esa persona ya vio
antes del que va a reproducir, nunca de los posteriores. Con un modelo es un resumen breve de 3-5 frases; sin él,
es una lista ordenada de las descripciones de esos episodios. Si el episodio tiene una marca de resumen, **Reproducir el clip del resumen** reproduce
solo esa parte. Los resúmenes se guardan en caché por persona y episodio.
