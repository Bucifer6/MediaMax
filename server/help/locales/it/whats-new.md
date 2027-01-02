---
title: Novità di {{product}} {{version}}
version: 1.0.69
---

**Vibe Worker: un secondo PC aiuta con i tuoi film · 1.0.69**

- **I film si fermano a caricare perché il PC o il NAS su cui gira Vibe è troppo lento? Ora può aiutare un altro PC di casa.** Quando un dispositivo non può riprodurre un film così com'è, Vibe lo converte, ed è un lavoro pesante. Con il nuovo programma **Vibe Worker** può farlo al suo posto un PC con Windows 10 o 11, con o senza scheda video. Non conserva copie dei tuoi film.
- **Non hai un secondo PC?** Allora non devi fare nulla. Il tuo server ora risponde ai PC di casa che lo cercano.
- **Come aggiungere un PC.** Su quel PC apri Vibe in un browser come amministratore e vai in **Amministrazione → Impostazioni del server → Transcodifica → Altri computer**. In **Aggiungi un altro computer** scarica Vibe Worker e installalo. Se Windows avvisa di un autore sconosciuto, premi **Ulteriori informazioni** e poi **Esegui comunque**. Nella pagina che si apre premi **Inizia**, poi **Connetti**: compare un codice. Premi **Approva** in **Amministrazione → Panoramica** se lì il codice è lo stesso. Il server non viene trovato, come succede spesso con Docker? Premi **Scrivi l'indirizzo**. L'articolo della guida *Fai aiutare altri computer* spiega ogni passaggio.
- **Non dà fastidio.** Ciò che fai su quel PC viene prima. Se vuoi, aiuta solo quando nessuno usa il PC. A batteria non accetta nuovi film, e **Metti in pausa** lo lascia riposare.
- **Si aggiorna insieme al tuo server,** appena non sta convertendo nessun film. Se gli aggiornamenti automatici sono disattivati, premi **Aggiorna** accanto al PC.
- **Il tuo server è un PC Windows?** Il programma di installazione aggiunge una regola del firewall, così gli altri PC di casa possono trovarlo. Avvisa anche quando altre persone potrebbero modificare la cartella in cui è installato Vibe, e ne indica una più sicura.
- **L'app per telefono 1.0.56** mostra quando un PC chiede di aiutare. Lì puoi approvarlo, e anche aggiungere e aggiornare i PC.
- **Buono a sapersi.** Se è attivo *Smart App Control* (Controllo intelligente delle app), Windows può rifiutare Vibe Worker. Un PC in standby non può aiutare. Se un PC si scollega mentre converte un film, il film può fermarsi per un momento, su iPhone, iPad o Apple TV fino a 30 secondi. In un'app Jellyfin può terminare con un errore. Un PC aiuta già con un comando? Continua come prima, ma lì non usare mai tutti e due insieme.
- **Che cosa non abbiamo potuto provare.** Il server e Vibe Worker hanno sempre funzionato sullo stesso computer, senza scheda video, mai su due PC veri, e nessun film è stato provato su un telefono o una TV veri. Non abbiamo provato nemmeno i portatili che funzionano a batteria, i PC che vanno in standby o si riavviano durante un aggiornamento, né il primo aggiornamento vero. Se qualcosa non va, imposta **Usalo** su *Mai* per quel PC o disinstalla Vibe Worker: allora il tuo server converte i film da solo. E faccelo sapere.

**Meno memoria dopo gli accessi · 1.0.68**

- **Vibe non trattiene più memoria dopo gli accessi.** Riguarda i server su Linux e in Docker. Ogni password o PIN controllato poteva lasciare occupata un po' di memoria fino al riavvio del server, col tempo fino a circa 1 GB. Ora non ne resta quasi nulla.
- **Una nuova password o un nuovo PIN vale da subito.** Viene rifiutato anche un dispositivo che proprio in quel momento sta eseguendo l'accesso con i dati precedenti.
- **Non devi fare nulla.** Password, PIN e dispositivi che hanno già eseguito l'accesso restano come sono, e l'accesso è veloce come prima.

**I film vanno al computer che ha più margine · 1.0.67**

- **Riguarda le case in cui più di un computer converte i film.** Con un solo server e nessun aiutante, i film vengono convertiti come prima.
- **Vibe sa quanto è veloce ogni computer.** Per saperlo mette alla prova ogni computer che aiuta, con le sue schede video e il suo processore, e anche la rete che lo collega. Poi impara dai film. Un nuovo film va al computer che lo converte meglio, e a uno troppo lento per quel film solo se nessuno è abbastanza veloce.
- **Un film troppo lento cambia computer, se può.** Quando un computer resta indietro, uno più veloce continua il film. Non tutti i film possono cambiare computer a metà, per esempio molti con audio surround o in HEVC: un film così resta dov'è.
- **Funziona anche in modalità Base.** Apri **Amministrazione → Impostazioni del server → Transcodifica** e cerca **Altri computer** (prima si chiamava *Worker remoti*). In **Usalo** scegli quando deve aiutare ogni computer: *Automaticamente*, *Solo se il server è occupato* o *Mai*. In modalità Base un computer non riceve film finché non hai scelto.
- **In modalità Avanzata decide il tuo elenco, come prima.** Se vuoi che scelga Vibe, imposta **Bilanciamento del carico** su *Automatico*.
- **Metti in pausa** lascia riposare un computer, per esempio mentre qualcuno ci gioca. Non riceve nuovi film finché non premi **Continua**.
- **Transcodifiche simultanee massime** ora conta solo ciò che converte il server stesso. Quando ha raggiunto quel limite, altri computer possono ancora prendere film.
- **Aggiorna anche gli altri computer.** Quelli con una versione precedente continuano ad aiutare, ma Vibe non può misurare quanto sono veloci e non puoi metterli in pausa.
- **L'app per telefono 1.0.55** mostra le stesse cose: che cosa sta facendo ogni computer, *Usalo* e *Metti in pausa*.
- **Che cosa non abbiamo potuto provare.** Abbiamo fatto le prove con tre programmi su un solo computer Linux e con una rete rallentata da noi, non con schede video vere né con due PC veri. Se i film che uno dei tuoi computer converte vanno a scatti, imposta quel computer su *Mai* e faccelo sapere.

**Sottotitoli subito dopo un salto · 1.0.66**

- **Salta molto avanti e i sottotitoli compaiono in pochi secondi.** Si tratta dei sottotitoli contenuti in un film grande che Vibe non ha ancora letto fino alla fine. Quando un film così era in riproduzione da un po', Vibe cercava nuove righe solo ogni 10 secondi, e dopo un salto potevano volerci 20 secondi o più. Ora le cerca appena smetti di saltare: sulle TV Samsung, LG e Hisense e nel browser. Nelle nostre prove, il primo sottotitolo è comparso da 2 a 7 secondi dopo il salto, invece che da 9 a 24.
- **L'app per telefono 1.0.54** fa lo stesso, sui telefoni e su Android TV, Fire TV e Apple TV. Lì compaiono in pochi secondi anche i sottotitoli che attivi a metà film.
- **Che cosa non abbiamo potuto provare.** Abbiamo fatto le prove in Chrome, impostato come una TV Samsung, e non su una TV o un telefono veri.

**Sottotitoli che compaiono subito · 1.0.65**

- **I sottotitoli contenuti in un film non impiegano più minuti a comparire.** Spesso Vibe li tratteneva finché non aveva letto tutto il film, e con un file grande su un NAS ci vuole tempo. Ora ogni riga compare appena Vibe l'ha letta: sulle TV Samsung, LG e Hisense, nel browser e nelle app per telefono e TV.
- **Anche quando riprendi un film.** Quando continui un film da metà, Vibe legge prima i 20 minuti successivi a quel punto, invece di tutto ciò che viene prima. Nella nostra prova, con un film che richiede 45 secondi per essere letto, il primo sottotitolo è comparso dopo 3 secondi invece di 47.
- **Anche quando salti molto avanti o attivi i sottotitoli a metà film,** su quelle TV e nel browser. Nell'app per telefono e su Android TV, Fire TV e Apple TV può volerci ancora un po'.
- **Che cosa resta come prima.** Chromecast, Roku, DLNA, le app Jellyfin e il player di Vibe su Android caricano il sottotitolo tutto in una volta, quindi lì compare ancora solo quando il film è stato letto. I film di un provider IPTV vengono letti solo dall'inizio.
- **Che cosa non abbiamo potuto provare.** Abbiamo fatto le prove in Chrome, impostato come una TV Samsung, e non su una TV vera.

**Film che superano una connessione interrotta · 1.0.64**

- **Un film continua anche quando un worker si scollega.** Quando si interrompe la connessione con un altro computer che converte per Vibe, quel computer continua a convertire per due minuti al massimo e il film va avanti con ciò che è già pronto. Se non torna, subentra il computer successivo del tuo elenco. Serve la nuova versione da entrambe le parti: aggiorna prima il server, poi i worker.
- **Alcuni film si fermano una volta per un momento.** Non tutti i film possono cambiare computer a metà: per esempio, molti con audio surround o in HEVC non ci riescono. Un film così riparte da solo dallo stesso punto, con lo stesso audio e gli stessi sottotitoli. Su iPhone, iPad o Apple TV possono volerci fino a 30 secondi. Su Android, invece, il player di Vibe mostra la sua schermata di errore: scegli *Riproduci con il player standard* per continuare. In un'app Jellyfin il film può terminare con un errore.
- **Una scheda video che smette di funzionare non rovina più i film successivi.** Vibe la mette da parte, continua con le altre schede o con il processore e la prova di nuovo da solo finché non funziona. **Amministrazione → Impostazioni del server → Transcodifica** dice di quale scheda si tratta e da quando.
- **La scheda giusta su un PC che ne ha due.** Su Windows, una scheda NVIDIA accanto a un'altra scheda video ora viene riconosciuta e si può usare. Se Vibe converte già con l'altra scheda, apri **Amministrazione → Impostazioni del server → Transcodifica** e, in **Rilevamento hardware**, premi **Usa questo** sulla scheda NVIDIA, poi **Salva modifiche**. Vibe si accorge da solo delle schede e dei driver nuovi, all'avvio e ogni sei ore.
- **Fino a 12 film alla volta sulle schede NVIDIA** invece di 8, in totale per tutto il PC.
- **Una rete lenta non viene più scambiata per un computer lento.** Quando un film arriva lentamente a un worker, Vibe non passa più inutilmente a un'impostazione più veloce.
- **Salti con una connessione lenta.** Nel browser, due salti ravvicinati potevano lasciare l'immagine ferma. Ora il film riprende dopo qualche secondo.
- **Aggiungere un worker** richiede un amministratore che abbia eseguito l'accesso. Uno script non può più farlo con una chiave API. I worker che hai già aggiunto continuano a funzionare.
- **Installazione su Windows.** Quando Vibe non è installato in Program Files, ora solo gli amministratori possono modificare la cartella del programma, anche in modalità app nell'area di notifica. Su un'unità senza permessi, come exFAT, questa protezione non è possibile: lì l'app nell'area di notifica non si aggiorna più da sola, e **Aggiorna ora** chiede l'autorizzazione sul PC. Per evitarlo, disinstalla Vibe (conservando i tuoi dati) e installalo di nuovo in Program Files. E se la tua cartella dei dati è un'intera unità o l'intera cartella utente di qualcuno, come `C:\Users\Anna`, la disinstallazione non la elimina mai.
- **Che cosa non abbiamo potuto provare.** Abbiamo fatto le prove con film creati apposta, in Chrome e su computer Linux e Windows senza scheda video. Quindi nulla di ciò che riguarda le schede video è stato provato su una scheda vera. Non abbiamo fatto prove nemmeno su iPhone, TV e Roku, né con le app Jellyfin.
- **L'app per telefono 1.0.53** mostra nella sua pagina Transcodifica quale scheda video è messa da parte.

**Sottotitoli e audio che corrispondono al file · 1.0.63**

- **Un film o un episodio che hai modificato viene riprodotto con le tracce che ha adesso.** Quando uno strumento toglieva dei sottotitoli da un file, o quando sostituivi il file, Vibe continuava a proporre i vecchi sottotitoli fino alla scansione successiva, e quelli non si caricavano. Ora Vibe si accorge della modifica quando premi **Riproduci** e prima rilegge il file. L'audio o i sottotitoli che avevi scelto vengono ritrovati. Se non ci sono più, decidono le tue impostazioni della lingua.
- **Un film ancora in copia quando Vibe lo ha scansionato** si può riprodurre appena la copia è completa, senza un'altra scansione.
- **Alcune cose aspettano ancora la scansione successiva:** DLNA e Play To, e i brani e i video musicali che hai modificato. Per farla adesso, premi **Scansiona** accanto alla libreria in **Amministrazione → Librerie**.
- **Riprendere un download o una riproduzione diretta funziona con tutti i file.** Con circa 1 file su 2.000 si ricominciava dall'inizio.

**Film e serie eliminati lasciano subito la tua libreria · 1.0.62**

- **Ciò che elimini in Radarr o Sonarr si vede subito in Vibe.** Quando eliminavi un film in Radarr o una serie in Sonarr, Vibe poteva andare in errore ricevendo l'avviso, e il titolo restava fino alla scansione completa successiva. Ora Vibe controlla subito la cartella di quel titolo e lo rimuove se i suoi file non ci sono più. Se hai tenuto i file, il titolo resta.
- **I titoli eliminati che compaiono ancora** spariscono con la prossima scansione completa, che parte ogni 6 ore se non hai cambiato l'intervallo. Per farlo adesso, premi **Scansiona** accanto alla libreria in **Amministrazione → Librerie**.

**Correzioni di sicurezza · 1.0.61**

