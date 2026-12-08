---
title: Funzionalità IA (modello linguistico, sottotitoli automatici, Chiedi, riassunti)
summary: Collega un unico modello linguistico per tutte le funzionalità IA, genera sottotitoli di notte con il riconoscimento vocale, attiva la ricerca semantica e i riassunti delle serie.
section: admin
audience: admin
keywords: ia, ai, llm, modello linguistico, language model, ollama, openai, groq, gemini, whisper, whisper.cpp, riconoscimento vocale, speech to text, trascrizione, sottotitoli automatici, generati automaticamente, tradurre, traduzione, rumeno, embedding, ricerca semantica, chiedi, ask, riassunto, recap, nelle puntate precedenti, finestra notturna
related: admin-transcoding, admin-storage, admin-backups
order: 19
---

**Amministrazione → IA** raccoglie tutto ciò che riguarda l'IA in {{product}}. Ogni funzionalità funziona anche senza un
modello linguistico; il modello le rende solo più intelligenti. Niente qui è obbligatorio.

## Il modello linguistico {#the-language-model}

Un unico modello è condiviso dal DJ IA, da Chiedi, dai riassunti e dalla traduzione dei sottotitoli (prima si
configurava nel DJ IA: il modello del DJ che avevi è stato spostato qui automaticamente).

- **Ollama** o un altro server self-hosted (LM Studio, llama.cpp, LocalAI, vLLM) è gratuito e privato. Un modello da 3B
  basta per il DJ e per Chiedi; per la **traduzione dei sottotitoli in rumeno** usane uno più grande (7-8B o più), oppure
  un servizio in hosting.
- I servizi in hosting con piani gratuiti (Groq, Gemini, OpenRouter, Mistral, Cerebras) o prezzi molto bassi (DeepSeek,
  OpenAI) richiedono una chiave API. La chiave è di sola scrittura: non viene mai più mostrata.
- Il **limite giornaliero** conta insieme le chiamate di tutte le funzionalità. Oltre il limite, ogni funzionalità torna
  silenziosamente al suo comportamento integrato fino a mezzanotte (UTC). 0 significa nessun limite.
- Premi **Prova il modello** dopo aver salvato.

Cosa riceve un servizio in hosting: le richieste al DJ con i titoli dei brani, le domande a Chiedi, le descrizioni degli
episodi da riassumere e le righe dei sottotitoli da tradurre. Nient'altro della tua libreria.

**Decide ogni persona.** Un servizio su questo computer o sulla rete locale (Ollama, Piper, un server self-hosted) viene
usato per tutti. Uno ospitato viene usato per qualcuno solo dopo il suo consenso: le app per telefono e TV lo chiedono
prima del primo uso di Chiedi, del DJ con IA o di un riassunto, indicando ogni servizio ospitato, e chiunque può cambiare
risposta in **Impostazioni → Servizi di IA** nell’app. Finché qualcuno non risponde in un’app, le sue richieste dalle app
usano solo i servizi locali o il comportamento di base di ogni funzione. L’app web continua a usare tutti i servizi per
chi non ha risposto.

In **Funzionalità** puoi attivare o disattivare uno per uno Chiedi, i riassunti, i sottotitoli automatici e l'uso del
modello da parte del DJ.

## Sottotitoli automatici {#automatic-subtitles}

L'attività **Genera i sottotitoli mancanti** è l'*ultima risorsa*: sceglie solo i titoli che ancora non hanno un
sottotitolo nelle tue lingue dopo che l'attività **Scarica i sottotitoli mancanti** ha avuto 12 ore per trovarne uno. È
disattivata per impostazione predefinita.

Per ogni titolo prende la traccia principale dei dialoghi (non il commento), la converte in audio mono a 16 kHz, la
divide in corrispondenza delle pause, esegue il riconoscimento vocale su ogni pezzo, sistema i tempi e scrive un file
SRT. Se il film è in una lingua diversa da quella che vuoi, le righe vengono tradotte dal modello linguistico a blocchi
(i tempi non lasciano mai il server, gli a capo vengono mantenuti, il rumeno ottiene le giuste ș e ț). L'inglese è
l'eccezione: whisper traduce in inglese da solo, senza bisogno di un modello. Il risultato passa per la stessa pulizia
dei sottotitoli scaricati e compare in ogni player come **Generati automaticamente (IA)**, elencato dopo i sottotitoli
scaricati e incorporati.

### Motori {#engines}

- **whisper.cpp su questo server** (gratuito). Su Windows premi **Scarica whisper.cpp** per ottenere il programma della
  release ufficiale, poi **Scarica il modello** che hai scelto. Su Linux o macOS installa whisper.cpp dal tuo gestore di
  pacchetti (per esempio `brew install whisper-cpp`) oppure compilalo. Se `whisper-cli` non è nel PATH, imposta la
  variabile d'ambiente `VIBE_WHISPER` con il suo percorso completo e riavvia {{product}} (per sicurezza, le pagine di
  amministrazione non possono scegliere un programma da eseguire). Le build più vecchie chiamano il programma `main`.
