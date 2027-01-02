---
title: Transcodifica hardware e Rileva hardware
summary: Usa la GPU o altri computer per convertire i video, trova il metodo giusto con Rileva hardware e regola le impostazioni di transcodifica.
section: admin
audience: admin
keywords: transcodifica, transcoding, accelerazione hardware, hardware acceleration, altri computer, altro pc, worker, bilanciamento del carico, gpu, scheda video, intel, quick sync, qsv, vaapi, amd, nvidia, nvenc, videotoolbox, raspberry pi, rileva hardware, detect hardware, hevc, av1, tone mapping, hdr, transcodifiche simultanee, preset, preimpostazione, docker, /dev/dri
related: admin-other-computers, hwaccel-problems, admin-adaptive-streaming, why-transcoding
order: 6
---

{{product}} converte (transcodifica) i video solo quando un dispositivo non riesce a riprodurre l'originale. Può farlo la CPU, ma una GPU è molto più veloce e consuma molta meno energia.

## Attivarla {#turning-it-on}

1. Dai a {{product}} l'accesso alla GPU (vedi sotto).
2. Apri **Amministrazione → Impostazioni del server → Transcodifica** e premi **Rileva hardware**.
3. Il server elenca le GPU che vede ed esegue una transcodifica di prova di 2 secondi con ogni metodo (codifica H.264, HEVC e AV1, decodifica hardware, decodifica HEVC a 10 bit e tone mapping HDR). Ogni scheda mostra cosa funziona, con la relativa velocità, oppure l'errore di ffmpeg.
4. Premi **Usa questo** sulla scheda consigliata, poi **Salva modifiche**.

I risultati vengono conservati finché non cambia una GPU, il suo driver o ffmpeg. {{product}} lo controlla a ogni avvio e ogni 6 ore, e prova solo ciò che è diverso (con un altro ffmpeg, tutto). Il controllo ogni 6 ore è l'attività pianificata **Rileva l'hardware di transcodifica** (Amministrazione → Attività pianificate); premi **Esegui ora** lì, oppure **Ripeti il rilevamento** qui, per ripetere tutti i test in qualsiasi momento.

## Più GPU: modalità Avanzata {#several-gpus-advanced-mode}

La modalità **Base** usa un unico metodo hardware per tutto ciò che converte questo server, con la CPU come ripiego. Imposta **Modalità di configurazione** su **Avanzata** per elencare più voci, nell'ordine in cui provarle. Una voce è una GPU con le sue impostazioni; la stessa GPU può comparire più volte con impostazioni diverse, per esempio una preimpostazione veloce per alcuni utenti o librerie e una di qualità per tutto il resto. In **Rileva hardware**, **Aggiungi all'elenco** aggiunge un metodo funzionante come nuova voce.

Ogni nuova transcodifica va a una voce che corrisponde e ha posto; **Bilanciamento del carico**, sotto la tabella, decide quale:

| Per voce | Cosa fa |
|---|---|
| **Transcodifiche massime** | Quante possono essere eseguite contemporaneamente sulla voce. Le voci sulla stessa GPU condividono anche il limite di sessioni della GPU (NVIDIA GeForce: 12 per tutte le schede del computer insieme). |
| **Impostazioni dell'encoder** | Preimpostazioni *Standard*, *Più veloce*, *Qualità superiore* o *Bassa latenza* per l'encoder della GPU. |
| **Decodifica sulla CPU quando questa GPU non può** | Quando la GPU non riesce a decodificare una sorgente (visto in Rileva hardware o in un avvio non riuscito), decodifica sulla CPU e codifica comunque sulla GPU. Se disattivato, quelle sorgenti saltano la voce. |
| **Se non si avvia** | *Prova le voci successive*, oppure *Interrompi* per fermare lì i tentativi. |
| **Condizioni** | Usa la voce solo per alcuni codec di output (H.264, HEVC, AV1), per sorgenti HDR o SDR, sopra o sotto una certa altezza della sorgente, con o senza sottotitoli impressi, oppure per alcuni utenti o librerie. |

