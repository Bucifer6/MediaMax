---
title: Fai aiutare altri computer
summary: Installa Vibe Worker su un altro PC Windows, approvalo e lascia che converta film per il tuo server.
section: admin
audience: admin
keywords: vibe worker, altri computer, altro pc, secondo computer, aiuto, worker, approvare, codice, richiesta, pausa, batteria, in uso, icona, orologio, servizio in background, aggiornamento, memoria, rimuovere, chiedi di nuovo, server lento, convertire, transcodifica
related: admin-transcoding, buffering, admin-updates, admin-security
order: 6.5
---

Quando un dispositivo non può riprodurre un film così com'è, {{product}} lo converte. Per un piccolo server è molto lavoro. Può farlo al suo posto un altro PC Windows di casa, con o senza scheda video. Ci installi un piccolo programma, **Vibe Worker**, e approvi il PC una volta sola. Da quel momento aiuta da solo.

Il PC legge ogni film attraverso la rete di casa e non ne conserva copie. Non gli servono cartelle condivise.

## Che cosa serve {#needs}

- Un PC con Windows 10 o 11 (64 bit) nella stessa rete di casa del server. Un cavo di rete è meglio del Wi-Fi: 100 Mbit/s portano circa tre film Full HD alla volta.
- Non il PC su cui gira il server. Quello converte già i film.
- Per Linux, Mac o Docker c'è un comando: vedi [Altri computer](help:admin-transcoding#other-computers).

## Installa Vibe Worker {#install}