- **API speech-to-text**: qualsiasi endpoint `/audio/transcriptions` compatibile con OpenAI, per esempio un server
  faster-whisper self-hosted (`http://localhost:8000/v1`) oppure OpenAI.

### Quanto ci vuole su una CPU? {#how-long-does-it-take-on-a-cpu}

Valori indicativi per whisper.cpp su una moderna CPU desktop Intel a 6 core con 3-4 thread (il valore predefinito è metà
dei tuoi core, così la riproduzione resta fluida). Le CPU più vecchie o dei portatili possono essere 2-3 volte più
lente. Quick Sync non aiuta il riconoscimento vocale.

| Modello | Download | Velocità | Un film di 2 ore | Qualità |
|---|---|---|---|---|
| tiny | 75 MB | ~20-40× il tempo reale | ~3-6 min | Approssimativa; nomi e battute sussurrate ne risentono |
| base | 142 MB | ~10-20× il tempo reale | ~6-12 min | Buona scelta predefinita per una CPU |
| small | 466 MB | ~3-6× il tempo reale | ~20-40 min | Nettamente migliore |
| medium | 1.5 GB | ~1-2× il tempo reale | ~1-2 ore | La migliore tra queste; solo per le esecuzioni notturne |

La traduzione aggiunge qualche minuto per film con un modello in hosting veloce, e può richiedere molto di più con un
grande modello locale su CPU. Una finestra notturna di 6 ore con il modello **base** elabora circa 25-50 film.

### Finestra notturna, priorità e avanzamento {#night-window-priority-and-progress}

I lavori partono solo all'interno della finestra notturna (predefinita 01:00-07:00, ora del server), uno alla volta, con
priorità di processo bassa. Alla fine della finestra il lavoro in corso si mette in pausa e riprende la notte successiva
dall'ultimo pezzo completato; un riavvio fa lo stesso. **Esegui ora** elabora subito la coda, ignorando la finestra. La
pagina IA mostra la coda, il lavoro in corso con l'avanzamento e una stima del tempo rimanente, e ciò che è stato fatto
di recente (con il motivo quando un titolo è stato saltato, per esempio "serve un modello linguistico per tradurre").

Puoi anche generare un singolo titolo su richiesta: apri **Trova sottotitoli online** nella sua pagina e scegli **Genera
con l'IA**.

## Chiedi {#ask}

Chiedi permette a ognuno di cercare con parole proprie, in inglese o in rumeno, dalla pagina di ricerca (web, TV e
telefono): *"qualcosa di divertente sotto i 90 minuti che non abbiamo visto"*, *"comedii românești din anii 2000"*,
*"tipo Inception ma più leggero"*. Un parser integrato capisce all'istante durata, decenni e anni, generi e atmosfere,
visto o no, valutazioni, lingua parlata, persone e "tipo ⟨titolo⟩". Quando non riesce a spiegare ogni parola e un
modello è collegato, il modello trasforma la domanda nello stesso tipo di filtro (controllato rigorosamente prima di
essere usato). I risultati rispettano sempre l'accesso alle librerie e i limiti del controllo genitori di ogni utente.

La **corrispondenza semantica** (facoltativa) confronta la domanda anche con trame e tagline, così funzionano
descrizioni come *"quel film di rapine con le tute rosse"*. Attivala, scegli da dove arrivano gli embedding, salva, e
l'attività **Crea gli embedding di ricerca** elabora la tua libreria in background:

- **Questo server**: un piccolo modello inglese (circa 25 MB) scaricato al primo utilizzo ed eseguito sulla CPU con lo
  stesso runtime del karaoke IA. Calcola circa 10-20 minuti per 20.000 film, una volta sola.
- **Il server del modello linguistico**: il suo endpoint per gli embedding, per esempio `nomic-embed-text` o `bge-m3` su
  Ollama. I modelli multilingue gestiscono meglio le domande in rumeno.

## Riassunti {#recaps}

Quando qualcuno torna a una serie dopo una pausa (7 giorni per impostazione predefinita) o inizia una nuova stagione, la
pagina dell'episodio e l'inizio della riproduzione propongono una scheda **Nelle puntate precedenti…**. Viene creata solo
dagli episodi che quella persona ha già visto prima di quello che sta per riprodurre, mai da quelli successivi. Con un
modello è un breve riassunto di 3-5 frasi; senza, è un elenco ordinato delle descrizioni di quegli episodi. Se
l'episodio ha un marcatore di riassunto, **Riproduci la clip riassuntiva** riproduce solo quella parte. I riassunti
vengono memorizzati nella cache per persona ed episodio.