**Bilanciamento del carico** decide quale voce con posto libero riceve una nuova transcodifica: *Automatico*, *Riempi nell'ordine dell'elenco*, *Prima la meno occupata* oppure *In proporzione a ogni limite*. Con *Automatico* ogni film va al dispositivo che ha più margine, in base a ciò che {{product}} sa della velocità di ogni dispositivo, del suo lavoro e della rete. Le schede video vengono prima. Ciò che può convertire solo questo server segue allora l'ordine dell'elenco.

**Ripiega sulla CPU** codifica sulla CPU quando nessuna voce può accettare una transcodifica. Con *Automatico*, la CPU di questo server accetta anche un film che converte molto meglio delle voci che hanno posto. Se è disattivato, le voci vengono usate comunque, anche quando sono piene o le loro condizioni non corrispondono. Ma allora un nuovo film viene rifiutato quando solo altri computer potrebbero accettarlo e nessuno di loro ha posto. Con *Automatico* le voci piene non vengono usate neanche allora, tranne per ciò che converte solo questo server: un nuovo film viene rifiutato quando nessuna voce di questo server ha posto per esso e nessun altro computer è abbastanza veloce. Quando nessuna voce è utilizzabile, per esempio perché sono tutte su altri computer e questi sono spenti, la CPU di questo server accetta comunque il film. Con *Automatico*, invece, un nuovo film viene rifiutato quando uno di questi computer è solo in pausa. Un film già in riproduzione non viene mai rifiutato. In entrambi i casi una voce piena può accettare per un po' una transcodifica in più rispetto al suo limite: quando *Auto* torna a una qualità precedente di un film, spesso solo la voce che l'ha creata può continuarla; altrimenti il film si fermerebbe e verrebbe ricaricato.

Le voci riconoscono la scheda dal suo indirizzo PCI, quindi continuano a funzionare quando cambiano i render node o i numeri degli adattatori (una scheda aggiunta o spostata in un altro slot). La dashboard mostra quale voce esegue ogni transcodifica e l'elenco mostra quante ne sono in esecuzione su ciascuna.

## Altri computer {#other-computers}

Altri computer Windows, Linux o Mac possono convertire film per questo server, con o senza scheda video, sia in modalità Base sia in modalità Avanzata. Li trovi in **Altri computer**, nella pagina della transcodifica.

**Un PC Windows:** installaci Vibe Worker e approvalo. [Fai aiutare altri computer](help:admin-other-computers) mostra ogni passo. Poi aiuta *Automaticamente*, e in modalità Avanzata i suoi dispositivi si aggiungono da soli alla fine del tuo elenco, prima le schede video.

**Linux, un Mac o Docker:** abbina il computer con un comando:

1. In **Aggiungi un altro computer**, apri **Linux, Mac o Docker: abbina con un comando**, scrivi un nome, premi **Abbina** e copia il comando che mostra (la chiave viene mostrata una sola volta).
2. Sull'altro computer, installa {{product}} ed esegui quel comando: `vibe worker --server http://your-server:port --key …`. Lascialo in esecuzione, per esempio come servizio.
3. Il computer si connette e testa il suo hardware: ci vuole circa un minuto.
4. Scegli in **Usalo** quando deve aiutare. In modalità Avanzata aggiungi anche i suoi dispositivi al tuo elenco: si trovano nell'elenco **GPU / metodo** di una voce, sotto il nome del computer.

| **Usalo** | Che cosa significa |
|---|---|
| **Automaticamente** | Il computer riceve un film ogni volta che è quello che lo converte meglio. |
| **Solo se il server è occupato** | Riceve un film solo quando nessun altro lo converte con un buon margine. |
| **Mai** | Non riceve film, nemmeno in modalità Avanzata, qualunque cosa ci sia nell'elenco. |

In modalità Base un computer abbinato con un comando non riceve film finché non scegli una delle prime due opzioni. In modalità Avanzata queste due sono diverse solo quando **Bilanciamento del carico** è su *Automatico*: altrimenti decide il tuo elenco.

