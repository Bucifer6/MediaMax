---
title: Passare da Emby, Jellyfin o Plex
summary: Importa utenti, permessi, cronologia di visione, punti di ripresa, preferiti, playlist e collezioni da Emby, Jellyfin o Plex e invia a ogni persona un link per impostare la password.
section: admin
audience: admin
keywords: emby, jellyfin, plex, migrare, migrazione, migrate, importare, importazione, import, trasferire, passare, cambiare server, utenti, visti, cronologia, history, riprendi, punti di ripresa, preferiti, favorites, playlist, collezioni, boxset, password, chiave api, api key, token plex, x-plex-token, mappatura percorsi, path mapping, playback reporting, importazione playlist, spotify, tidal, youtube, google cloud, client id, uri di reindirizzamento
related: admin-users, admin-libraries, admin-backups, playlist-import
order: 18
---

**Amministrazione → Importa da un altro server** copia ciò di cui i tuoi utenti hanno bisogno da **Emby Server 4.x**, **Jellyfin 10.8+** o
**Plex Media Server** a {{product}}. Il vecchio server viene solo letto, mai modificato, quindi puoi tenerli attivi entrambi mentre
le persone si spostano. Scegli in cima alla pagina il server da cui provieni; ognuno mantiene le proprie impostazioni.

## Prima di iniziare {#before-you-start}

1. Aggiungi le tue librerie a {{product}} e lascia terminare la prima scansione: i titoli che non sono ancora in una libreria di {{product}}
   non possono ricevere la cronologia di visione.
2. Procurati una chiave per il vecchio server:
   - **Emby**: *Impostazioni → Avanzate → Chiavi API*, crea una chiave.
   - **Jellyfin**: *Dashboard → Chiavi API*, aggiungi una chiave.
   - **Plex**: il token del **proprietario del server**. Accedi a Plex Web come proprietario, apri un titolo qualsiasi, scegli
     *⋯ → Ottieni info → Visualizza XML* e copia il valore dopo `X-Plex-Token=` nella barra degli indirizzi.

## Connessione {#connect}

Inserisci l'indirizzo del server e la chiave, poi **Verifica connessione** e **Salva**. La chiave (o il token) viene salvata sul
server e non viene più mostrata.

- Emby / Jellyfin: di solito `http://192.168.1.20:8096` (alcune configurazioni di Emby richiedono `/emby` alla fine).
- Plex: il server sulla tua rete di casa, di solito `http://192.168.1.20:32400`. {{product}} chiede anche a
  **plex.tv** (via internet) i tuoi utenti, le librerie che condividi con loro e i loro token di accesso.

Se il vecchio server vede i tuoi contenuti con percorsi diversi da quelli di {{product}} (un altro computer, lettere di unità Windows, un
container), aggiungi delle **Mappature dei percorsi**, per esempio `D:\Movies` → `/mnt/d/Movies`. Servono ad abbinare file e
librerie.

## Anteprima {#preview}

Entrambe le anteprime sono prove a vuoto: leggono il vecchio server e non modificano nulla.

- **Anteprima rapida** chiede solo i conteggi (visti, punti di ripresa, preferiti, cronologia, playlist per utente). Richiede
  pochi secondi anche con decine di migliaia di titoli e decine di utenti.
- **Anteprima completa** legge e abbina ogni titolo, così puoi vedere quanti verranno trovati e perché altri no.

L'anteprima mostra:

- **Librerie**: a quale libreria di {{product}} corrisponde ogni vecchia libreria, per cartella (dopo le mappature dei percorsi) o per nome.
  Gli utenti ricevono solo le librerie che corrispondono a una libreria che potevano vedere; *Tutte le librerie* resta *Tutte*.
- **Utenti**: *Crea* (nuovo account), *Unisci dati* (esiste già un account con lo stesso nome utente, oppure è stato importato
  in precedenza: vengono aggiunti solo i dati di visione), *Aggiorna* (sovrascrive anche i suoi permessi) o *Salta*. Togli la spunta a chi non
  vuoi importare. Le note sotto un nome spiegano tutto ciò che non è stato possibile copiare esattamente.
- **Conteggi degli abbinamenti**. I titoli vengono abbinati prima per id TMDB/IMDb/TVDB (gli episodi tramite l'id della serie più numero di stagione ed
  episodio), poi per percorso del file, poi per titolo e anno. Alcuni esempi non abbinati ti aiutano a correggere le mappature dei percorsi.