1. Sull'altro PC apri {{product}} in un browser, accedi come amministratore e vai in **Amministrazione → Impostazioni del server → Transcodifica → Altri computer**.
2. In **Aggiungi un altro computer** premi il pulsante per il download e apri il file. Il programma di installazione è in inglese.
3. Windows può avvisare di un autore sconosciuto. Premi **Ulteriori informazioni** e poi **Esegui comunque**. Dove è attivo *Smart App Control* (Controllo intelligente delle app), Windows può rifiutare del tutto il programma: allora quel PC non può aiutare.
4. Scegli come deve funzionare (vedi [più sotto](help:admin-other-computers#background)). Se non sei sicuro, lascia ciò che è già selezionato.
5. Alla fine si apre la pagina di Vibe Worker. Dai un nome al PC e premi **Inizia**.

Il programma di installazione rifiuta una cartella che altre persone che usano il PC potrebbero modificare, e ne indica una sicura. La cosa più semplice è lasciare la cartella che propone.

## Collega e approva {#approve}

1. La pagina trova il tuo server da sola. Premi **Connetti**. Mostra un codice di sei cifre.
2. Apri {{product}} in un browser, o nella versione più recente dell'app per telefono, e vai in **Amministrazione → Panoramica**. Lì c'è scritto che il PC vuole aiutare, con un codice.
3. **Confronta i due codici.** Premi **Approva** solo se sono uguali. Se non lo sono, o se nessuno in casa lo ha appena fatto, premi **Rifiuta**.
4. Il PC testa il suo hardware. Ci vuole circa un minuto. Poi aiuta.

Una richiesta vale 10 minuti. Dopo, premi **Chiedi di nuovo** sul PC e approvalo un'altra volta.

Se **I nuovi computer possono chiedere di unirsi** è disattivato, nessun nuovo PC può chiederlo. Quelli che hai approvato continuano ad aiutare.

## Se il server non viene trovato {#not-found}

- Il server è acceso e i due computer sono nella stessa rete? Il Wi-Fi per gli ospiti è una rete a parte.
- Su uno dei due è attiva una VPN? Disattivala e premi **Cerca di nuovo**.
- Il server gira su Windows? Allora la sua rete deve essere impostata su *Privata* nelle impostazioni di Windows.
- Il server gira in Docker? Allora spesso non viene trovato da solo. Premi **Scrivi l'indirizzo** e scrivi quello che usi in casa nel browser, per esempio `192.168.1.20:8484`. Se poi la pagina chiede di due indirizzi, premi **Continua**: con Docker è normale. Se in seguito l'indirizzo del server cambia, scrivilo anche sul PC.
- Un reverse proxy inoltra tutto al server? Scrivi l'indirizzo del server stesso, non quello del proxy. Se il proxy è in un container sullo stesso PC del server, altri computer possono essere rifiutati comunque: aggiungilo in **Amministrazione → Rete e HTTPS** come proxy attendibile (vedi [Rete e HTTPS](help:admin-network)).

## Quando aiuta {#use}

In **Altri computer** ogni PC ha la scelta **Usalo**:

| **Usalo** | Che cosa significa |
|---|---|
| **Automaticamente** | Il PC riceve un film ogni volta che è quello che lo converte meglio. Un PC appena approvato comincia così, a meno che prima non fosse stato scelto per lui **Solo se il server è occupato**. |
| **Solo se il server è occupato** | Riceve un film solo quando nessun altro lo converte con un buon margine. |
| **Mai** | Non riceve film. |

In modalità Avanzata conta anche il tuo elenco. I dispositivi di un PC approvato si aggiungono da soli alla fine di quell'elenco, e puoi spostarli. La TV in diretta e alcuni altri film vengono sempre convertiti sul server.

**Metti in pausa** lascia riposare il PC finché qualcuno non preme **Continua**. Puoi farlo in **Altri computer**, e chiunque sia davanti al PC può farlo lì. I film che sta convertendo continuano altrove o finiscono lì.

Il PC si trattiene anche da solo:

- **Mentre qualcuno lo usa**, se lo vuoi: attiva **Converti solo quando nessuno usa questo computer** sulla sua pagina. In uso vuol dire: un tasto o il mouse negli ultimi 5 minuti, un programma a schermo intero, o altri programmi che tengono occupato il processore. Senza questa opzione continua ad aiutare, ma i suoi programmi vengono prima.
- **Durante un gioco o un altro programma a schermo intero** riceve un film solo quando nessun altro lo converte con un buon margine. Se l'opzione qui sopra è attiva, in quel momento non accetta nuovi film.
- **A batteria** un portatile non accetta nuovi film. Collegalo alla corrente, anche per il test dell'hardware.
- **In standby** non può aiutare. Mentre converte un film resta acceso. Per averlo sempre pronto, imposta un tempo più lungo nelle impostazioni di alimentazione di Windows.

## Che cosa significa ogni stato {#states}

| In **Altri computer** | Che cosa significa |
|---|---|
| *Garage PC vuole aiutare a convertire film* | Ti sta aspettando. Confronta i codici, poi premi **Approva** o **Rifiuta**. |
| *Approvato, ma non ancora connesso.* | Dovrebbe connettersi entro un minuto. Se no, guarda la pagina su quel PC. |
| *Sta testando il proprio hardware per la prima volta.* | Aspetta circa un minuto. |
| *Pronto* | Aiuta quando serve. |
| *Converte 2 film* | È al lavoro. |
| *In pausa* | Qualcuno ha premuto **Metti in pausa**. Premi **Continua** quando può aiutare di nuovo. |
| *A batteria* | Collegalo alla corrente. |
| *In attesa perché qualcuno usa quel computer* | Qualcuno ha usato lì un tasto o il mouse, è in esecuzione un programma a schermo intero, o altri programmi tengono occupato il processore. Riprende da solo, al più tardi circa 5 minuti dopo che è finito. Se aspetta ancora anche se non c'è nessuno, apri **Vibe Worker** dal menu Start su quel PC: forse la sua icona è chiusa. |
| *In standby, ultima connessione: 21:40* | È andato in standby o è stato spento. Torna da solo quando è acceso. |
| *Non raggiungibile, ultima connessione: 21:40* | È spento, sta installando un aggiornamento (ci vogliono uno o due minuti), o la sua rete si è interrotta: torna da solo quando è finito. Come app accanto all'orologio non è raggiungibile nemmeno finché non hai effettuato l'accesso lì. Se qualcuno ha premuto *Exit* sulla sua icona, apri **Vibe Worker** dal menu Start su quel PC. |
| *Aiuta solo quando gli altri sono occupati: la connessione con lui si è interrotta tre volte in un'ora.* | La sua connessione non è stabile. Spesso aiuta un cavo di rete. Riceve di nuovo film come prima quando ha resistito un'ora. |
| *Aiuta solo quando gli altri sono occupati: lì è in esecuzione un programma a schermo intero.* | Finisce quando si chiude il programma. |
| *Questo computer è due volte nell'elenco.* | Prima era abbinato con un comando e ora ha Vibe Worker. Premi **Rimuovi** nella voce più vecchia e ferma il comando su quel PC. |
| *Aggiorna prima questo server.* | Il PC non può ottenere la versione del tuo server, perché GitHub ne offre solo una più nuova. Aggiorna il server, poi il PC potrà seguirlo. |
| *L'aggiornamento a Vibe 1.0.70 non è riuscito. Premi Aggiorna per riprovare.* | Nel frattempo continua ad aiutare. Se non premi **Aggiorna**, riprova da solo un giorno dopo. |

Sul PC stesso la pagina di Vibe Worker può dire anche questo:

| Sul PC | Che cosa fare |
|---|---|
| *Un amministratore ha rimosso questo computer.* | Premi **Chiedi di nuovo** se deve tornare ad aiutare, e approvalo. |
| *Vibe è stato configurato di nuovo, oppure un altro computer si spaccia per lui.* | Hai configurato il server da zero, senza backup? Allora premi **Chiedi di nuovo** e approva il PC. Altrimenti non premerlo: scopri prima quale computer risponde lì. |
| *Vibe non riconosce più questo computer.* | Probabilmente il server è stato ripristinato da un backup di prima che approvassi questo PC. Premi **Chiedi di nuovo** e approvalo. |
| *Un altro computer usa lo stesso abbinamento. Questo disco è stato copiato?* | Due PC dicono di essere lo stesso, quasi sempre perché il disco di uno è stato copiato sull'altro. Premi **Abbina di nuovo questo computer** sul PC che lo dice, e approvalo. |

## In background o accanto all'orologio {#background}

Il programma di installazione chiede come deve funzionare Vibe Worker. Puoi cambiarlo più tardi sulla sua pagina, in **Impostazioni**.

- **Come servizio in background: aiuta dall'avvio di Windows**. Nessuno deve effettuare l'accesso. Va bene per la maggior parte dei PC.
- **Come app accanto all'orologio: aiuta solo mentre hai effettuato l'accesso**. Scegli questo se la scheda video funziona solo così. La pagina lo dice quando è il caso.

Se un amministratore lo cambia mentre la persona che lo ha configurato non ha effettuato l'accesso, per ora tutto resta com'è: la pagina dice che l'altro modo aspetta finché quella persona non accede e lo consente. Se non si sa chi sia quella persona, esegui di nuovo il programma di installazione di Vibe Worker e scegli lì.

In entrambi i casi c'è un'icona accanto all'orologio. Windows può nasconderla dietro la piccola freccia. Fai doppio clic sull'icona per aprire la pagina, o fai clic con il tasto destro per aprire il suo menu. Quel menu è in inglese: con *Pause* Vibe Worker smette per ora di aiutare, e con *Go on* torna ad aiutare. Se l'icona non c'è, apri **Vibe Worker** dal menu Start.

Chiunque sia davanti al PC può vedere la pagina e premere **Metti in pausa**. La persona che lo ha configurato può cambiare anche il resto, aprendolo dal menu Start. Può farlo anche un amministratore di questo PC: basta fare clic con il tasto destro sull'icona e scegliere *Change settings…*. Se il programma di installazione ha chiesto la password di un altro account, la persona che lo ha configurato è chi aveva effettuato l'accesso a Windows.

## Aggiornamenti {#updates}

Vibe Worker segue il tuo server. Quando il server è aggiornato, ogni PC scarica la stessa versione da GitHub e la installa quando non sta convertendo nessun film. Windows non chiede nulla.

- Su un server installato con il programma di installazione per Windows l'opzione per questo è **Installa automaticamente gli aggiornamenti**, nella pagina **Amministrazione → Aggiornamenti**. Lì deve essere attiva anche **Controlla automaticamente le nuove versioni**.
- Su ogni altro server è **Aggiorna automaticamente gli altri computer**, in **Altri computer**.
- Se una di queste è disattivata, premi **Aggiorna** accanto al PC.

Su un PC molto lento l'icona può mancare dopo un aggiornamento, finché qualcuno non effettua di nuovo l'accesso. Se apri **Vibe Worker** dal menu Start, torna subito.

## Quanta memoria usa {#memory}

| Che cosa fa il PC | Memoria |
|---|---|
| Aspetta film | circa 100 MB |
| Ogni film Full HD | circa 0,4 GB |
| Un film 4K HDR | 0,9 GB con 4 core del processore, da 1,1 a 1,3 GB con 8 |

Un PC a corto di memoria non riceve nessun film per cui non ce n'è abbastanza.

## Quando cambia qualcosa {#changes}

- **Un altro nome, un altro test:** premi **Rinomina** o **Testa di nuovo l'hardware** in **Altri computer**.
- **Una nuova scheda video** viene testata da sola. In modalità Avanzata riceve una voce propria nel tuo elenco, e puoi togliere quella della vecchia scheda. Se non funziona in background, esegui di nuovo il programma di installazione di Vibe Worker: scopre come Windows la lascia lavorare.
- **Il PC aiutava già con un comando:** usa l'uno o l'altro, mai tutti e due. Vibe Worker riceve una voce propria alla fine del tuo elenco. Ciò che avevi impostato a mano nella vecchia voce non viene ripreso. Per tornare al comando, premi **Rimuovi** nella voce nuova e porta quella vecchia da **Mai** ad **Automaticamente**.
- **Il server ha un nuovo indirizzo:** il PC lo cerca da solo. Con un server in Docker premi **Scrivi l'indirizzo** sul PC.
- **Il server è stato configurato da zero senza il suo backup:** premi **Chiedi di nuovo** su ogni PC e approvalo una volta. Con il backup non c'è niente da fare.
- **Due server dallo stesso backup:** lasciane acceso solo uno. I PC non possono distinguerli.
- **Un altro server:** premi **Cambia server** sul PC. Se poi la pagina dice che non è stato possibile avvisare il vecchio server, premi lì **Rimuovi**.
- **Il PC non deve più aiutare:** disinstalla Vibe Worker nelle impostazioni di Windows. Se fai eliminare anche le sue impostazioni, sparisce dall'elenco. Se c'è ancora, premi **Rimuovi**.

## È sicuro? {#safe}

- **Confronta i codici ogni volta.** Un computer che approvi può leggere i film che converte e decide che aspetto ha la loro immagine. Non riceve account, né impostazioni, né la libreria.
- **Un computer che finge soltanto di essere il tuo server** potrebbe approvare lui stesso il PC e usarne la potenza di calcolo. Dal tuo vero server non ottiene nulla. Perciò alla fine guarda in **Altri computer**. Se il PC non è nell'elenco, premi **Non c'è**.
- **Chi riesce a deviare il traffico dentro la tua rete di casa** potrebbe mettersi in mezzo. Lo impedisce solo un server che si apre con `https://` (vedi [Rete e HTTPS](help:admin-network)).

Quando chiedi aiuto, il file di **Amministrazione → Attività e log → Scarica diagnostica** può contenere nomi di film, di spettatori e dei tuoi computer. Controllalo prima di condividerlo.