- Per ogni computer la pagina mostra che cosa sta facendo, quanti film alla volta gestisce all'incirca ciascuno dei suoi dispositivi e quanto è veloce la rete fino a questo server.
- **Metti in pausa** lascia riposare un computer: non riceve nuovi film finché non premi **Continua**. I film che possono cambiare computer senza fermarsi continuano altrove, se c'è posto; gli altri finiscono lì. Se {{product}} su quel computer è troppo vecchio per questo, aggiornalo lì.
- **Transcodifiche simultanee massime** conta solo ciò che converte questo server. Quando il server è a quel limite, gli altri computer possono ancora accettare film.
- Conta anche la rete: una linea da 100 Mbit/s porta circa tre film Full HD alla volta.
- Un computer la cui connessione si interrompe tre volte in un'ora riceve un film solo quando nessun altro lo converte con un buon margine, finché non resiste per un'ora. Quando decide il tuo elenco, viene dopo tutte le altre voci che hanno posto.

L'altro computer legge ogni film da questo server e rimanda indietro la versione convertita, quindi non gli servono cartelle condivise né copie della libreria. TV in diretta, sorgenti remote e sottotitoli di testo da imprimere restano su questo server.

Quando la connessione a un computer si interrompe per poco tempo, il film continua con ciò che è già pronto e quel computer riprende quando ritorna. Se non torna, subentra un altro computer o questo server. Non tutti i film possono cambiare computer a metà, per esempio molti con audio surround o in HEVC: un film così si ferma una volta per un momento e riprende dallo stesso punto. In un'app Jellyfin può terminare con un errore.

## Sottotitoli impressi {#burned-in-subtitles}

Quando un dispositivo non riesce a mostrare da solo una traccia di sottotitoli, il server la disegna nell'immagine. Con VA-API, Quick Sync o NVIDIA, e quando **Rileva hardware** mostra che *Sottotitoli impressi sulla GPU* funziona, questo avviene sulla GPU e il video non la lascia mai, il che è importante per i film in 4K. Altrimenti i sottotitoli vengono disegnati sulla CPU (la GPU continua a decodificare e codificare). Se la sovrimpressione sulla GPU non si avvia, {{product}} passa da solo alla CPU per quello stream. La dashboard mostra *Sottotitoli impressi sulla GPU* o *sulla CPU*.

## Dare la GPU al server {#giving-the-server-the-gpu}