## Cosa viene copiato {#what-is-copied}

| | Emby | Jellyfin | Plex |
|---|---|---|---|
| Nome utente, nome visualizzato | ✓ | ✓ | Nome utente Plex (utenti gestiti: il loro nome) e titolo |
| Amministratore | ✓ | ✓ | Il proprietario del server |
| Disattivato | ✓ | ✓ | — |
| Mostrato nella schermata di accesso | Salvo *hidden from login screens* | Salvo *hidden* | Membri di Plex Home |
| Streaming fuori casa | *Allow remote connections* | *Allow remote connections* | Sempre consentito |
| Stream simultanei massimi | *Simultaneous stream limit* | *Maximum active sessions* | Illimitati |
| TV in diretta / DVR | ✓ | ✓ | *Allow Live TV* |
| Download | ✓ | ✓ | *Allow downloads (sync)* |
| Classificazione massima dei contenuti | Classificazione parentale | Classificazione parentale | Filtro di classificazione della condivisione; gli utenti con restrizioni che non ne hanno uno ricevono PG |
| Accesso alle librerie | ✓ | ✓ | Librerie condivise (nessuna quando plex.tv non indica quali) |
| Visto, numero di riproduzioni, ultima riproduzione | ✓ | ✓ | ✓ (quelli di ciascun utente) |
| Posizione di ripresa | ✓ | ✓ | ✓ (utenti con un token di condivisione) |
| Preferiti | ✓ | ✓ | Plex non li ha |
| Cronologia di riproduzione | Plugin Playback Reporting | Plugin Playback Reporting | Cronologia di visione del server |
| Playlist | ✓ | ✓ | Playlist video (utenti con un token di condivisione) |
| Collezioni | ✓ | ✓ | ✓ |
| Metadati e artwork (facoltativo) | ✓ | ✓ | ✓ (primi generi e membri del cast) |

I titoli visti non vengono mai segnati come non visti qui, i numeri di riproduzione possono solo aumentare e un punto di ripresa viene saltato se il titolo è
già visto in {{product}} o ha una posizione più recente. I *blocked tags* di Jellyfin non possono essere copiati; i risultati lo segnalano.

**Metadati e artwork** copia descrizioni, generi, cast, valutazioni, date di uscita, poster, sfondi, loghi, poster
delle stagioni e immagini degli episodi per i titoli abbinati. Compila solo ciò che manca a {{product}}, a meno che tu non attivi
*Sostituisci i metadati che {{product}} ha già*, e non modifica mai un campo che hai bloccato su un titolo. L'artwork viene copiato
su questo server, quindi continua a funzionare anche dopo che hai spento il vecchio server. Per trasferire solo i metadati, togli la spunta a ogni
utente prima di iniziare.

### Utenti Plex {#plex-users}

- **Amici** con cui condividi il server: {{product}} usa il token di accesso che plex.tv conserva per ogni condivisione per leggere
  i contrassegni di visione, i punti di ripresa e le playlist di quella persona.
- Gli **utenti gestiti di Plex Home** di solito non hanno un token del genere. Per loro i titoli visti (con la data) provengono dalla
  cronologia di visione del server; punti di ripresa e playlist non possono essere letti.
- Plex non ha limiti per utente sull'accesso remoto o sugli stream, quindi gli utenti Plex importati non ne hanno. Gli indirizzi e-mail di Plex
  non vengono salvati.

### Cronologia di riproduzione {#play-history}

Le righe della cronologia alimentano le statistiche dei tuoi utenti e l'*Anno in rassegna*. Plex le conserva sul server. Emby e Jellyfin le hanno
solo con il plugin **Playback Reporting**; senza di esso l'importazione salta semplicemente la cronologia e lo segnala.

## Password e link per impostare la password {#passwords-and-set-password-links}

Il vecchio server non rivela le password, quindi i nuovi account ricevono una password casuale che nessuno conosce e un **link
monouso per impostare la password**. Dopo l'importazione, i risultati elencano ogni link: **Copia link** per ogni persona, **Copia tutti i link**
oppure **Scarica CSV**. I link funzionano una sola volta e scadono dopo il numero di giorni che hai scelto. Trattali come password.