- **Correzioni dopo un controllo completo del codice di Vibe.** Ti consigliamo di aggiornare. Ecco che cosa potresti notare.
- **Sottotitoli, testi e descrizioni dei libri accanto ai tuoi file.** Vibe li legge solo dalle cartelle che serve. Un file che in realtà è un collegamento ai dati di Vibe o a file di sistema viene ignorato.
- **Accesso.** Le richieste di accesso hanno un limite di dimensione. Nelle app Subsonic, le password sbagliate da un indirizzo non ti bloccano più ovunque. Un'approvazione Quick Connect non ancora usata termina quando cambi la password.
- **TV in diretta.** Un flusso diretto rispetta gli orari di visione e il limite di flussi, e si ferma quando finiscono gli orari. L'indirizzo della guida contenuto in una playlist deve essere un indirizzo web, e le playlist oltre 256 MB o le guide oltre 2 GB vengono rifiutate.
- **Scopri** mostra un titolo come disponibile solo se puoi aprirlo. I profili bambini che non possono richiedere nulla non hanno più Scopri.
- **Riproduzione sui tuoi dispositivi.** Solo chi sta guardando e gli amministratori vedono che cosa riproduce una TV o un altoparlante. Gli altri vedono che è in uso.
- **App per telefono 1.0.52.** Un link non può più cambiare l'indirizzo di un server salvato nell'app. Se il tuo server si è spostato, aggiungi tu il nuovo indirizzo.

**Auto si ferma meno con un server lento · 1.0.60**

- **Auto sa quando a essere lento è il server.** Quando il server convertiva un film un po' più lentamente della riproduzione, Auto dava la colpa alla tua connessione, buttava via quello che era già caricato e cambiava risoluzione di continuo. Ora aspetta un momento quando un'impostazione più veloce è in arrivo. Se niente rende più veloce il server, scende di un livello e tiene quello che è già caricato. Nella nostra prova l'immagine è rimasta ferma 1,3 secondi nei primi quattro minuti, invece di 11-25. Funziona nel browser e nelle app TV per Samsung, LG e Hisense.
- **Il messaggio dice perché.** Per esempio *"Qualità ridotta a 720p perché il server converte troppo lentamente"*. Prima diceva sempre che era la connessione.
- **Il film successivo parte bene più spesso.** Quando Auto lascia una risoluzione perché il server era troppo lento, Vibe se lo ricorda, e i film successivi dello stesso tipo partono con quello che il server riesce a gestire, anche nelle app per telefono e TV. Una connessione lenta non conta.
- **Per risalire ci vuole di più.** Dopo un passo del genere Auto aspetta che il server abbia avuto margine in abbondanza per cinque minuti di film. Su un server che arriva solo a metà della velocità del film, il primo film resta ancora fermo a lungo; in quello successivo le pause sono molto più brevi.

**Chiavi API che restano al loro posto · 1.0.59**

- **Un reindirizzamento non porta più con sé la chiave.** Quando l'indirizzo di un servizio nelle tue impostazioni reindirizza a un altro server, quel server non riceve più la chiave API del servizio. Vale per Radarr, Sonarr, Lidarr, Readarr, Bazarr, Gotify, Anthropic, Gemini, ElevenLabs, OpenSubtitles, Subs.ro, Schedules Direct e IntroDB. Un indirizzo che passa solo da http a https, con lo stesso nome, funziona come prima.
- **L'errore dice dove porta l'indirizzo.** Mostra il server a cui reindirizza, così puoi inserire l'indirizzo a cui il servizio risponde direttamente. Se vedi questo errore dopo l'aggiornamento, quel server potrebbe aver già ricevuto la chiave in passato: creane una nuova nel servizio stesso.
- **Plugin di esempio per Jellyfin, Emby e Plex.** La stessa correzione è nella versione 1.0.1 di Other media servers. Non fa parte di questo aggiornamento: se hai installato il plugin, installa la nuova versione dal codice sorgente di Vibe.

**Film che continuano anche quando il server è occupato · 1.0.58**

- **I film si fanno posto a vicenda.** Quando un film parte, salta a un altro punto o sta per fermarsi, le altre conversioni che sono già molto avanti vanno in pausa per un momento. Il film che ha bisogno del server ne ha di più a disposizione, e gli altri continuano con ciò che è già pronto.
- **Un'impostazione più veloce per i film convertiti troppo lentamente.** Quando il processore non riesce a convertire un film al ritmo della riproduzione, Vibe continua con un'impostazione più veloce, oppure fa partire così il film successivo dello stesso tipo. L'immagine resta quasi uguale e non devi attivare nulla.
- **Poi un'immagine più piccola.** Se non basta, l'immagine viene ridotta, ma mai sotto 360p. In Chrome, Edge e browser simili può succedere a metà film, con Originale o una qualità scelta da te; altrove il film successivo dello stesso tipo parte con un'immagine più piccola. Con Auto è sempre il player a scegliere la risoluzione, spesso prima che intervenga il server, e a Vibe possono servire alcuni minuti di un film per imparare qualcosa.
- **Vibe ricorda che cosa può fare il tuo server.** I film successivi dello stesso tipo partono con ciò che ha funzionato, e Motivo in Statistiche per nerd lo dice quando questo significa un'immagine più piccola. Quando il server ha margine in abbondanza, ripartono con un'immagine più grande. Un riavvio o una modifica delle impostazioni di transcodifica cancella tutto questo.
- **Amministrazione → Panoramica dice che cosa è lento.** Segnala un film passato a un'impostazione più veloce o a un'immagine più piccola, un disco o una condivisione di rete troppo lenti e il 4K HDR troppo pesante per il processore.
- **Il rilevamento dell'hardware non blocca più il server.** I film continuano mentre Vibe cerca le schede video, anche quando uno degli strumenti che interroga non risponde.
- **App per telefono 1.0.51.** Amministrazione → Panoramica mostra queste note nella tua lingua.

**Film più fluidi e una radio che non gira in tondo · 1.0.57**

- **Parte un'altra copia invece di una conversione.** Quando un film ha più di un file e il tuo dispositivo non può riprodurre il migliore così com'è, Vibe ora riproduce una copia equivalente che può riprodurre: lo stesso montaggio, con la tua lingua e i tuoi sottotitoli, e un audio con altrettanti canali. Parte prima e al server non costa quasi nulla. Su uno schermo 4K una copia 1080p è considerata sufficiente; scegli 4K · 40 Mbps nel menu della qualità per far convertire comunque il file 4K.
- **Un salto non fa più ricominciare la conversione.** Mentre guardi, Vibe conserva le parti del film già convertite. Se torni a una di queste, parte subito, e la conversione continua dalla prima parte che manca.
- **Le conversioni superano i problemi da sole.** Quando un altro computer che converte per Vibe si disconnette, una condivisione di rete sparisce per un minuto o due o il disco dei video convertiti è pieno, il film riprende appena possibile. Amministrazione → Panoramica avvisa quando quel disco è pieno.
- **Le conversioni fanno una pausa anche su Windows.** Quando ci sono circa 3 minuti già pronti davanti a te, la conversione va in pausa, come faceva già sugli altri sistemi, e il tuo PC può riposare. In cambio, un salto di oltre 3 minuti circa richiede più o meno 2 secondi o di più, e la scheda video e il file del film restano in uso finché guardi.
- **Radio ed Endless non girano più intorno agli stessi brani.** Gli artisti ora si alternano, quindi ne senti molti di più. Quando è stato riprodotto tutto ciò che è adatto, la musica continua con quello che hai sentito più tempo fa. E quando riapri il player, una radio continua appena premi Riproduci.
- **Ogni copia ha il suo sottotitolo.** Quando un titolo ha più di un file, l'attività Scarica i sottotitoli mancanti ora trova quello adatto a ciascuno e non scarica più di nuovo lo stesso.
- **L'app per telefono 1.0.50** riproduce un'altra copia allo stesso modo, su telefoni, Android TV e Fire TV. Inoltre, dopo un salto un Chromecast in pausa resta in pausa.
- **Per ora niente nuovi download per Mac.** Da questa versione il server esce per Windows, Linux e Docker; la 1.0.56 resta l'ultima per Mac.

**Menu leggibili sulla TV · 1.0.56**

- **Elenchi a grandezza piena sulla TV.** Sulle TV Samsung, LG e Hisense, Genere, Anno, l'ordinamento e tutti gli altri menu a discesa ora aprono un elenco grande al centro dello schermo, posizionato sulla scelta attuale. Prima la TV li disegnava come una striscia sottile in un angolo, con le scelte tagliate. OK sceglie e Indietro chiude; funzionano anche il telecomando con puntatore di LG e il telefono usato come telecomando.
- **Le pressioni rapide arrivano al posto giusto.** Le finestre di dialogo ora compaiono subito sulla TV. Una pressione subito dopo l'apertura poteva spostarsi nella pagina dietro.

**Correzioni per le app per telefono e TV · 1.0.55**

- **App per telefono 1.0.49: meno arresti e blocchi.** Le app per telefono e TV passano a React Native 0.88.2, che corregge diversi arresti e blocchi rari su iPhone e Android e l'ultima riga di un testo che spariva su Android 15 e versioni successive.
- **Base Docker più recente.** L'immagine Docker è costruita sull'ultimo aggiornamento della sua immagine di base Node.js.

**Aggiornamento dell'app per telefono · 1.0.54**

- **App per telefono 1.0.48: componenti aggiornati.** La navigazione, le notifiche, l'archiviazione sicura e la gestione della tastiera dell'app passano alle ultime versioni. Non cambia nulla nel modo in cui usi l'app e il server funziona come prima.

**Importazione più veloce delle guide TV · 1.0.53**

- **Le guide TV si caricano più in fretta.** Vibe legge le guide XMLTV di grandi dimensioni diverse volte più velocemente di prima.
- **Accenti corretti in più guide.** Vibe ora rispetta la codifica del testo indicata dal file della guida, quindi le guide in codifiche più vecchie come ISO-8859-1 mostrano bene gli accenti. Se gli accenti di una guida appaiono sbagliati dopo questo aggiornamento, il file indica la codifica errata: chiedi al fornitore di correggerla.

**Componenti aggiornati · 1.0.52**

- **Componenti più recenti.** Il server web (Fastify), la sua gestione dei file caricati e la navigazione tra le pagine del sito web (React Router) ricevono le ultime correzioni. Non cambia nulla nel modo in cui usi Vibe; le app per telefono e TV restano le stesse.

**Più app Jellyfin: app per telefono, musica e TV in diretta · 1.0.51**

- **Le app Jellyfin ufficiali per telefono e il sito web di Jellyfin.** Con Amministrazione → App Jellyfin attivo, Jellyfin per Android, Jellyfin Mobile per iOS e il sito web di Jellyfin in /jellyfin/web ora funzionano con Vibe, insieme ad Android TV e Swiftfin. Vibe scarica il sito web la prima volta che attivi la funzione; Amministrazione → App Jellyfin ne mostra l'avanzamento, e c'è un modo per installarlo da un file quando il server non può raggiungere internet. Dovrebbero funzionare anche Findroid, Streamyfin e Infuse.
- **Musica nelle app Jellyfin.** Album, artisti, brani, generi e playlist, con i testi, gli Instant Mix dalla radio di Vibe e playlist che puoi creare e modificare. Le riproduzioni contano una volta sola e finiscono nella tua cronologia e su Last.fm o ListenBrainz proprio come in Vibe. Android Auto funziona tramite Jellyfin per Android.
- **TV in diretta nelle app Jellyfin.** I canali nell'ordine che hai scelto, con i preferiti, la guida e i canali che si riproducono tramite la condivisione dei sintonizzatori di Vibe. Registra un programma o un'intera serie (diventa una regola di registrazione di Vibe) e guarda le tue registrazioni, raggruppate per serie.
- **Salta intro, anteprime durante lo scorrimento, ricerca e audio surround.** Le app Jellyfin ricevono i pulsanti di Vibe per saltare intro e titoli di coda, le miniature mentre ti sposti nel video, la ricerca di persone e della TV in diretta, i filtri per ogni libreria e il passthrough dell'audio surround quando un film deve essere convertito.
- **Le regole di Vibe continuano a valere ovunque.** L'accesso alle librerie, i limiti e i tag del controllo parentale, gli orari di visione, i permessi per la TV in diretta e per registrare e i limiti di stream funzionano allo stesso modo nelle app Jellyfin. Il nuovo articolo del Centro assistenza «Usare le app Jellyfin con Vibe» spiega come configurarlo.

**App Jellyfin, tag e orari del controllo parentale · 1.0.50**

- **Usa le app Jellyfin con Vibe.** Attiva Amministrazione → App Jellyfin (è disattivato per impostazione predefinita) e Jellyfin per Android TV e Swiftfin possono accedere, sfogliare e riprodurre i tuoi film e le tue serie. Gli account accedono con la loro password. I profili, e gli account con accesso in due passaggi o accesso unico, usano Quick Connect: approva il codice nella pagina /link dell'app web di Vibe. I limiti del controllo parentale valgono come in Vibe. È una soluzione temporanea per usare le app Jellyfin accanto alle app Vibe; le app Jellyfin ufficiali per telefono, e la musica e la TV in diretta nelle app Jellyfin, arriveranno con i prossimi aggiornamenti.
- **Controllo parentale per tag e orario.** In Amministrazione → Utenti, ogni utente e profilo può avere Tag bloccati e Tag consentiti, confrontati con i generi: i titoli bloccati sono nascosti e non vengono mai riprodotti. Gli Orari di visione stabiliscono in quali giorni e ore può iniziare la riproduzione. Fuori da questi orari si può ancora sfogliare, ma non si riproduce nulla.
- **Librerie di video musicali.** Un nuovo tipo di libreria, Video musicali, raggruppa i video per artista. Le pagine degli artisti hanno una riga Video musicali, un brano può aprire il suo video con Guarda il video musicale e la Home ha Video musicali aggiunti di recente.
- **Server Vibe per Mac.** Un download per macOS ora fa funzionare il server sui Mac Apple Silicon e Intel, oltre che su Windows e Linux. Usa FFmpeg di Homebrew.
- **App mobile 1.0.47:** mostra le librerie di video musicali, i video musicali di un artista e il video di un brano. Le sue schermate di amministrazione permettono di impostare tag bloccati e consentiti e orari di visione per utenti e profili.

**Statistiche e chi ha riprodotto cosa · 1.0.49**