| Configurazione | Cosa fare |
|---|---|
| **Docker, Intel o AMD** | Aggiungi il dispositivo `/dev/dri:/dev/dri`. L'immagine contiene già i driver. |
| **Docker, NVIDIA** | Installa NVIDIA Container Toolkit e dai la GPU al container (`--gpus all`, capability `gpu,video`). `nvidia-smi` deve funzionare all'interno del container. |
| **Servizio Linux** | Aggiungi l'utente del servizio ai gruppi `render` e `video` e installa il driver VA-API. |
| **Windows** | Installa il driver aggiornato della GPU. Non serve altro. |
| **Synology** | Mappa `/dev/dri`. Se il test dice *permission denied*, esegui `sudo chmod 666 /dev/dri/renderD128` (DSM lo reimposta all'avvio; aggiungilo come attività di avvio). |
| **Raspberry Pi 4** | `v4l2m2m`, solo H.264, circa uno stream 1080p. Il Pi 5 non ha un encoder hardware. |

## Quando il server è troppo lento {#too-slow}

{{product}} fa da solo quello che può; non c'è nulla da attivare. Quando un film viene convertito più lentamente di quanto viene riprodotto, quelli che sono molto avanti gli fanno posto. Poi riceve un'impostazione più veloce. Se non basta, continua su un altro computer che aiuta ed è più veloce, oppure riceve un'immagine più piccola. [Buffering e streaming lento](help:buffering#faster-setting) spiega che cosa nota chi guarda e che cosa significano le note in **Amministrazione → Panoramica**.

- I film partono con la tua **Preimpostazione dell'encoder** (più sotto). Quando il processore non sta al passo, si usa *superfast*, a meno che la tua non sia già altrettanto veloce. Con una preimpostazione più lenta di *veryfast*, alcuni film non possono cambiarla durante la riproduzione, spesso quelli con audio surround: un film così continua com'è fino alla fine, e il successivo dello stesso tipo parte con *superfast*.
- Il server ricorda che cosa è servito a un film. Altri dello stesso tipo (stesso codec di output, sopra 1080p o no, HDR o no, con o senza sottotitoli impressi) partono con quello quando sono in corso almeno altrettante conversioni, comprese quelle della TV in diretta e dei download. Quando uno di loro mostra, su almeno cinque minuti di film, che il server ha margine in abbondanza, i successivi riottengono un'immagine più grande o la tua preimpostazione. Con *Auto* spesso è il player ad abbassare prima la risoluzione. Al server possono allora servire alcuni minuti di un film per imparare qualcosa, e a volte non impara nulla.
- Il server lo dimentica quando si riavvia, quando cambi le impostazioni di transcodifica e dopo un nuovo test dell'hardware. Quando è {{product}} a scegliere il computer (in modalità Base con altri computer, o con *Automatico*), un dispositivo che ha avuto bisogno di un'immagine più piccola riceve film della dimensione maggiore solo quando nessun altro li converte con un buon margine. Dura una settimana; poi lì si prova di nuovo un film nella sua dimensione completa.
- Quando un film è troppo lento su un altro computer, passa a uno più veloce, se c'è; altrimenti la sua immagine viene ridotta anche lì. Serve un worker di una delle ultime versioni: dice se a essere lenta è la sua connessione o la sua conversione.
- Anche i film che arrivano da un provider IPTV ricevono l'impostazione più veloce, ma la loro immagine non viene ridotta quando sono lenti: una connessione lenta può sembrare una conversione lenta. Il server non ricorda che cosa è servito a un film così. Quel film inizia però con ciò che è servito agli altri film del server, che può essere un'immagine più piccola.

## Altre impostazioni {#other-settings}

| Impostazione | Cosa fa |
|---|---|
| **Abilita la transcodifica** | Se disattivata, i dispositivi devono riprodurre l'originale o un remux. |
| **Codec di output preferiti**, **Consenti la codifica HEVC**, **Consenti la codifica AV1** | Con un encoder hardware, i dispositivi che riproducono HEVC o AV1 li ricevono a circa due terzi del bitrate H.264. Mai codificati sulla CPU. |
| **Transcodifiche simultanee massime** | Quante ne converte questo server contemporaneamente. Ciò che convertono [altri computer](help:admin-transcoding#other-computers) non conta. Le transcodifiche in più restano in attesa o vengono rifiutate, ma un film già in riproduzione continua. |
| **Preimpostazione dell'encoder** | Solo codifica sulla CPU: le preimpostazioni più veloci usano meno CPU ma danno un'immagine meno nitida. Quando un film non sta al passo, quel film o il successivo dello stesso tipo ne riceve una più veloce (vedi [sopra](help:admin-transcoding#too-slow)). |
| **Tone mapping da HDR a SDR** e **Tone mapping sulla GPU quando possibile** | Mantiene i colori corretti sugli schermi SDR. |
| **Curva di tone mapping** | Come la luminosità HDR viene compressa in SDR: BT.2390, BT.2446 Method A, Spline, SMPTE ST 2094-40 e ST 2094-10, Hable, Reinhard, Möbius, Clip, Linear o Gamma. *Automatico* mantiene il valore predefinito di ogni percorso. libplacebo (Vulkan) ha tutte le curve; i percorsi CPU e OpenCL hanno Hable, Reinhard, Möbius, Clip, Linear e Gamma (e BT.2390 con jellyfin-ffmpeg); VA-API e Quick Sync usano sempre la curva del driver. Un percorso senza la curva scelta usa quella predefinita. **Curva per formato HDR** ne imposta una diversa per HDR10, HDR10+, HLG o Dolby Vision. |
| **Tone mapping per anteprime di scorrimento e miniature** | I film HDR ottengono colori corretti nelle anteprime della barra di avanzamento e nelle miniature degli episodi, invece che grigi e slavati. Le anteprime create in precedenza vengono rigenerate alla successiva esecuzione di **Genera anteprime di scorrimento**. |

Se una curva di tone mapping scelta non funziona (una versione meno recente di libplacebo potrebbe non avere tutte le curve), {{product}} riprova con la curva predefinita. Se una transcodifica hardware non si avvia, {{product}} riprova automaticamente in software e mostra *"Transcodifica hardware non riuscita, usato il software"* nella dashboard. Vedi [La transcodifica hardware non funziona](help:hwaccel-problems).