Eseguendo di nuovo l'importazione vengono generati nuovi link per chi non ha ancora usato il proprio (i link precedenti smettono di funzionare).
Gli account già esistenti mantengono la loro password. Gli utenti disattivati non ricevono alcun link.

## Eseguirla di nuovo {#running-it-again}

L'importazione viene eseguita in background mostrando l'avanzamento di ogni passaggio; puoi lasciare la pagina. Puoi eseguirla tutte le volte che
vuoi in sicurezza, per esempio dopo una scansione della libreria per recuperare i titoli che mancavano: gli account non vengono duplicati, playlist e
collezioni vengono integrate anziché copiate due volte, le righe della cronologia non vengono aggiunte due volte e nulla di ciò che è già stato visto
viene mai azzerato. Viene eseguita una sola importazione alla volta. Ogni esecuzione viene registrata in **Amministrazione → Attività e log**.

## Importazione playlist {#playlist-import}

Oltre all’importazione del server qui sopra, ogni utente può portare le proprie playlist da Spotify, Tidal,
YouTube / YouTube Music, Deezer, Plex o da un file di esportazione (**Playlist → Importa playlist**, vedi
*Porta le tue playlist*). In **Impostazioni del server → Importazione playlist** ci sono il suo interruttore e i
dati di accesso. **Importazione playlist** (attiva di default) è indipendente dall’interruttore dell’importazione
della cronologia; i profili per bambini non la vedono mai.

Deezer, Plex e i file di esportazione non richiedono configurazione (i link Deezer devono essere di playlist
pubbliche). Accedere con Spotify, Tidal o Google richiede un’app tua presso quel servizio. Imposta prima l’**URL
pubblico** del server (**Generale**): è la base degli indirizzi di reindirizzamento qui sotto. Se manca, si usa
l’indirizzo con cui il browser ha raggiunto il server. Gli accessi vanno avviati e completati nello stesso browser,
a quell’indirizzo.

### Spotify {#playlist-import-spotify}

Da febbraio 2026 un’app Spotify in Development Mode deve appartenere a un account **Spotify Premium** e ammette
**al massimo 5 utenti**.

1. Apri **developer.spotify.com/dashboard** con l’account Premium e crea un’app. Scegli **Web API**.
2. Aggiungi esattamente l’URI di reindirizzamento `<il tuo URL pubblico>/api/v1/playlist-import/callback/spotify`.
   Spotify richiede https (tranne per gli indirizzi loopback).
3. In **User Management**, aggiungi l’e-mail dell’account Spotify di ciascuna persona.
4. Copia il **Client ID** in {{product}}. Il segreto è facoltativo: l’accesso usa PKCE.

Si possono importare solo playlist proprie o in collaborazione, più i brani che ti piacciono. Per le altre si
possono copiare i brani in una playlist propria, oppure esportarla con TuneMyMusic o Exportify e caricare il file.

### Tidal {#playlist-import-tidal}

1. Crea un’app su **developer.tidal.com**.
2. Aggiungi l’URI di reindirizzamento `<il tuo URL pubblico>/api/v1/playlist-import/callback/tidal` e gli scope
   `playlists.read collection.read`.
3. Copia il **client id** e il **client secret** in {{product}}.

### Google: YouTube e YouTube Music {#playlist-import-google}

1. Nella **console di Google Cloud**, crea un nuovo progetto.
2. Abilita **YouTube Data API v3**.
3. Configura la **schermata del consenso OAuth** come *Esterno*, in *Test*, e aggiungi l’account Google di ciascuna
   persona come **utente di test** (fino a 100).
4. In **Credenziali**, crea un **ID client OAuth** di tipo **TV e dispositivi con input limitato** e copia il
   **client id** e il **client secret** in {{product}}.
5. Facoltativo: crea una **chiave API** (Credenziali → Chiave API), limitala a YouTube Data API v3 e incollala
   anch’essa. Serve come alternativa per leggere i link YouTube pubblici e cerca i video dei file di Google Takeout
   degli utenti 50 alla volta: senza di essa si cercano al massimo 2.500 video per playlist, uno alla volta (circa 10
   minuti).

Le persone accedono inserendo un codice su google.com/device.

### Privacy {#playlist-import-privacy}

I token di accesso restano nella memoria del server durante l’importazione (al massimo 30 minuti) e non vengono mai
salvati. I segreti inseriti qui sono memorizzati sul server e non vengono più mostrati.