- **Guarda i brani che piacciono agli altri.** Ognuno ha la propria lista e ora può aprire quelle degli altri in Playlist → Condivise, con nomi come Brani che piacciono a Ana. Solo i mi piace del proprietario la modificano.
- **Chi ha riprodotto cosa in Attività recente.** Gli amministratori vedono chi ha iniziato a guardare o ascoltare cosa e su quale dispositivo, per esempio Ana started watching The Bear · S1E1 on iPad. La musica compare una volta per persona ogni mezz’ora per non coprire il resto.
- **Questa settimana.** Amministrazione → Panoramica e Attività hanno un riepilogo Questa settimana per persona: tempo guardato e ascoltato, riproduzioni e il più riprodotto. Una volta a settimana il riepilogo viene aggiunto anche ad Attività recente.
- **Statistiche come Plex.** Amministrazione → Statistiche mostra le riproduzioni al giorno divise tra musica, film, serie e TV in diretta, i titoli preferiti di ognuno e i film, le serie e gli artisti più riprodotti.
- **Radarr e Sonarr in un clic.** Amministrazione → Radarr / Sonarr ha Configura webhook. I nuovi download rianalizzano solo la cartella del titolo, così compaiono in pochi secondi.
- **Limiti per i log.** vibe.log ruota a 10 MB e tiene 3 copie vecchie. L’attività di pulizia elimina i vecchi rapporti di crash, e anche i log di Docker sono limitati.
- **App mobile 1.0.46:** una scheda Musica nella barra in basso al posto di La mia lista, che passa in Altro. Mostra anche in sola lettura i brani che piacciono agli altri, apre il film, la serie o l’episodio quando tocchi la sua immagine nel carosello della Home e corregge la barra in basso che spariva dopo un film, una serie o la TV in diretta.

**Musica che riprende da dove l’avevi lasciata · 1.0.48**

- **App mobile 1.0.45: In riproduzione si apre a schermo intero.** Avvia un brano, un album, una playlist o la radio e In riproduzione compare a schermo intero, anche sul sito. La musica avviata dall’auto o da un telecomando suona senza aprirlo.
- **Riprendi da dove eri rimasto.** Il lettore musicale ricorda su ogni dispositivo la coda, il brano e il punto in cui eri, per 30 giorni. Riapri l’app e tocca Riproduci per continuare.
- **Importa playlist sul telefono.** Altro → Importa playlist porta le playlist da YouTube, Plex, un link Deezer o YouTube o un file esportato, direttamente sul telefono. Spotify e Tidal aprono la pagina di importazione del sito.

**Home della musica e nuove liste Fatte per te · 1.0.47**

- **App mobile 1.0.44: la libreria musicale si apre sulla Home.** Prima le tue playlist, poi la radio: tocca Festa, Allenamento, Relax o un altro mood e parte subito, oppure apri Combina per scegliere ritmo e decennio. Sotto ci sono alcuni grandi generi, con Altri generi e Cerca un genere per quelli più specifici. La pagina Radio separata non c’è più; il pulsante Radio in riproduzione apre Combina, e in auto c’è una cartella di radio per mood e genere.
- **Download divisi per libreria.** Download ha un pulsante per ogni libreria (Musica, Film, Serie…), le serie sono raggruppate per programma e le playlist e gli album scaricati in passato tornano interi invece che come brani sparsi.
- **Nuove uscite torna a essere musica nuova.** Ora contiene solo brani usciti negli ultimi 90 giorni, e Aggiunti di recente diventa una playlist a sé con la musica aggiunta al server questa settimana. La scheda degli album ora si chiama Nuove uscite da richiedere.
- **Mix per genere e classifiche in Fatte per te.** Ogni lunedì: mix Latino, Hip hop e rap, Manele e Rumeno, più uno per ogni grande genere ben fornito. Ogni venerdì: Top 100 USA, Regno Unito e Romania e Top mondiale, con i brani del tuo server e un elenco di quelli mancanti da richiedere. Gli amministratori scelgono i paesi nelle impostazioni musicali.

**Una radio sempre fresca · 1.0.46**

- **La radio non ripete più gli stessi brani nello stesso ordine.** I brani ascoltati nell’ultima settimana restano fuori dalla radio finché c’è altro da suonare, e la radio sceglie tra i brani più adatti invece di prendere sempre lo stesso. Ogni radio, comprese quelle per genere, mantiene lo stile e l’energia con cui è partita.
- **App mobile 1.0.43: un lettore musicale più semplice.** Il DJ, Il tuo DJ e Automix sono ora solo sul web. Sul telefono i brani sfumano l’uno nell’altro in 5 secondi per impostazione predefinita (disattivato o da 1 a 12 secondi in Dissolvenza), gli album ascoltati in ordine proseguono senza pause e saltare un brano all’inizio conta contro di lui nella radio.
- **La nuova musica viene analizzata dopo ogni scansione.** La musica aggiunta da qualsiasi scansione della libreria viene analizzata per la radio e il DJ circa un minuto dopo, e le impostazioni musicali dell’amministrazione mostrano quanta parte della libreria è analizzata.

**Download offline e miglioramenti DJ · 1.0.45**

- **I download si riproducono in modalità aereo (app mobile 1.0.42).** Film, episodi e musica scaricati non si bloccano più su intro cinematografiche, percorsi iOS spostati dopo un aggiornamento o richieste di rete in background offline. L’audio convertito usa ora file M4A standard con avvio rapido e l’attivazione della modalità aereo passa subito alla modalità offline.
- **Transizioni DJ più curate.** Il DJ web supporta una trasposizione armonica di ±1–2 semitoni e un equalizzatore a 3 bande per alleggerire i medi durante il cambio dei bassi, ricontrolla le sovrapposizioni dopo modifiche manuali e allinea il limite mobile al 6%. L’analisi v6 aggiunge densità spettrali pesate sul volume, RMS per finestra, rilevamento dello swing in sedicesimi e sezioni verificate per ricorrenza.

**Transizioni DJ · 1.0.44**

- Il DJ controlla se voci, bassi o ritmi si sovrappongono male durante la transizione. Può spostare il punto di mixaggio o effettuare un taglio rapido. Il limite di tempo predefinito è del 6%, anche a tempo dimezzato o raddoppiato.
- I brani esistenti vengono analizzati a gruppi. Aggiorna l’app per telefono o TV alla versione 1.0.41 per ripetere i controlli dopo lo spostamento del punto di mixaggio.

**Film e CarPlay · 1.0.43**

- Su Samsung TV e smartphone i nuovi film partono dall’inizio anche se sono già stati caricati diversi minuti. Riprendi mantiene la posizione salvata. Se è stato salvato un salto precedente, scegli una volta di ricominciare dall’inizio.
- **iOS / Android 1.0.40.** In CarPlay puoi attivare la riproduzione casuale e ripetere tutti i brani, uno solo o nessuno dalla schermata di riproduzione. Tocca Altro per cambiare mix o avviare la radio.

**Set e transizioni DJ · 1.0.42**

- **iOS / Android 1.0.39.** Apri Libreria → Il tuo DJ per avviare set come Formato libero e Festa lampo. Tocca la scheda per cambiare le transizioni o premi Riproduci per ascoltare il mix suggerito.
- La modalità automatica alterna dissolvenze e cambi anche con dati ritmici incompleti. La modalità energica usa un cambio breve quando il ritmo è incerto. I tagli rapidi rispettano la battuta prevista.

**Download musicali e CarPlay nella versione 1.0.41**

- **App per telefoni e TV 1.0.38.** Trovi le tue playlist musicali e quelle condivise con te in Musica → Playlist. Sul telefono, apri una playlist scaricata per riprodurla in ordine o in modalità casuale oppure per rimuoverla in una volta sola. I brani presenti in altre playlist o album scaricati rimangono sul dispositivo.
- **Copertine offline.** Dopo un aggiornamento l’app ripristina i percorsi delle copertine e cerca quelle mancanti quando i download sono consentiti. Se una vecchia playlist appare come una serie di brani separati, tocca Scarica tutto nella playlist originale per raggrupparli. I download già completati vengono riutilizzati.
- **CarPlay.** La schermata Home mostra playlist, brani suggeriti e download. Durante un mix del DJ, i comandi per mettere Mi piace e segnalare un brano danneggiato seguono il brano che ascolti durante la transizione.

**Musica e mix DJ nella versione 1.0.40**

- **Mix più vari.** Sul telefono, lascia al DJ la scelta del brano iniziale per attingere a tutta la libreria musicale disponibile. Il DJ tiene conto del tempo e della tonalità. Puoi ancora partire da un preferito o da un brano specifico.
- **App per telefono e TV 1.0.37.** Il lettore ritrova i download dopo un aggiornamento e, se la copia locale non si apre e sei online, può riprodurre il brano dal server. Il mix immediato mantiene la transizione prevista, compresi i tagli rapidi. Con lo schermo bloccato, il DJ usa anche gli aggiornamenti del lettore audio per sincronizzare il mix.

**Download dell'IA che si completano su Windows nella 1.0.39**

- **Beat This! e i sottotitoli automatici si scaricano di nuovo.** Sui PC Windows con Bitdefender o Microsoft Defender, il download dell'ambiente IA del modello di ritmo Beat This! (e del programma whisper per i sottotitoli automatici) poteva fallire con «EPERM: operation not permitted». L'antivirus controlla per un attimo i nuovi file appena arrivano, e Vibe si arrendeva invece di aspettare. Ora attende qualche secondo e completa il download. Se hai visto l'errore, fai di nuovo clic su Scarica ora.

**Componenti aggiornati nella 1.0.38**

- **Componenti più recenti.** La libreria di streaming del player web (hls.js) passa da 1.5 a 1.7 e il server web (Fastify) riceve le ultime correzioni. Non cambia nulla nel modo in cui usi Vibe; le app per telefono e TV restano le stesse.

**Musica scaricata che si riproduce e log più chiari nella 1.0.37**

- **I brani scaricati si riproducono.** Un brano con la copertina incorporata falliva ogni volta che il server lo convertiva per un download, così la musica scaricata restava in errore e non si riproduceva. iPhone e iPad convertivano anche brani lossless (FLAC, WAV, AIFF) che riproducono così come sono. Ora un brano convertito tiene solo l'audio, e con l'app 1.0.36 i brani lossless si scaricano così come sono.
- **I download separano la musica dai film (app 1.0.36).** La schermata Download ha una sezione **Musica** e una **Film e serie TV**. Un album o una playlist salvati con **Scarica tutto** occupano una riga, con quanti brani sono scaricati, e rimuoverli rimuove i loro brani, tranne quelli che un altro album o playlist salvati hanno ancora. I brani non mostrano più l'icona di un film né una qualità video.
- **Log che mostrano i due lati di un problema.** Le righe del log del server sulla riproduzione indicano il dispositivo con la sua app e versione, per esempio *Living room TV (androidtv 1.0.35)*. **Dispositivi** (Amministrazione) ora mostra la versione che l'app esegue adesso, non quella dell'accesso. L'app 1.0.36 per telefono e TV invia i suoi errori di riproduzione e download al log del server, con l'account, il dispositivo e la versione dell'app.

**TV in diretta che trova l'altro sintonizzatore in 1.0.36**

- **Un canale parte dall'altro HDHomeRun quando il primo è pieno.** Due HDHomeRun possono dare numeri diversi allo stesso canale, per esempio uno con l'antenna e uno con il cavo. Vibe considerava copie solo i canali con lo stesso nome e lo stesso numero, quindi quando tutti i sintonizzatori di un dispositivo erano in uso te lo diceva, anche se l'altro dispositivo aveva sintonizzatori liberi. Ora viene usato anche un canale con lo stesso nome sull'altro dispositivo. Quando quel dispositivo ha due canali con quel nome e nessuno ha lo stesso numero, Vibe non tira a indovinare. Vale quando **Sorgenti TV in diretta con gli stessi canali** (Impostazioni del server) è su **Alternativa**, il valore predefinito. Le registrazioni seguono la stessa regola.
- **Il registro del server dice perché non è stato provato un altro sintonizzatore.** Quando tutti i sintonizzatori sono in uso e nessun'altra sorgente ha il canale, il registro ne dà il motivo: nessun canale con quel nome, due, nascosto, una sorgente disattivata o **Separate**.
- **Fermare Vibe chiude i canali che tiene sintonizzati.** Un canale resta sintonizzato per qualche secondo dopo che smetti di guardarlo, così tornarci è immediato. Quando Vibe si fermava in quei secondi, lasciava al sistema operativo il compito di chiudere quel canale. Ora Vibe chiude quei canali prima di fermarsi.

**Riproduzione più fluida nella versione 1.0.35**

- **TV in diretta, film ed episodi.** Quando il lettore aggiorna la playlist, il server mantiene lo stesso indirizzo per ogni segmento video già presente. Questo aiuta a evitare ripetizioni e interruzioni nei lettori che verificano gli indirizzi.
- **iPhone e iPad.** Se un film o un episodio in streaming si blocca per 30 secondi senza segnalare errori, l’app prova a riprendere la riproduzione dall’ultima posizione. Se hai messo in pausa, la pausa rimane attiva.
- **Fire TV e Android TV.** L’app verifica più spesso l’avanzamento della riproduzione per evitare di ricaricare inutilmente il canale quando si aggiorna la playlist della diretta.

**Controlli di sicurezza in 1.0.34**

- **Controlli di sicurezza più chiari per i backup e le playlist dei video.** L'analisi di sicurezza automatica di GitHub ha segnalato tre punti del server. Nessuno poteva essere sfruttato. Ripristinare, scaricare o eliminare un backup usa solo un file della cartella dei backup, e la playlist di un video viene sempre inviata come playlist, mai come pagina web. Ora entrambi fanno questo controllo in una forma che l'analisi riconosce. Il loro funzionamento non cambia.
- **Il selettore di cartelle dà un errore chiaro per una richiesta insolita.** Il terzo punto è il selettore di cartelle per scegliere le cartelle di una libreria. Solo gli amministratori possono aprirlo, e mostra nomi di cartelle, mai file o il loro contenuto. Deve poter raggiungere qualsiasi cartella del server, quindi resta com'è. Una richiesta di due cartelle insieme dava un errore del server; ora riceve un messaggio chiaro.

**TV in diretta che condivide un sintonizzatore occupato in 1.0.33**

