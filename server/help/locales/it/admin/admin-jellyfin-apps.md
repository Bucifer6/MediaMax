---
title: Usare le app Jellyfin con {{product}}
summary: Permetti alle persone di guardare e ascoltare nelle app Jellyfin ufficiali, con il loro account {{product}}, finché le app {{product}} non saranno nei loro store.
section: admin
audience: admin
keywords: app jellyfin, connessione rapida, sito web di jellyfin, jellyfin, jellyfin apps, android tv, swiftfin, findroid, streamyfin, infuse, quick connect, jellyfin web, /jellyfin, 7359
related: admin-users, admin-network, admin-live-tv, apps-and-devices
order: 21
---

{{product}} può rispondere alle app Jellyfin ufficiali, così le persone possono guardare e ascoltare su una TV o un telefono con il loro account {{product}}, finché le app {{product}} non saranno nei loro store.

## Attivarlo {#turn-on}

Apri **Amministrazione → App Jellyfin** e attiva **Consenti le app Jellyfin**.

- È disattivato per impostazione predefinita.
- L'attivazione e la disattivazione vengono registrate in **Amministrazione → Attività**.
- Finché è disattivato, l'indirizzo non risponde e le app non possono connettersi. Riattivalo e le app che avevano effettuato l'accesso riprendono da dove erano.

## L'indirizzo {#address}

Dai alle persone l'indirizzo mostrato sotto **Indirizzo del server** nella pagina. Termina con `/jellyfin`, per esempio `https://media.example.com/jellyfin` o `http://192.168.1.20:8484/jellyfin`.

- Le app sulla stessa rete di casa possono anche trovare il server da sole (porta UDP 7359, solo mentre l'interruttore è attivo).
- Fuori casa, le app seguono le stesse regole di accesso remoto di {{product}}: vedi [Rete e HTTPS](help:admin-network).

## Quali app {#apps}

Pensato per:

- Jellyfin per Android TV (anche su Fire TV)
- Jellyfin per Android
- Jellyfin Mobile per iPhone e iPad
- Swiftfin

Dovrebbero funzionare anche: Findroid, Streamyfin, Infuse e il sito web di Jellyfin in un browser su `/jellyfin/web`.

Le app Emby non sono supportate.

## Il sito web di Jellyfin e le app per telefono {#website}

Le app ufficiali per Android e iPhone caricano il sito web di Jellyfin dal server. {{product}} lo scarica una volta dal sito di Jellyfin quando attivi l'interruttore (circa 285 MB da scaricare, circa 58 MB conservati) e lo controlla prima di usarlo. Sotto **Il sito web di Jellyfin** la pagina mostra l'avanzamento, Pronto, oppure l'errore con **Riprova**.

Un server senza internet:

1. Scarica `jellyfin_12.4.tar.gz` su un altro computer.
2. Nella pagina, scegli **Carica il file**, oppure metti il file, con esattamente quel nome, nella cartella dei dati di {{product}} (la pagina mostra il percorso completo) e scegli **Usa questo file**.

{{product}} legge solo quel file e lo controlla allo stesso modo. Il sito web di Jellyfin non viene mai distribuito con {{product}}, a causa della licenza di Jellyfin.

## Accedere {#sign-in}

- Le persone accedono con il nome utente e la password di {{product}}.
- **Quick Connect**: l'app mostra un codice; approvalo su `/link` in un'app o un browser {{product}} in cui hai già effettuato l'accesso, e scegli lì il profilo.
- I profili, gli account con accesso in due passaggi e gli account con accesso unico (single sign-on) possono usare solo Quick Connect.
- Quick Connect richiede che **Codici di collegamento** sia attivo in **Amministrazione → Studio di branding**.
- Le app Jellyfin con accesso effettuato compaiono tra i dispositivi della persona e sotto **App Jellyfin con accesso effettuato** nella pagina. Disconnettere lì un dispositivo disconnette l'app.

## Cosa ottengono le persone {#what-works}

- Film, serie, raccolte, Continua a guardare e Prossimi, ricerca, generi e persone.
- Stato di visione, punti di ripresa e preferiti, condivisi con le app {{product}}.
- Riproduzione diretta o la transcodifica di {{product}}, con la scelta di audio e sottotitoli.
- Pulsanti per saltare l'intro e i titoli di coda dove {{product}} ha i marcatori.
- Anteprime sulla barra di avanzamento quando il trickplay è attivo in **Amministrazione → Impostazioni del server → Trickplay** ed è stato generato.
- Musica: album, artisti, playlist, Instant Mix dalla radio di {{product}} e testi.
- TV in diretta per chi ha il permesso: i canali nell'ordine di ciascuno, la guida, le registrazioni e la programmazione. Solo chi ha il permesso di registrare può registrare.

L'accesso alle librerie, i limiti parentali, i tag bloccati, gli orari di visione, i limiti di stream e il permesso di transcodifica di ogni utente si applicano esattamente come in {{product}}.

## Non supportato {#not-supported}

- Gestire il server da un'app Jellyfin o dal pannello di Jellyfin: mostra pagine di sola lettura e "Gestisci questo in {{product}}".
- SyncPlay.
- Controllare un altro dispositivo ("Riproduci su").
- Download e sincronizzazione offline nelle app Jellyfin.
- L'opzione "lettore esterno" di Jellyfin per Android.
- L'editor dei metadati di Jellyfin, la ricerca dei sottotitoli, i plugin e la modifica dei testi.
- Cambiare password o immagini.