- **Un canale che qualcuno sta già guardando parte, invece di dare un errore.** Dalla 1.0.32, ogni qualità di un canale usa un proprio sintonizzatore (o una propria connessione al fornitore). Quando non ne restava nessuno libero, una TV a casa poteva dire che tutti i sintonizzatori erano occupati, per un canale che un telefono fuori casa stava già guardando a una qualità più bassa. Un iPhone fuori casa poteva dire che il server era occupato, anche se il canale veniva già convertito per qualcun altro. Ora Vibe prova prima tutte le sorgenti che hanno il canale. Quando nessuna ha più un sintonizzatore, una connessione o un convertitore liberi, si unisce allo stream del canale già in corso alla qualità più vicina, che può essere più bassa o più alta. Quando sono occupati solo i convertitori e non c'è niente in corso a cui unirsi, un player che può riprodurre il canale così come viene trasmesso lo riceve alla qualità piena. Quando il server è così occupato, il **limite di bitrate remoto** o il bitrate massimo di una persona possono essere superati, perché il canale parta.
- **Abbassare la qualità non finisce più con un errore.** Quando l'app abbassava la qualità di un canale dopo alcune interruzioni e nessun sintonizzatore era libero, l'immagine diventava un errore. Ora il canale continua.
- **Il catch-up mantiene il punto in cui eri.** Abbassare la qualità di un programma in catch-up lo faceva ripartire dall'inizio. Ora il catch-up mantiene la qualità con cui è partito.
- **Più canali TV via internet si adattano alla tua connessione.** Un canale del fornitore che Vibe reimpacchetta per l'app del telefono o della TV ora viene inviato anche lui a una qualità adatta alla tua connessione.
- **Un canale convertito si ricollega dopo un'interruzione.** Quando l'app chiede al server di convertire un canale che non riesce a riprodurre così come viene trasmesso, un'interruzione poteva finire con un errore. Ora si ricollega, come per gli altri canali.
- Il ricollegamento di un canale convertito richiede la nuova app per telefono e TV. Per le altre correzioni basta il nuovo server.

**TV in diretta che continua con i dati mobili in 1.0.32**

- **La TV in diretta si adatta alla tua connessione.** Fuori casa, la TV in diretta veniva sempre inviata in Full HD (8 Mbps), qualunque fosse la connessione, così con i dati mobili si bloccava dopo circa un minuto. Le app per telefono e TV ora misurano la connessione quando parte un canale, e Vibe lo invia in 1080p, 720p, 480p o 360p a seconda di ciò che ci sta, come per i film. A casa con un Wi-Fi veloce non cambia nulla. Se il canale si ferma ancora un paio di volte, l'app lo riavvia a una qualità più bassa. Il **limite di bitrate remoto** (Impostazioni server) e il bitrate massimo di ogni persona ora valgono anche per la TV in diretta.
- La misura della connessione richiede la nuova app per telefono e TV. I limiti valgono anche solo con il nuovo server.

**Registrazioni che usano il tuo secondo sintonizzatore in 1.0.31**

- **Le registrazioni usano ogni sorgente che ha il canale.** Quando due HDHomeRun hanno lo stesso canale, o un HDHomeRun e un fornitore di TV via internet, una registrazione viene segnata in conflitto solo quando sono tutti occupati. Registra da quello che ha un sintonizzatore libero. Prima, con due HDHomeRun da 2 sintonizzatori ciascuno, una terza registrazione nello stesso momento non veniva fatta, anche se il secondo dispositivo era libero. Una registrazione che aspetta di riprendere tiene il suo sintonizzatore. Una registrazione con priorità più bassa non prende mai il sintonizzatore che serve a una con priorità più alta. Vale quando **Sorgenti TV in diretta con gli stessi canali** (Impostazioni del server) è su **Alternativa**, il valore predefinito. Con **Separate**, ogni registrazione usa la propria sorgente, come prima.
- **Gli elenchi di canali grandi sono più veloci.** Con due sorgenti da decine di migliaia di canali, l’elenco dei canali e il passaggio a un sintonizzatore di riserva sono molto più veloci.
- **Il tuo DJ non riempie più la memoria del server.** Ogni aggiunta a un set lasciava in memoria una nuova query del database, finché il server restava acceso. Ora viene riusata una sola query.
- **I servizi di informazioni musicali sanno chi chiede.** Vibe ora indica la pagina del suo progetto quando chiede informazioni a MusicBrainz, TheAudioDB, al servizio meteo e a Schedules Direct, come MusicBrainz chiede a tutte le app. Non nomina mai il tuo server né te.

**Link più sicuri ai server, set DJ che non si fermano e il Galaxy Fold in 1.0.30**

- **Un link non può più mandare il tuo accesso a un altro server.** L’app ora legge l’indirizzo di un server allo stesso modo del codice di rete del telefono. Un indirizzo con una barra rovesciata, un nome utente o degli spazi viene rifiutato, così un link d’invito costruito ad arte non può mantenere il tuo accesso salvato mentre l’app parla con un server sosia, né raggiungere un indirizzo internet in semplice http come se fosse sulla rete di casa.
- **I codici di collegamento della TV non si possono indovinare.** Dopo 10 codici di collegamento sbagliati da un account in 10 minuti, o 30 da un indirizzo, Vibe non ne accetta più da quell’account o da quell’indirizzo finché non sono passati i 10 minuti. Nessuno può far accedere al proprio account una TV in attesa provando un codice dopo l’altro.
- **Le ricerche recenti sono separate per persona.** Ogni server, account e profilo sul telefono o sulla TV ha il proprio elenco, così un profilo per bambini non vede più le ricerche di un genitore. Uscire da un server ne cancella gli elenchi.
- **I set DJ non si fermano.** Un set continuo non si ferma più dopo sei brani quando il DJ ha dovuto ampliare l’atmosfera, e all’inizio un brano non viene più messo in coda due volte. La consolle ora dice quando il DJ ha ampliato l’atmosfera o il tempo. Se l’avvio non riesce, il set e i filtri che hai scelto restano e il motivo compare in alto. I pulsanti Qualsiasi di epoca e atmosfera si leggono correttamente, un set parte allo stesso modo dalla sua scheda e dal suo pulsante di riproduzione, e le schede dei set si adattano allo schermo di Apple TV e Android TV. Avviare un film o uno stream ora mette in pausa un mix DJ, non solo il lettore musicale.
- **Radio torna a dirti nella tua lingua che non c’è abbastanza musica** quando niente nella tua libreria corrisponde, invece del messaggio in inglese del server.
- **Le impostazioni di amministrazione nell’app chiedono prima di scartare le modifiche.** Uscire con modifiche non salvate da una pagina di impostazioni, un utente, un profilo o una modifica in blocco, con una scheda, con Indietro o con uno scorrimento, chiede prima conferma.
- **I messaggi su iPhone** compaiono sopra la tastiera e sopra i pulsanti Salva, e VoiceOver li legge una volta sola senza farti perdere la posizione.
- **Galaxy Z Fold 3, 4 e 5:** il player e i pannelli ora riconoscono l’orientamento della piega, così la Modalità Flex mette l’immagine sopra la piega e la posizione a libro tiene i menu da un lato. Anche i menu delle opzioni (audio, sottotitoli, qualità, ordinamento) evitano la piega. Sugli schermi di Galaxy Z Flip e Razr i film tornano a essere convertiti per il loro schermo, non in 4K.
- **Schermate più fluide.** Lo spazio della barra delle schede resta al suo posto quando un player si chiude sopra una serie, così l’ultimo episodio non resta nascosto. Su iPad la barra di navigazione laterale resta mentre scrivi. Indietro da Impostazioni ti riporta al punto da cui le hai aperte. L’indice A–Z di una libreria non va e viene più insieme al mini lettore, e i riquadri della libreria sulla stessa riga sono allineati. Movie Match porta a termine un mazzo con un film eliminato invece di restare in caricamento all’infinito. Amministrazione → Attività non mostra più due volte la stessa riga, e salvare un utente che qualcun altro ha eliminato non lo ricrea più. Su un televisore, una sigla o la schermata ambiente non parte più sopra un mix DJ.
- Le modifiche richiedono la nuova app per telefono e TV (quella per il Galaxy Fold richiede la nuova app Android). Il server riceve il limite sui codici di collegamento e la correzione di Movie Match.

**TV in diretta che dice perché, telefoni che la decodificano da soli ed errori che puoi sempre chiudere in 1.0.29**

- **La TV in diretta dice perché un canale non parte.** Quando un HDHomeRun ha tutti i sintonizzatori in uso, o un canale non ha segnale, il player ora lo dice. Vibe non scambia più il rifiuto del sintonizzatore per un problema della scheda video: prima provava la scheda video, poi il processore, poi il software, all’infinito. Quando tutti i sintonizzatori sono occupati, Vibe libera quelli che teneva pronti per nessuno e riprova una volta. Un canale senza segnale su un HDHomeRun viene provato sul successivo. Vibe ora legge quanti sintonizzatori ha un HDHomeRun.
- **Telefoni e Fire TV riproducono la TV in diretta da soli.** Le app dicono al server quale video sanno decodificare, così il server invia l’immagine del sintonizzatore così com’è e converte solo ciò che il dispositivo non può riprodurre. **Decodifica la TV in diretta su questo dispositivo** (Impostazioni → Riproduzione → Questo dispositivo) è attivo sui telefoni Android e su Fire TV, e disattivato su iPhone, iPad e Apple TV. Disattivalo se i canali non partono, scattano o mostrano righe. Nel browser di un televisore lo stesso interruttore si trova in modalità TV. Parte disattivato sui televisori Samsung, LG e Hisense, i cui browser spesso non riescono a mostrare l’immagine del sintonizzatore così come arriva, e attivato nei browser di Fire TV e Android TV. I riquadri di Multiview vengono convertiti solo quando il browser non può riprodurne il video. I browser dei computer ora ricevono subito convertiti i canali MPEG-2 di un HDHomeRun, invece dell’audio con l’immagine nera.
- **Un errore nell’app si può sempre chiudere.** La schermata di errore ha Chiudi e una freccia indietro, leggibili anche nei temi chiari, e il tasto Indietro di Android la chiude. Riprova ricomincia da capo. Il player, la TV in diretta, il multiview, le foto e Wrapped hanno una propria schermata di errore con una via d’uscita, così non devi più chiudere l’app.
- **Il DJ su telefoni e chiavette TV suona come lo stile che hai scelto.** Morbido mantiene transizioni lunghe e delicate. Automatico mixa su circa 8 battute, con scambi rapidi. Energico usa transizioni brevi e un taglio netto sul beat quando due brani non si possono allineare. Minimo usa dissolvenze brevi e semplici. Gli scambi avvengono in un beat, o in una battuta con Morbido. La schermata DJ parte dal tuo Stile di transizione (un set sceglie il suo), e Impostazioni → Riproduzione lo mostra anche con Automix spento. La durata delle transizioni segue lo stile anche sul web.
- **Your DJ non blocca più il server.** Con grandi librerie musicali, avviare o allungare un set poteva bloccare tutto il server per 3-6 secondi mentre ricostruiva il suo indice musicale. Ora l’indice si ricostruisce in background, i set piccoli si cercano direttamente, e la modifica di un album o di un artista ricarica solo i suoi brani.
- **Meno avvisi dai servizi musicali.** Quando MusicBrainz o TheAudioDB dicono di essere occupati, Vibe smette di interrogarli per un po’ e lo scrive nel registro una volta sola, non una volta per artista. Quei titoli vengono richiesti di nuovo al passaggio successivo invece di contare come falliti. Il riepilogo di Riconosci la musica dice se l’identificazione è attiva e quali servizi non hanno risposto. Le righe del registro del server sono colorate in base al livello, così una riga informativa che parla di errori non è più rossa.
- **Meno conversioni per i film sui televisori.** Lo schermo 1280 × 720 del browser di un televisore non gli impedisce più di riprodurre film 1080p, così Vibe li reimpacchetta invece di convertirli. La riga di avvio del film nel registro indica il dispositivo.
- La decodifica della TV in diretta, le schermate di errore e gli stili DJ richiedono le nuove app per telefono e TV. Il resto è nel server e nell’app web.

**Una barra delle schede su ogni schermata, set DJ e l’iPhone Duo in 1.0.28**

- **La barra delle schede resta su ogni schermata dell’app per telefono.** Prima spariva nelle pagine aperte da una scheda, come la modalità DJ, Radio, Richieste o un album, e il mini lettore restava sospeso sopra lo spazio vuoto lasciato dalla barra. Ora la barra resta, il mini lettore sta subito sopra e toccare una scheda ti riporta a quella scheda invece di aprirne una seconda copia. Sui tablet, allo stesso modo, resta la barra di navigazione laterale.
- **La modalità DJ ha dei set pronti:** Riscaldamento, Peak time, Festa in casa, Festa revival, Allenamento, Viaggio in auto, Domenica mattina, Cena con amici, Concentrazione, Ora d’oro, After hours e I tuoi preferiti, più Festa di Natale dal 1° dicembre al 6 gennaio e Capodanno. Un set compila la configurazione, e puoi cambiare qualsiasi cosa prima di iniziare. I set costruiti su un solo tipo di musica compaiono solo quando la tua libreria lo contiene.
- **Scegli la musica per genere, epoca e atmosfera.** Generi musicali come Elettronica, Hip-hop e R&B o Soul, funk e disco raggruppano i generi della tua libreria, così con un solo tocco scegli insieme Deep House, Techno e Drum & Bass. Le epoche vanno dagli anni ’60 agli ultimi tre anni, oltre a «Dagli anni ’80 ai 2000» e «Classici (prima del 1980)». I pulsanti del tempo ora restringono davvero la musica, e quelli per i tempi lenti e veloci chiedono anche brani calmi o vivaci. Quando niente nella tua libreria corrisponde a un’atmosfera o a un tempo, il DJ amplia la scelta e te lo dice invece di fermarsi con un errore.
- **La consolle del DJ** mostra etichette e numeri nella tua lingua, chiede conferma prima che Interrompi butti via un mix che non hai salvato (o lo salva per te) e sui tablet usa due colonne.
- **Pronta per l’iPhone Duo e gli altri pieghevoli.** L’app occupa tutto lo schermo interno. Il lettore si divide ai due lati della piega quando il telefono è aperto a metà, i pannelli evitano la piega e le griglie scelgono il numero di colonne in base alla larghezza. Piegare o aprire il telefono mantiene la posizione nelle griglie, nel carosello della Home, nelle foto, nella coda e nei testi. Le pagine di album, playlist e podcast mettono la copertina accanto al titolo sugli schermi bassi e larghi. Un film avviato con il telefono piegato non resta più limitato alla qualità dello schermo piccolo quando lo apri.
- **In riproduzione** scorre e mostra i testi in modo più fluido, il cuore accanto a ogni brano di A seguire funziona con VoiceOver e TalkBack, Interrompi chiede conferma prima di svuotare una coda lunga e trascinare la barra di avanzamento non entra più in conflitto con lo scorrimento della pagina. Radio spiega perché non è riuscita a partire invece di dare sempre la colpa alla tua libreria.
- **Più facile da usare ovunque.** Una revisione completa dell’app ha corretto un centinaio di problemi. I riquadri della libreria si leggono bene nei temi chiari. I lettori di schermo leggono l’avanzamento e lo stato di visione sui poster, cosa c’è su ogni canale e ogni cifra del PIN. Annullare un download a metà, disassociare una TV, eliminare un segnalibro e ripristinare l’ordine dei canali chiedono prima conferma. Gli orari seguono la tua impostazione a 12 o 24 ore, e le valutazioni la tua lingua. La tastiera non copre più i campi di commenti, risposte e impostazioni. Il tasto Indietro di Android funziona in Impostazioni e Scopri. Movie Match tiene i pulsanti sullo schermo, e un voto non riuscito non fa più perdere la scheda del film. Su iPhone, messaggi come «Aggiunto alla coda» compaiono per un attimo sopra la barra delle schede invece che come un avviso da chiudere.
- **Android:** i video vanno in pausa quando scolleghi le cuffie e lasciano spazio alle chiamate e all’audio delle altre app.
- Le modifiche richiedono la nuova app per telefono e TV; il server resta uguale, a parte le traduzioni.

**Prima configurazione e password salvate più sicure in 1.0.27**

- **Configurare un nuovo server richiede un codice di configurazione, a meno che non lo apri dalla rete di casa.** Aperta con l’indirizzo del server sulla rete di casa, la configurazione funziona come prima. Aperta in altro modo (il tuo dominio, o da internet), il passaggio dell’account amministratore chiede un codice di configurazione monouso. L’installer lo mostra alla fine, e Vibe lo scrive nel suo log e in `setup-code.txt` nella sua cartella dati. Cinque codici sbagliati bloccano quell’indirizzo per 15 minuti. Nessuno che arrivi per primo su un nuovo server può prenderlo, nemmeno con una pagina web che punta il proprio nome al tuo server.
- **Una sessione rubata non può più aggiungere una password, un PIN o la verifica in due passaggi a un account che non li ha.** Gli account con accesso unico (single sign-on) e i profili di casa senza password devono aver effettuato l’accesso su quel dispositivo negli ultimi 10 minuti per aggiungerne uno (con single sign-on, per un account single sign-on). Altrimenti Vibe chiede di uscire e accedere di nuovo.
- **Chiavi e password salvate restano legate all’indirizzo per cui sono state salvate.** Quando cambi l’indirizzo di Radarr, Sonarr, Bazarr, un servizio di IA, un servizio di notifiche, Home Assistant, il single sign-on, una sorgente Live TV, il pannello di sicurezza o un’importazione da Emby, Jellyfin o Plex, Vibe chiede di nuovo la chiave o la password invece di inviare quella salvata al nuovo indirizzo. Un nuovo percorso sullo stesso server la mantiene.
- **Installer: i visitatori via IPv6 possono essere bloccati.** Con Caddy, Nginx o senza proxy, l’installer dà l’IPv6 alla rete di Vibe quando il server lo ha e Docker è la 27 o successiva. Vibe vede allora l’indirizzo IPv6 di ciascun visitatore, così fail2ban e CrowdSec possono bloccarne uno; prima arrivavano tutti dallo stesso indirizzo Docker e non si poteva. Attivarlo riavvia i container una volta. `--no-ipv6` mantiene solo IPv4, e l’installer torna da solo a IPv4 se Docker non riesce a creare la rete.
- Le modifiche sono nel server e nell’installer; le app per telefono e TV restano uguali. Su un server già installato, il primo `install.sh --upgrade` (o il primo aggiornamento automatico settimanale) aggiorna l’installer e il successivo attiva l’IPv6.

**Accessi più sicuri, una libreria che conserva la cronologia ed elenchi Subsonic completi in 1.0.26**

- **La cronologia resta quando sposti i file.** Spostare o rinominare musica (con Picard, beets o a mano), audiolibri o episodi conserva ascolti, mi piace, playlist e correzioni dei testi. Una cartella collegata la cui condivisione risponde con un errore, o una scansione solo di alcune cartelle, non rimuove più titoli e non divide più una serie in due.
- **Nomi dei file letti meglio:** gli episodi anime chiamati «Serie - 01» ricevono il numero di episodio, e un nome come «Blade.Runner.2049.2017» trova il film del 2017. Due librerie non possono più ricevere cartelle che si sovrappongono, cosa che faceva spostare i file dall’una all’altra durante le scansioni.
- **Accessi più sicuri.** Attivare la verifica in due passaggi chiede la password attuale, così chi ha rubato una sessione non può chiuderti fuori. Modificare **Admin → Rete** richiede un amministratore che abbia eseguito l’accesso su un dispositivo, non una chiave API. Un profilo perde i permessi di richiesta che il suo titolare ha perso. Gli accessi Single Sign-On (SSO) in attesa non possono più riempire la memoria del server.
- **«Transcodifiche simultanee massime» conta tutto:** film, download convertiti, DLNA e Play To, e conversioni della TV in diretta. Prima il server poteva eseguire parecchie conversioni in più di quante l’impostazione ne permettesse.
- **Registrazioni:** registrare di nuovo un programma dopo averlo annullato non sovrascrive più la registrazione conservata, e una registrazione che non parte non ferma più le altre previste alla stessa ora.
- **Le app Subsonic vedono tutta la libreria:** gli elenchi di artisti, cartelle, preferiti e playlist non si fermano più a 500. La navigazione per anno, Ascoltati di recente, Più ascoltati e la ricerca ora funzionano. Gli ascolti dalle app Subsonic contano in Statistiche, Fatte per te e Your DJ, e le loro conversioni sono limitate perché un’app non tenga occupato il server.
- **Gli scrobble di Last.fm non vanno più persi** quando Last.fm non risponde: vengono conservati e inviati più tardi. Il tempo in pausa non conta più come ascolto, e il numero di ascolti supera finalmente 1.
- **I backup non bloccano più il server** mentre vengono creati, e un backup che fallisce a metà non trattiene più i successivi.
- **App per telefono:** bloccare l’iPhone durante una trasmissione Cast non riporta più la riproduzione sul telefono. **Collega una TV** mostra il dispositivo e da dove chiede prima che tu approvi. Rimuovere un server salvato chiede prima, dice cosa elimina e disconnette il telefono da quel server. Un download convertito che fallisce a metà non viene più salvato come film completo.
- **Web:** **Admin → Rete** non si blocca più quando l’indirizzo pubblico non ha https://, i profili per bambini creati in **Admin → Utenti** usano le tue impostazioni predefinite per bambini, e la Qualità automatica non lascia più il lettore mostrato in pausa dopo aver cambiato qualità.
- **Installer:** l’aggiornamento automatico settimanale (e `install.sh --upgrade`) funziona di nuovo; si fermava con un errore a ogni esecuzione.
- L’aggiornamento del server porta le correzioni per libreria, accesso, transcodifica, registrazioni e musica. Le modifiche al telefono richiedono la nuova app, e le app per telefono precedenti alla 1.0.26 non possono attivare la verifica in due passaggi (il web sì).

**Rilevamento affidabile delle librerie e riproduzione più fluida su iPhone in 1.0.25**

- **I film non spariscono più quando una condivisione di rete tarda a svegliarsi.** Una condivisione che rispondeva lentamente durante una scansione poteva perdere film, serie e la cronologia di visione di tutti; tornavano più tardi come nuovi, senza cronologia. Ora non viene rimosso nulla da una cartella che non ha risposto, ha smesso di rispondere o non si è potuta leggere.
- **I nuovi file sulle condivisioni di rete non vengono più persi.** Il rilevamento automatico segnava una cartella come controllata prima che la scansione l’avesse letta, quindi una condivisione che cadeva o un riavvio a metà perdevano la modifica fino alla scansione completa successiva. Ora una cartella resta da controllare finché una scansione non conferma di averla letta, e un file ancora in copia quando è stato trovato viene riletto quando la copia finisce.
- **Una condivisione lenta non rallenta più le altre**, e l’attesa di una condivisione che non risponde non tiene più occupato un core del processore.
- **Analizza tutte le librerie ti avvisa quando una condivisione era offline.** **Amministrazione → Attività** mostra un errore con la libreria e le cartelle che non ha potuto leggere, e riprova dopo 30 minuti (poi 1, 2 e 4 ore) invece del giorno dopo. Una scansione non resta più bloccata quando una condivisione smette di rispondere a metà, e non aspetta più ore dietro le miniature o l’analisi della musica.
- **Modalità rispettosa dei dischi:** una libreria distribuita su più dischi viene scansionata un disco alla volta, e un disco conta come fatto solo quando è stato letto davvero.
- **Si trova di più in automatico:** i file nelle cartelle collegate (symlink), una cartella di libreria che è un collegamento a una condivisione di rete, due librerie sulla stessa cartella, un disco montato su una cartella di libreria dopo l’avvio del server (Linux) e le serie che contengono una cartella che il server non può aprire. Una cartella in cui si scrive di continuo, come una registrazione o un download, non ritarda più gli altri nuovi file per più di 5 minuti, e i dischi montati su richiesta possono restare in sospensione quando non servono.
- **Le cartelle di sistema, del cestino e delle istantanee vengono ignorate:** lost+found, System Volume Information, i cestini dei NAS (@Recycle, #recycle) e #snapshot. I file aggiunti da queste cartelle escono dalla libreria.
- **La TV in diretta non si blocca più su iPhone, iPad e Apple TV** pochi secondi dopo aver scelto un canale o dopo che un canale si riconnette. Ora è il server a mantenere stabile la playlist di ogni canale, con pezzi di una sola durata, e un canale parte con due pezzi pronti. I canali a definizione standard non vengono più ingranditi a 1080p dal processore, i vecchi pezzi non si accumulano più sul disco dopo una riconnessione, e una qualità abbandonata dal lettore smette di essere convertita in pochi secondi.
- **La qualità automatica dell’app per telefono segue la tua connessione.** Ricorda la velocità separatamente per Wi-Fi e dati mobili, quindi un film avviato in 4G dopo che esci di casa non parte più con la qualità del Wi-Fi. Se un film continua a fermarsi per caricare, l’app misura di nuovo e passa a una qualità più bassa dal punto in cui eri. Telefoni e tablet ricevono conversioni su misura per lo schermo (1440p invece di 4K su un iPhone), risparmiando dati e lavoro del server. Un canale in diretta che non parte viene riprovato una volta convertito, come nel browser.
- **Il caricamento non viene più segnalato come pausa**, quindi non fa più scattare webhook di pausa, automazioni di Home Assistant o Trakt. Gli admin vedono nei dettagli di una sessione quando il lettore di qualcuno continuava a fermarsi per caricare («Player stalled 3 times (20 s in all)»), e il log del server lo annota alla fine della sessione.
- **Corretto:** disattivare i sottotitoli o cambiare traccia non blocca più per un attimo l’app per iPhone mentre si carica un video.
- L’aggiornamento del server porta le correzioni per librerie, scansioni e TV in diretta. Le modifiche a qualità automatica, caricamento e dimensione in base allo schermo richiedono la nuova app per telefono.

**Il tuo DJ, un menu su ogni brano e musica senza segnale in 1.0.24**

- **Il tuo DJ non blocca più il server.** Con una grande libreria musicale, ogni volta che Il tuo DJ cercava altri brani il server si fermava 4–5 secondi e metteva in pausa film e musica di tutti. Ora ci vuole molto meno di mezzo secondo.
- **L’app TV ti tiene connesso.** Sui televisori LG e Samsung, cambiare profilo o il riavvio del server dopo un aggiornamento poteva riportarti alla schermata di accesso. Ora un server che si sta riavviando mostra **Riprova** e resti connesso. I pulsanti di filtro come Genere e Anno mostrano un solo contorno chiaro quando sono selezionati invece di due, e la barra in alto resta piena mentre scorri.
- **La TV in diretta continua anche con le interruzioni.** Sui televisori e nel browser, un canale poteva andare per qualche secondo, fermarsi a caricare e poi ripartire. Dopo un’interruzione il lettore ora aspetta di avere qualche secondo di scorta, così le successive passano inosservate. Il registro del server ora mostra ogni canale avviato, come arriva al lettore e un avviso quando un canale non può essere convertito alla stessa velocità con cui viene riprodotto.
- **Un menu su ogni brano nell’app del telefono:** riproduci dopo, aggiungi alla coda, aggiungi alla playlist, avvia radio, vai all’album o all’artista, scarica e segnala come danneggiato.
- **La musica continua anche con poco segnale.** Mentre ascolti, il telefono salva in anticipo i brani successivi (5 di base, da 0 a 20 in **Impostazioni → Brani tenuti pronti**), in Wi-Fi o con dati mobili.
- **Album e playlist scaricati suonano senza connessione.** Dopo **Scarica tutto** su un album o una playlist, compare in **Download → Album e playlist** e si riproduce per intero offline.
- **Scarica con Solo Wi-Fi, o Wi-Fi e dati mobili**: una scelta chiara nelle Impostazioni. Solo Wi-Fi resta l’impostazione di base.
- **I mix DJ sul telefono restano a tempo.** Le transizioni partono esattamente sul battito, e una che non si riesce a tenere a tempo diventa una breve dissolvenza invece di due brani fuori tempo.
- **Di più in CarPlay e Android Auto.** In riproduzione arrivano **Mescola**, **Avvia radio** e **Segnala come danneggiato**. La scheda Musica aggiunge Album, Brani, Radio da un brano e Download, che suonano senza connessione.
- **I brani ascoltati dal telefono contano.** I brani scaricati e quelli tenuti pronti ora si aggiungono alla cronologia, alle statistiche («Da un file sul telefono»), a Last.fm, a ListenBrainz e a Il tuo DJ.
- **Accessi più sicuri.** Il token di un link multimediale ora serve solo a riprodurre contenuti, comunque venga inviato, quindi non può leggere né modificare un account. Il telecomando e gli aggiornamenti in tempo reale accettano solo un pass monouso (le app dalla 1.0.11 lo usano già). L’app del telefono ti chiede di accedere di nuovo quando un server salvato compare a un altro indirizzo; l’app Roku non invia più il tuo accesso a un server che sta solo verificando; e la pagina iniziale di Samsung, LG e Hisense raggiunge un server su internet solo tramite https://, a meno che tu non scriva http://.
- **Corretto:** nel browser, un video che una volta non si caricava continuava a non funzionare finché non si ricaricava la pagina.
- L’aggiornamento del server porta le correzioni di Il tuo DJ, dell’app TV, della TV in diretta e di sicurezza del server. Le novità per telefono, Roku e pagina iniziale di Samsung, LG e Hisense richiedono la nuova versione di quelle app.

**TV in diretta su iPhone, iPad e Apple TV in 1.0.23**

- **I canali TV di un HDHomeRun o di un altro sintonizzatore TV si vedono su iPhone, iPad e Apple TV.** Restavano in caricamento perché il lettore di Apple non riesce a mostrare il formato video inviato dai sintonizzatori. Ora il server lo converte per queste app, quindi non serve aggiornare l'app. Ogni canale guardato su un dispositivo Apple viene convertito una sola volta, qualunque sia il numero di spettatori. La radio e i canali TV via internet non cambiano.

**Scelte di sicurezza e un controllo completo in 1.0.21**

- **Per uscire da un profilo bambini serve un adulto.** Un profilo bambini che passa a un profilo senza PIN ora chiede la password del titolare dell'account. Se il titolare accede solo con il single sign-on, imposta invece un PIN su quel profilo.
- **Le registrazioni sono per chi usa il DVR.** Solo gli amministratori e chi è autorizzato a usare il DVR vede la TV registrata. I profili bambini di quegli account vedono le registrazioni entro la loro classificazione.
- **Nessun altro può bloccarti l'accesso.** Le password sbagliate ora bloccano un account solo per la rete da cui arrivano, così nessun altro può impedirti di accedere. I controlli della password attuale o del codice di verifica in due passaggi si fermano dopo 5 tentativi sbagliati.
- **I link aprono solo i contenuti.** Un token di accesso in un indirizzo web ora apre solo video, musica, immagini e download. Gli altri siti web non possono più usare il tuo account dal browser, tranne quelli che un amministratore aggiunge in **Amministrazione → Rete → Altri siti web**. Gli script che mettono un token nell'indirizzo per chiamare l'API devono inviarlo nell'intestazione Authorization.
- **Corretto:** annullare una registrazione tra due parti cancellava quanto già registrato; le impostazioni di Casa intelligente perdevano quello che scrivevi ogni pochi secondi; toccare una stella di valutazione sul telefono apriva un membro del cast; il pulsante Vai del selettore di cartelle salvava il modulo della libreria dietro di esso.
- **Lettori:** il menu del timer di spegnimento, Esc, l'ordine casuale, svuotare la coda, Guarda di nuovo e segnare come riprodotti l'ultimo brano o l'ultima parte dell'audiolibro funzionano come devono.
- **Amministrazione:** le attività e le scansioni della libreria non restano più su «In esecuzione…», Modifica permessi in blocco cambia solo ciò che hai cambiato, le chiavi nascoste non si rovinano più quando scrivi accanto, e gli errori del single sign-on appaiono come messaggi.
- **Un server più leggero:** meno codice, e Amministrazione → Utenti si carica con 3 query al database invece di una per utente.

**Set DJ più fluidi, notifiche a scelta e copertine delle playlist in 1.0.20**

- **I set DJ restano a tempo.** Riproduci come mix e Il tuo DJ scelgono il brano successivo con un tempo vicino a quello attuale (metà e doppio contano come vicini), così il set non salta più dal lento al veloce.
- **I mix arrivano al momento giusto.** Una transizione inizia nell’ultimo quarto del brano che finisce e arriva nel primo quarto del successivo, su una frase o una linea di 8 battute: uscendo da un breakdown o da un outro invece che a metà di un drop, verso l’intro o il drop del successivo.
- **Scegli le tue notifiche** in **Impostazioni → Notifiche** (web e app): nuovi episodi delle serie che segui, nuovi film, nuove serie, nuova musica, nuovi audiolibri, richieste e problemi segnalati. Musica e audiolibri nuovi sono disattivati finché non li attivi. Ti avvisiamo solo dei titoli che puoi guardare o ascoltare.
- **Le playlist hanno una copertina.** Le playlist senza immagine, anche quelle importate, ricevono una copertina fatta con i primi album, il nome e un colore tutto loro. Una copertina scelta da te non viene mai sostituita.
- **Un pulsante Indietro sugli schermi larghi** nella barra in alto dell’app web.
- **Il rilevamento del ritmo funziona nella versione autonoma.** Il modello «Beat This!» ora funziona anche nei download autonomi per Windows, macOS e Linux, non solo con Docker e Node. Ne beneficiano anche le app per telefono e TV: i loro mix usano l’analisi di battute e frasi del server.
- **OpenRouter (modelli gratuiti) funziona di nuovo.** Il preset ora usa il router dei modelli gratuiti di OpenRouter; i provider ancora sul modello gratuito Llama 3.3 ritirato passano a questo da soli.

**Importazioni più pulite in 1.0.19**

- **Importare da Emby, Jellyfin o Plex non aggiunge più playlist o raccolte vuote**: vengono create solo se qualcosa del loro contenuto è nelle tue librerie. Quelle vuote create da un’importazione precedente si possono eliminare dalla pagina Playlist.

**Radio, DJ da club e segnalazione dei brani danneggiati in 1.0.18**

- **La radio nell'app per telefono.** Avvia una radio da un brano, un album, un artista o un'intera libreria musicale, oppure scegli genere, atmosfera, ritmo e decennio. **Riproduzione casuale** mescola la libreria (o un solo genere) con normali passaggi tra i brani, senza mix DJ.
- **Your DJ suona come un set in un club.** Una sessione parte da un tipo di musica (EDM e dance, hip-hop e rap, latino e reggaeton, manele, un decennio, musica da club o da viaggio…) e resta lì. **Cambia ritmo** passa ogni volta a un set diverso invece di alternarsi tra gli stessi due.
- **Mix migliori sul telefono.** Le transizioni non suonano più tutte uguali: scambio dei bassi, eco, filtro e dissolvenza ora suonano diversi e cambiano da un brano all'altro. **Precedente** torna al brano precedente durante un mix invece di far ripartire quello attuale. Gli iPhone non si interrompono più dopo un mix lungo (serve la nuova versione dell'app).
- **In riproduzione sul telefono scorre.** Scorri in basso per tutta la lista A seguire, il visualizzatore intero o il testo. A seguire parte sempre dal brano in riproduzione, anche con il DJ.
- **Segnala un brano danneggiato con un tocco** in In riproduzione, nell'app e sul web; tocca di nuovo per annullare una segnalazione fatta per errore. Gli amministratori trovano l'elenco in **Amministrazione → Brani danneggiati**, possono aggiungere i file che il server non è riuscito a leggere ed eliminare dal disco i brani selezionati dopo la conferma. Vengono eliminati solo i file nelle cartelle della libreria.

**Accesso con Plex corretto in 1.0.17**

- **L'accesso con Plex funziona di nuovo** in Importa playlist e Importa la mia cronologia. Il link «Apri l'accesso a Plex» finiva con «We were unable to complete this request». Ora ti fa accedere, e puoi sempre inserire il codice di 4 caratteri su plex.tv/link da qualsiasi dispositivo.

**Playlist per tipo, numeri della Top 10 nell’app e musica nuova per chi inizia in 1.0.16**

- **Le playlist sono separate per tipo.** Playlist ha le schede Musica, Podcast, Audiolibri e Altri contenuti, sul web e nelle app per telefono e TV. «Aggiungi a una playlist» propone solo playlist dello stesso tipo, e una nuova playlist prende il tipo della prima cosa che aggiungi. Le playlist esistenti vengono assegnate in base alla maggior parte dei loro elementi.
- **La Top 10 mostra i suoi numeri nelle app per telefono e TV**, gli stessi grandi numeri con contorno del web.
- **Chi inizia ad ascoltare riceve musica nuova.** Finché non hai messo mi piace a dei brani o non ne hai ascoltati alcuni, Fatte per te e Il tuo DJ partono dalla musica aggiunta più di recente al server e uscita più di recente, invece di aspettare una cronologia di ascolto.

**Le tue immagini per più film in 1.0.15**

- **Le cartelle dei film con un punto nel nome** ("Guardians of the Galaxy Vol. 2 (2017)", "U.S. Marshals (1998)", "J. Edgar (2011)") ora usano il poster, lo sfondo, il logo e il movie.nfo di quella cartella invece delle immagini online. La cronologia di visione resta. Si aggiornano alla prossima scansione della libreria.

**Correzioni di sicurezza nella versione 1.0.14**

- **Immagini**: gli indirizzi delle immagini non si possono più ricavare dai nomi dei file, quindi foto e altre immagini delle tue cartelle non si possono aprire tirando a indovinare. Le app usano i nuovi indirizzi da sole.
- **Sottotitoli**: un file di sottotitoli scaricato o accanto al video che in realtà non è un sottotitolo viene rifiutato invece di essere aperto.
- **Accesso dalla rete domestica**: i profili senza password vengono proposti solo nella pagina del server stesso, aperta con il suo indirizzo IP, un nome della rete domestica (come nas.local) o l’indirizzo pubblico impostato nelle Impostazioni. Con altri nomi viene chiesta la password. Un nuovo server si può configurare solo dalla sua pagina.
- **Limiti**: un podcast conserva i suoi 5.000 episodi più recenti e l’importazione della tua cronologia dal tuo server Plex, Jellyfin o Emby legge una quantità di dati limitata.
- **Collegamenti nelle raccolte**: su Windows vengono bloccati i collegamenti a cartelle nascoste degli account, condivisioni amministrative (C$) e percorsi di dispositivo; su macOS anche quelli verso le cartelle di sistema e ~/Library.
- **PIN**: per impostare o cambiare un PIN ora serve la password attuale, così nessuno può impostare un proprio PIN su una sessione rimasta aperta. Un link per reimpostare la password cancella anche il PIN.
- **File del server**: su Linux e Docker il database e i backup sono leggibili solo dall'account con cui gira Vibe.
- **Installer Docker**: con Caddy, nginx o un tunnel Cloudflare, Vibe accetta gli indirizzi dei client solo da quel proxy, non da qualsiasi container sulla stessa rete Docker. Esegui l'installer con --upgrade per applicarlo.

**Correzioni delle immagini in 1.0.12**

- **Le foto degli artisti si completano da sole**: per artisti e album senza immagine se ne cerca di nuovo una, dopo un giorno e poi sempre meno spesso. Le librerie recuperate prima dell’arrivo delle foto degli artisti di Deezer si aggiornano nei prossimi giorni.
- **Gli album accreditati a più artisti** ("J Balvin; Bad Bunny") mostrano l’immagine del primo artista della tua libreria finché non se ne trova una propria.
- **Poster su Windows**: le immagini salvate accanto ai tuoi file tornano a vedersi quando maiuscole e minuscole della cartella non corrispondono al percorso della libreria.
- **I nuovi contenuti tornano a essere trovati con il controllo automatico o programmato**: un riavvio non fa più perdere al server ciò che è cambiato mentre era spento.

**Porta le tue playlist da altri servizi nella 1.0.10**

- **Importa playlist** da Spotify, Tidal, YouTube / YouTube Music, Deezer o Plex, oppure da un file esportato (dati dell’account Spotify, Exportify, TuneMyMusic, Soundiiz, Google Takeout, CSV, M3U, XSPF). Vai in **Playlist → Importa playlist**. Puoi portare anche i tuoi **brani che ti piacciono**.
- **Ogni brano viene abbinato a un brano della tua libreria.** Quelli che il server non ha vengono saltati ed elencati, e puoi scaricare l’elenco. Quelli con un abbinamento non sicuro (un’altra versione, solo alcuni artisti corrispondono) vengono aggiunti e mostrati in **Da controllare**.
- **Importare di nuovo completa la playlist**: vengono aggiunti solo i brani nuovi alla fonte, e quelli che hai tolto non tornano.
- **I tuoi accessi non vengono mai salvati**: MediaMax legge le tue playlist e dimentica l’accesso entro 30 minuti.
- **Amministratori**: i link di Deezer e YouTube, Plex e i file funzionano subito. L’accesso con Spotify, Tidal e Google richiede un’app sviluppatore gratuita per ciascuno; **Admin → Impostazioni del server → Importazione playlist** ti guida passo per passo.

**Poster, immagini e nuovi contenuti nella 1.0.9**

- **Sovrapposizioni sui poster**: valutazioni e badge sui poster, per ogni profilo, in **Impostazioni → Schermo → Sovrapposizioni sui poster**, con anteprima. Attiva valutazioni e badge separatamente.
  - **Valutazioni**: fino a quattro fonti nel tuo ordine (IMDb, Rotten Tomatoes, Metacritic, TMDB, Trakt, Letterboxd e altre), in alto o in basso, a barra, a blocchi o minimale. Un titolo senza il punteggio di una fonte scelta può mostrare il successivo che ha.
  - **Badge**: NUOVO, risoluzione, HDR, Dolby Vision, Atmos, codec video, formato audio, canali, classificazione ed edizione, nell'ordine che scegli, in qualsiasi angolo, in tre dimensioni.
- **Cambia immagini**: gli **amministratori** scelgono poster, sfondo, logo o miniatura di un titolo tra tutto ciò che hanno TMDB e fanart.tv, da **Altro → Cambia immagini**. L'immagine scelta resta quando i metadati vengono aggiornati.
- **Immagini per i titoli che non ne hanno**: i titoli senza metadati mostrano un'immagine generata nel loro colore. Gli **amministratori** possono eseguire **Genera le miniature mancanti** per creare poster da un fotogramma del video. Le immagini vere li sostituiscono appena si trovano i metadati.
- **Copertine per tutti i mix Fatto per te**, Brani che ti piacciono e Nuove uscite.
- **I metadati che non si è riusciti a caricare vengono richiesti di nuovo**: se TMDB non risponde o è occupato, i titoli non restano più senza metadati per sempre. La nuova attività **Completa i metadati mancanti** riprova, sempre meno spesso.
- **I nuovi contenuti sulle unità di rete vengono trovati prima**: unità mappate, condivisioni montate e cartelle di WSL e Docker Desktop vengono controllate periodicamente (ogni 15 minuti, fino a ogni 5), dove il monitoraggio in tempo reale non vede le modifiche. **Su Windows** le condivisioni di rete sono monitorate anche in tempo reale, quindi i nuovi contenuti compaiono entro un minuto.

**Brani riconosciuti da come suonano nella 1.0.8**

- **Radio e mix abbinano i brani in base a come suonano**: ogni brano viene ora misurato in modo molto più ricco (timbro, ritmo, armonia, voce e dinamica), e radio, Infinito, Riproduci come mix, Il tuo DJ e Altri simili lo usano per trovare brani che suonano davvero simili.
- **I brani senza genere ricevono uno stile appreso da come suonano**, così finiscono nel tipo di musica giusto. **I generi impostati da te o dai tuoi tag non cambiano mai**: i generi mostrati nella tua libreria restano come sono, e uno stile appreso non sostituisce mai i generi propri di un brano, quelli dell'album o dell'artista o quelli online.
- **I brani natalizi senza tag vengono riconosciuti dal suono solo quando l'apprendimento si dimostra preciso** sui tuoi brani con tag. Gli **amministratori** possono seguire l'apprendimento in **Precisione dell'apprendimento**, che indica *non ancora* finché non ci sono almeno 200 brani con tag in almeno due famiglie di generi, alcuni con generi propri o online.
- **Tutto avviene sul tuo server**: non viene inviato nulla da nessuna parte.
- **La prima analisi dopo l'aggiornamento misura in background i brani già presenti**, qualche migliaio per esecuzione, quindi una libreria grande richiede più esecuzioni. Gli **amministratori** possono seguirla in **Amministrazione → Impostazioni del server → Metadati → Identificazione musicale**.

**Rilevamento dei battiti con IA nella 1.0.7**

- **Facoltativo: il modello di IA Beat This!** trova i battiti e il primo tempo di ogni battuta in modo più affidabile dell'analisi integrata. Aiuta soprattutto con hip-hop, drum and bass e brani con charleston forti in levare. Automix e i mix DJ allineano così le battute sul tempo giusto.
- **Gli amministratori** lo attivano in **Amministrazione → Impostazioni del server → DJ IA → Rilevamento dei battiti**. Scarica circa 83 MB più il runtime di IA nativo e gira in background, circa 10 secondi a brano con 4 core. I mix non lo aspettano mai.
- **Impostazioni karaoke**: la scheda del modello non appare più schiacciata in una colonna stretta.

**Automix più morbido nella 1.0.6**

- **Gli scambi di bassi sono più morbidi** nell'Automix del player web e nei mix del DJ. Le due linee di basso si incrociano nell'arco di una o due battute invece di cambiare di colpo. Il basso in uscita resta anche leggermente sotto quello nuovo invece di sparire.
- **L'impostazione Dissolvenza incrociata ora funziona nelle app per telefono e TV** quando Automix è spento. Prima la ignoravano.
- **Le dissolvenze si adattano ai brani.** Quando due brani non si possono sincronizzare a tempo, Automix fa una dissolvenza di circa 6 secondi se si somigliano. Se differiscono per tonalità, energia, tempo o volume, la dissolvenza dura 2–4 secondi.
- **Automix rispetta i brani.**
  - Salta al massimo 10 secondi dell'intro del brano successivo.
  - Lascia non suonati al massimo 20 secondi del brano in corso.
  - Il brano in corso suona almeno metà della sua durata (o 30 secondi) prima del mix.
  - Dopo il mix suonano almeno 10 secondi del brano successivo.
- **Le app per telefono e TV** possono cambiare solo il volume, quindi il loro Automix ora usa dissolvenze brevi e pulite invece di imitare effetti di equalizzazione. Due linee di basso piene non suonano più insieme a lungo.

**Brani riconosciuti dal suono e dal nome nella 1.0.5**

- **Radio, mix e Il tuo DJ conoscono meglio i tuoi brani**: i generi di ogni brano e gli artisti simili vengono cercati su MusicBrainz, ListenBrainz e, se il server ha una chiave Last.fm, su Last.fm, così anche i brani con tag di genere assenti o vaghi finiscono nel genere di musica giusto. I generi mostrati nella libreria non cambiano.
- **Più brani vengono identificati dal suono**: con una chiave AcoustID e l'identificazione automatica attiva, viene identificato ogni brano senza id MusicBrainz, non solo quelli senza tag. I brani con i tag artista e titolo mantengono il loro titolo.
- **Viene inviata solo l'identità dei brani**: impronte audio, id MusicBrainz, artista e titolo. Niente su di te o su cosa ascolti.
- **Gli amministratori** possono disattivarlo, vederne l'avanzamento o avviarlo subito in **Amministrazione → Impostazioni del server → Metadati → Identificazione musicale**.

**Musica che resta nello stile nella 1.0.5**

- **Radio, Endless e Il tuo DJ restano nel genere di musica da cui sei partito**: una radio rock non salta più alla dance o alla drum and bass. Si allargano a stili vicini solo quando la tua libreria ha troppi pochi brani di quel genere, e **Cambia un po'** in Il tuo DJ cambia stile di proposito.
- **I brani natalizi si ascoltano solo quando li chiedi**: non in radio, Endless, Daily Mix, Discover Weekly né nel pulsante **Mix** di un'intera libreria, cartella, artista o genere. Chiedi al DJ *«Christmas music»*, avvia una radio da un brano natalizio oppure riproduci un album o una playlist. Dal 1° dicembre al 6 gennaio in **Fatto per te** compare un **Mix di Natale**.
- **Mix** riproduce in serie dello stesso stile.
- **Gli amministratori** possono correggere un errore con **Musica natalizia** nella finestra di modifica di un album o di un brano.

**Rilevamento dei nuovi contenuti nella 1.0.4**

- **I nuovi film ed episodi su una condivisione di rete compaiono in pochi minuti**: le cartelle su percorsi `\\server\condivisione` e mount di rete su Linux vengono controllate ogni 15 minuti per impostazione predefinita (prima ogni 6 ore), e puoi scendere fino a 5 in **Amministrazione → Archiviazione → Polling ogni (minuti)**. Un valore salvato in precedenza viene mantenuto, quindi abbassalo lì se è ancora 360.
- **Ogni controllo analizza solo le cartelle modificate**, non l'intera libreria, quindi non rallenta ciò che è in riproduzione.
- **Una cartella della libreria non raggiungibile all'avvio del server** (NAS in sospensione o offline, unità non ancora montata) viene riprovata ogni pochi minuti e analizzata quando torna disponibile. Prima non veniva più monitorata fino al riavvio successivo.

**Privacy e sicurezza nella 1.0.3**

- **I servizi di IA ospitati richiedono il tuo consenso**: quando il server usa un servizio di IA ospitato (come OpenAI o ElevenLabs) per Chiedi, il DJ con IA o i riassunti, le app per telefono e TV te lo chiedono prima che riceva le tue domande, le richieste al DJ e i titoli che riproduci. Cambia la risposta quando vuoi in **Impostazioni → Servizi di IA**. L’IA che gira sul server o sulla rete di casa funziona come prima.
- **Chiedi invia la domanda quando premi cerca o Chiedi**, non mentre stai ancora scrivendo.
- **I server su Internet richiedono HTTPS** nelle app per telefono e TV. Sulla rete di casa, l’app chiede prima di connettersi senza crittografia.

**Correzione di sicurezza nella 1.0.2**

- **Windows, modalità app nell’area di notifica**: ora solo l’account Windows che esegue Vibe (e gli amministratori) può aprire la sua cartella dei dati. L’installazione permetteva a ogni utente del PC di leggerla e modificarla, compreso il database con gli hash delle password e le chiavi dei fornitori. L’aggiornamento corregge da solo i permessi della cartella.
- Avviata da un altro account Windows, l’app nell’area di notifica ora indica per quale account è configurato Vibe invece di provare ad avviare un server che non può aprire i suoi dati.

**Anche nella 1.0.2**

- **L’accesso unico funziona di nuovo nell’app per telefono**: accedere con il pulsante SSO del server (Authentik, Keycloak, Google…) non riusciva dalla 0.9.21.

**Correzioni di sicurezza nella 1.0.1**

- **Collegare una TV o un telefono con un codice** ora mostra quale dispositivo lo chiede e se è sulla rete di casa prima che tu approvi, così un codice ricevuto in un link non può far accedere di nascosto il dispositivo di qualcun altro al tuo account.
- **Cambiare o reimpostare una password rimuove anche il PIN**: impostane uno nuovo dopo in **Impostazioni → Sicurezza** se lo usi.
- **Limiti più stretti per link e chiavi API**: un link multimediale (il `token=` nell’indirizzo di uno stream) serve solo a riprodurre, e cambiare l’accesso unico, la schermata di accesso o l’accesso remoto richiede un amministratore collegato da un dispositivo, non una chiave API.
- Le app per telefono e TV non inviano più il tuo accesso a un fornitore IPTV quando un canale in diretta viene riprodotto direttamente da lui, e importazioni, audio dei podcast e richieste DLNA vengono controllati più rigorosamente.

**Immagine**

- **L'HDR si vede bene ovunque**: le anteprime della barra di avanzamento e le miniature degli episodi dei film HDR ora hanno i loro colori reali invece di un aspetto grigio e slavato.
- **Scegli come l'HDR viene convertito in SDR**: undici curve di tone mapping (BT.2390, BT.2446 Method A, Spline, SMPTE ST 2094, Hable, Reinhard, Möbius e altre), anche una diversa per ogni formato HDR, se vuoi.

**Sottotitoli**

- **Sottotitoli impressi sulla GPU**: quando un dispositivo non riesce a mostrare da solo una traccia di sottotitoli, le schede grafiche Intel, AMD e NVIDIA ora la disegnano nell'immagine senza che il video esca dalla GPU, così i film in 4K si riproducono in modo fluido. Anche i sottotitoli Blu-ray ora riempiono correttamente un'immagine 4K.
- **I sottotitoli in immagine diventano testo**: le tracce di sottotitoli Blu-ray, DVD e DVB possono essere convertite in testo, così i dispositivi che non riescono a disegnarle ricevono testo pulito invece di immagini impresse (serve Tesseract sul server).
- **Filtro per le parolacce e sostituzioni di parole** per i sottotitoli, per profilo, attivi per impostazione predefinita nei profili Bambini (**Impostazioni → Sottotitoli**).

**Per gli amministratori**

- **Più GPU**: la modalità di transcodifica **Avanzata** elenca le GPU nell'ordine in cui usarle, ognuna con il proprio limite, le impostazioni dell'encoder e le condizioni (solo HDR, alcuni codec, utenti o librerie…), con bilanciamento del carico e alternative se una non funziona. La stessa GPU può comparire due volte con impostazioni diverse.
- **GPU di altri computer**: associa un computer Windows, Linux o Mac come **worker remoto** e la sua GPU transcodificherà per questo server. Legge i film dal server, quindi non servono cartelle condivise, e se si scollega a metà film lo stream continua.
- **Rileva l'hardware di transcodifica** ora è un'attività pianificata che ripete i test da sola quando cambiano le GPU o i driver, e verifica anche l'impressione dei sottotitoli sulla GPU.
- La dashboard mostra quale GPU esegue ogni transcodifica, la curva di tone mapping e dove vengono impressi i sottotitoli.

**Dalla 0.9.0**

- **Sigle su Android TV**: anche l'app Android TV ora riproduce a basso volume la sigla di un film o di una serie nella sua pagina, e si ferma quando avvii la riproduzione o esci dalla pagina. Si disattiva in **Impostazioni → Riproduzione → TV**.
- **Prima i tuoi metadati**: i file `.nfo` e le immagini nella cartella di un titolo (`poster.jpg`, `fanart.jpg`, `logo.png`…) ora prevalgono sempre sui metadati online, a ogni scansione, e i provider online non sovrascrivono più quello che dice un NFO (i campi bloccati prevalgono comunque su entrambi). Un NFO o un'immagine aggiunti dopo la prima scansione vengono letti alla scansione successiva o con **Aggiorna metadati**, che ora rilegge prima la cartella.
- **Sigle e video di sfondo**: la pagina di un film o di una serie riproduce a basso volume la sua sigla (`theme.mp3` o una cartella `theme-music`) e, senza audio, il suo video di sfondo (una cartella `backdrops`). Ognuno si disattiva in **Impostazioni → Schermo**.
- **Il telecomando funziona nel player della TV**: sulle TV Samsung, LG e Hisense, Su o Giù ora mostrano i controlli del player e le frecce si spostano tra di essi, così raggiungi **Audio e sottotitoli**, la qualità e gli altri pulsanti (prima Su e Giù cambiavano il volume e Sinistra e Destra saltavano sempre). OK mette in pausa e mostra i controlli, e Indietro li nasconde prima di uscire dal player. Un titolo di **Continua a guardare** ora apre la sua pagina con **Riprendi** selezionato e le scelte di audio e sottotitoli accanto, invece di partire subito.
- **Pagine più leggere sulle TV**: sulle TV Samsung, LG e Hisense, locandine e immagini ora si caricano man mano che si avvicinano allo schermo invece che tutte insieme (le TV Samsung più vecchie scaricavano tutte le immagini della pagina), la guida TV e la TV in diretta caricano i canali in gruppi più piccoli, e Home, librerie e ricerca inviano alle TV solo ciò che mostrano le schede. La Home carica circa la metà delle immagini all’apertura e la guida TV circa la metà dei dati.
- **Una Home più leggera sui televisori**: Samsung, LG, Hisense e Android TV mostrano una Home più corta (la presentazione in evidenza, Continua a guardare, Prossimo episodio, le novità, la TV in diretta e i consigli, con meno titoli per riga), così si apre prima e il telecomando si muove in modo fluido. La presentazione in evidenza ora avanza da sola anche sui televisori. Telefoni, tablet e computer mantengono la Home completa.
- **Navigazione con il telecomando più fluida sui televisori Samsung, LG e Hisense**: la scheda di anteprima ora attende 2,5 secondi prima di aprirsi, aprirla e chiuderla non blocca più il televisore, e con la scheda aperta Sinistra/Destra passano al titolo successivo invece di entrare nella scheda. Muoversi in una libreria grande resta rapido anche con molte locandine caricate, e le pressioni fatte mentre il televisore era occupato non si accumulano più facendo saltare più titoli insieme.
- **Banda dello streaming nella Panoramica**: **Amministrazione → Panoramica** mostra cosa sta trasmettendo ora il server (rete di casa e remoto), con un grafico delle 24 ore, e ogni stream in **In riproduzione** mostra la banda che usa e la velocità di connessione dello spettatore. Seleziona il titolo di uno stream per aprirlo.
- **Trailer in Scopri**: film e serie in Scopri hanno un pulsante **Trailer**, per guardarlo prima di richiederli.
- **Normale o mix DJ**: il lettore musicale ha un interruttore visibile tra la riproduzione normale e il mix DJ (dissolvenze e transizioni a tempo), nella schermata In riproduzione.
- **Equalizzatore** per la musica nell'app web e sui televisori (**In riproduzione → EQ**), con preimpostazioni e impostazioni tue, salvate per dispositivo.
- **Ordina i tuoi canali**: ogni profilo può mettere i canali della TV in diretta nel proprio ordine (**TV in diretta → Ordina**); l'elenco dei canali, la guida e le righe TV in diretta della Home lo seguono su tutti i dispositivi.
- **Etichetta esplicito per la musica**: brani e album segnati come espliciti mostrano un badge **E** nell'app, nel mini lettore, nella schermata di blocco, in CarPlay e Android Auto. Vibe lo legge dai tag dei file e da Deezer.
- **Deezer per immagini e dati musicali**: gratuito e senza chiave, aggiunge foto degli artisti, copertine grandi, generi, etichette e date di uscita. È attivo di default (**Amministrazione → Metadati**); la prima scansione dopo l'aggiornamento rilegge i tag della musica.
- **La radio nel mini lettore**: le stazioni radio di un HDHomeRun o di una playlist suonano nel mini lettore musicale come un brano, e sono elencate in CarPlay e Android Auto (**Musica → Radio**). Telefoni e tablet hanno bisogno dell'aggiornamento dell'app per CarPlay e Android Auto.
- **I profili bambini saltano la musica esplicita**: i brani segnati come espliciti sono nascosti nei profili bambini e non vengono mai riprodotti, in album, playlist, mix e radio. Ogni profilo può attivare o disattivare **Salta la musica esplicita** nelle impostazioni del profilo, e gli amministratori scelgono il valore predefinito per i nuovi profili bambini (**Amministrazione → Utenti → Impostazioni profili**).
- I worker remoti eseguono solo i comandi necessari a una transcodifica: il controllo dei comandi è stato reso più severo due volte (aggiorna anche i worker, non solo il server), e il tone mapping con libplacebo ora funziona anche su di loro.
- Un worker che si riconnette dopo un'interruzione di rete non lascia più i suoi film bloccati; proseguono sulla voce successiva.
- Con più GPU, il passaggio da una voce all'altra continua la riproduzione su tutti i dispositivi (HEVC non viene mai inviato in un formato che il player non sa leggere), e HEVC sulla GPU di un worker remoto viene offerto ai dispositivi che possono riprodurlo.
- Il filtro per le parolacce non nasconde più parole normali ("curve", il rumeno "arse").
- I film delle sorgenti TV in diretta in MKV o TS si riproducono con l'immagine e la durata completa: vengono controllati una volta alla prima riproduzione invece di essere scambiati per audio.
- I file di sottotitoli con codifiche più vecchie (Windows-1252, ISO-8859) mantengono le righe con le lettere accentate.
- Il filtro per le parolacce e le sostituzioni di parole valgono anche su Cast e nel Vibe player dell'app.
- Un film in pausa non fa più codificare il server fino alla fine; cambiare qualità riparte da dove sei; uno stream interrotto risponde subito invece che dopo 45 secondi.
- Se associ un worker remoto dal computer stesso del server viene mostrato il suo indirizzo di rete, non "localhost"; Copia funziona sulle pagine in semplice http.
- Rinominare o spostare la cartella di un film o di una serie mantiene per tutti lo stato di visione, i punti di ripresa, i preferiti, La mia lista e le raccolte.
- Scansioni della libreria: gli episodi con nomi in stile scene ("S01E05.720p") ricevono i loro titoli reali, i film senza anno in una cartella condivisa sono film separati, una serie chiamata "Extras" o una cartella di film "Shorts" non vengono più nascoste, e una serie divisa tra due cartelle della libreria è una sola serie.
- Il filtro Visto e l'ordinamento Ultima riproduzione funzionano per le serie; Casuale non ripete più titoli durante lo scorrimento; le raccolte contano solo ciò che ogni profilo può vedere.
- TV in diretta: una risposta vuota di un provider non cancella più l'elenco dei canali (con i tuoi numeri e nomi) né i suoi film; compaiono i nuovi episodi delle serie di quelle sorgenti; i programmi senza ora di fine restano nella guida.
- Registrazioni: uno stream che si interrompe a metà viene ripreso e unito invece di essere salvato incompleto; lo stesso programma su due canali viene registrato in due file; le regole delle serie legate a un canale trovano tutte le loro messe in onda.
- Le compilation restano un unico album; i titoli dei podcast mostrano i loro apostrofi.
- **Español, Français e Italiano**: l'interfaccia ora è disponibile anche in spagnolo, francese e italiano (**Impostazioni → Schermo → Lingua**), e il rumeno si può scegliere come lingua preferita per sottotitoli e audio.
- **Ogni schermata nella tua lingua**: più di 100 punti che mostravano ancora parole inglesi in spagnolo, francese, italiano e rumeno (schermate di playlist e raccolte, conteggi della libreria, quote delle richieste, ruoli di cast e troupe, le statistiche del player, elenchi dei dispositivi, intestazioni di CarPlay e Android Auto, messaggi di errore…) ora sono tradotti, e le frasi non vengono più composte con pezzi in inglese.
- **Assistenza nella tua lingua**: tutti gli articoli del Centro assistenza ora sono anche in spagnolo, francese, italiano e rumeno, e la ricerca funziona nella tua lingua.
- La riga **Motivo** del player (in *Statistiche per nerd*) e la dashboard di amministrazione spiegano la transcodifica nella tua lingua, e anche la pagina "Server offline" la parla.
- I nomi dei dispositivi non mescolano più le lingue: i browser accedono ad esempio come "Chrome · Windows" (quelli esistenti vengono rinominati con l'aggiornamento).
- Anche le pagine di amministrazione parlano la tua lingua: il rapporto di rilevamento hardware, i dettagli di ogni stream nella dashboard, l'avanzamento delle importazioni, lo stato dei download e queste note di rilascio.
- **Sottotitoli con il nome della lingua** ("Film.English.srt", "Subs/English.srt", "Subs/2_Romanian.srt") ora vengono riconosciuti, quindi la tua lingua dei sottotitoli preferita li attiva (prima venivano proposti ma mai scelti in automatico). Ripeti la scansione della libreria per rilevarli.
- **Scegli audio e sottotitoli prima di premere Riproduci**: la pagina di un film o di un episodio ha i selettori di audio e sottotitoli accanto a Riproduci (web, TV e app per telefono). *Automatico* mostra cosa sceglierebbero le tue preferenze.
- **Avvia radio** dal brano in riproduzione funziona nelle librerie musicali grandi (falliva con "No playable tracks for that seed").
- **Fatte per te**: Mix giornaliero 1–4 e In loop ogni giorno, Scoperte settimanali il lunedì e Novità su {{product}} il venerdì, create in base a ciò che ognuno ascolta e gli piace. Sono private e non modificabili, e compaiono in una riga **Fatte per te** nella Home, nella pagina della libreria musicale e in Playlist; chi ha appena iniziato vede quanto deve ancora ascoltare per averle. La riga è attiva di default; gli amministratori possono nasconderla in **Studio di branding → Righe della Home**. Vedi [Brani che ti piacciono, playlist condivise e Fatte per te](help:made-for-you).
- **Brani che ti piacciono**: ogni brano ha un cuore (elenchi dei brani, player musicale, In riproduzione, coda), e i brani a cui metti Mi piace si raccolgono nella playlist **Brani che ti piacciono**, i più recenti in cima, prima delle altre playlist.
- **Condividi una playlist** con tutti sul server con **Condividi con tutti** nella sua pagina. Le playlist restano private finché non lo fai (nemmeno gli amministratori le vedono). Ora puoi rinominare le tue playlist e riordinarne i brani (trascinandoli o con **Sposta su** / **Sposta giù**), e chiunque può usare **Salva una copia** su una playlist condivisa o fatta per lui. Le app Subsonic vedono le playlist condivise come pubbliche.
- **La radio su tutta la libreria**: **Avvia radio**, Il tuo DJ e i mix ora scelgono tra tutti i brani che puoi ascoltare, non solo tra una parte di una libreria grande.
- **Nuove uscite** (il venerdì): nuovi album, EP e singoli degli artisti che ascolti che il server non ha ancora, ognuno con un pulsante **Richiedi** che poi mostra **Richiesto** e infine **Disponibile**.
- Aggiorna l'app per telefono e TV per avere i cuori, Fatte per te, le Nuove uscite e i pulsanti per condividere le playlist; le playlist condivise, Brani che ti piacciono e la nuova radio funzionano già con l'app attuale.
- **In riproduzione entra nei telefoni piccoli**: sugli iPhone piccoli i pulsanti di riproduzione, pausa e salto non escono più dal fondo della schermata In riproduzione dell'app per telefono; la copertina si rimpicciolisce per far loro spazio.
- **Download per persona**: su un telefono o tablet condiviso, ogni persona e profilo vede, riproduce ed elimina solo i propri download, e i progressi offline vengono inviati con il proprio account. I download fatti prima di questo aggiornamento vanno al titolare dell'account, mai a un profilo per bambini.
- **Correzioni nell'app per telefono e TV**: niente più arresti quando l'app si apre da un link; la musica si ferma quando esci o cambi profilo; il telecomando TV non avvia più musica nascosta; collegare un Chromecast lascia in pausa la musica in pausa; In riproduzione entra nei telefoni in orizzontale e sugli iPad; gli elenchi si aggiornano dopo una modifica; il mini player non copre più i pulsanti; l'intestazione della guida TV entra nei telefoni piccoli; le etichette lunghe vanno a capo; l'app si ricollega da sola dopo essere stata offline.
- **Correzioni sul web**: le pagine di film ed episodi tornano a entrare nello schermo del telefono quando compaiono i selettori di audio e sottotitoli; il menu del brano (⋯) si vede sul telefono e si raggiunge con il telecomando TV; l'errore di accesso è tradotto.
- **Registrazioni e Subsonic**: le regole per le serie registrano solo i canali che il proprietario può guardare e si fermano se perde il permesso; le app Subsonic non possono più scaricare quando i download sono disattivati; i controlli dei podcast compaiono solo a chi può gestirli.
- **iPhone Duo e pieghevoli**: l'app per iPhone è ora compilata con l'SDK di iOS 27.1, quindi occupa entrambi gli schermi dell'iPhone pieghevole invece di girare in una piccola finestra con bande nere. Il layout segue larghezza e altezza della finestra, così lo schermo esterno basso, il Galaxy Z Fold aperto e la vista divisa dell'iPad hanno il layout giusto. Gli schermi grandi hanno una barra di navigazione laterale, In riproduzione occupa tutto lo schermo e il player video tiene i controlli lontani dalla piega quando il telefono è piegato a metà.
- **Più facile da usare**: aree di tocco più grandi, supporto completo a VoiceOver e TalkBack (anche per scorrere audiolibri e podcast), colori più leggibili in tutti i temi, l'opzione «Come il sistema» per chiaro/scuro, etichette sotto i pulsanti d'azione nelle pagine dei titoli e nessun contenuto sotto la fotocamera o il notch in orizzontale.
- **Player video**: tocca due volte il lato sinistro o destro per saltare di 10 secondi; gli scorrimenti per luminosità e volume non interferiscono più con i gesti di sistema; il pulsante per saltare la sigla non copre più i controlli.
- **TV**: testo più grande e margini sicuri per i televisori che tagliano i bordi dell'immagine.
- **Android**: la tastiera non copre più i campi di accesso e abbinamento, piegare il telefono mantiene la posizione e il gesto indietro mostra l'anteprima.
- **CarPlay e Android Auto nella tua lingua**: le schermate dell'auto (A seguire, messaggi di caricamento e di errore, pulsanti di salto e di velocità) seguono ora la lingua dell'app in inglese, rumeno, spagnolo, francese e italiano.
- **Privacy in Android Auto**: solo Android Auto, il centro multimediale dell'auto, l'Assistente Google, il Bluetooth, la schermata di blocco e gli altri controller di sistema attendibili possono sfogliare la libreria dal servizio per l'auto; le altre app possono mettere in pausa e riprodurre, ma non vedono nulla.
- **Messaggi di accesso tradotti**: gli avvisi «Troppi tentativi» e «Account bloccato» compaiono ora nella tua lingua sul web e nell'app per telefono e TV, con i minuti da attendere.
- Ogni client è limitato a 1.200 richieste al minuto (molto sopra l'uso normale); vedi `MEDIAMAX_RATE_LIMIT`.
- Le note di rilascio sono state spostate qui dal pop-up che compariva dopo un aggiornamento.
- Gli anni si leggono "2026" ovunque, non "2,026".

Vedi [Transcodifica hardware e Rileva hardware](help:admin-transcoding) per i dettagli.
