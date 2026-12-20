---
title: Utenti, permessi, inviti e profili
summary: Aggiungi utenti, invita persone con un link, imposta cosa può fare ogni account e gestisci i profili e i profili Bambini.
section: admin
audience: admin
keywords: utenti, aggiungi utente, invito, invitare, link di invito, permessi, accesso alle librerie, limite di classificazione, tag bloccati, tag consentiti, orari di visione, controllo parentale, parental control, bambini, kids, profili, stream, transcodifica, solo casa, download, tv in diretta, live tv, dvr, gestore richieste, disattivare, reimposta due fattori, 2fa, sso, oidc
related: profiles, admin-requests, admin-setup
order: 3
---

## Aggiungere persone {#adding-people}

- **Aggiungi utente** (**Amministrazione → Utenti**): crea tu stesso un account e comunica la password alla persona.
- **Inviti** (**Amministrazione → Inviti → Nuovo invito**): crea un link che la persona apre per creare il proprio account. Scegli cosa **I nuovi utenti ricevono**, per quanto tempo funziona il link (**Scade dopo**: 1, 7, 30 o 90 giorni, oppure mai) e gli **Utilizzi massimi**. Poi premi **Copia link** e invialo.
- **Single sign-on (SSO)**: **Amministrazione → Impostazioni del server → SSO** permette alle persone di accedere con il tuo provider OpenID Connect (Authentik, Authelia, Keycloak…).

## Permessi {#permissions}

Apri un utente in **Amministrazione → Utenti** per impostare:

| Impostazione | Effetto |
|---|---|
| **Amministratore** | Accesso completo a impostazioni del server, utenti e branding. |
| **Accesso alle librerie** | Quali librerie vede l'utente. |
| **Classificazione massima dei contenuti** | I titoli con una classificazione superiore vengono nascosti. **Nascondi i titoli senza classificazione** nasconde i titoli privi di classificazione. |
| **TV in diretta**, **Registrazione DVR**, **Download** | Attiva o disattiva ciascuna funzionalità. |
| **Consenti la transcodifica** | Se disattivato, è consentita solo la riproduzione diretta. |
| **Consenti lo streaming fuori dalla rete di casa** | Se disattivato, l'account funziona solo a casa. |
| **Stream simultanei massimi** | Vuoto per nessun limite. Condiviso da tutti i profili dell'account. |
| **Permessi richieste** e quota | Per tipo (film, serie, 4K, musica, libri): *No*, *Richiedi* o *Auto* (approvazione automatica). |
| **Gestisci richieste** | Approva e rifiuta le richieste di tutti senza essere amministratore. |
| **Disattivato** | Blocca l'accesso e revoca i permessi. |

Seleziona più utenti per usare **Modifica in blocco** e usa **Permessi predefiniti** per i nuovi account. Il menu **Altro** contiene **Reimposta due fattori** per chi ha perso la propria app di autenticazione.

## Controllo parentale {#parental-controls}

Oltre al limite di classificazione, il **Controllo parentale** di un utente (aprilo in **Amministrazione → Utenti**; ogni profilo ha il suo, impostato dall'amministratore o dal titolare dell'account in **Impostazioni → Profili**) comprende:

- **Tag bloccati**: i titoli con uno qualsiasi di questi tag vengono nascosti ovunque (navigazione, ricerca, Home, la loro pagina) e non si riproducono mai. I tag di una serie o di un album valgono per le sue stagioni, i suoi episodi e i suoi brani.
- **Tag consentiti**: appena ne aggiungi uno, l'utente vede solo i titoli con almeno uno di questi tag (o la cui serie o album ne ha uno). Raccolte e playlist restano, mostrando solo ciò che è consentito.
- **Orari di visione**: i giorni e gli orari in cui può iniziare la riproduzione, secondo l'ora del server. Fuori da ogni fascia oraria l'utente può comunque accedere e sfogliare, ma tutto ciò che prova a riprodurre viene rifiutato con *La visione non è consentita in questo orario*, e uno stream già in corso si ferma entro un minuto dalla fine della fascia. Senza fasce orarie, a qualsiasi ora. Una fascia che supera la mezzanotte sono due fasce (ad esempio dalle 18:00 alle 24:00, poi dalle 00:00 alle 01:00 del giorno dopo).

I tag sono i generi mostrati sui titoli (Horror, Animazione, Famiglia…), senza distinzione tra maiuscole e minuscole. I tag bloccati prevalgono su quelli consentiti. Gli amministratori non hanno mai questi limiti.

## Profili {#profiles}

I titolari degli account aggiungono i profili da soli (**Impostazioni → Profili**). In **Amministrazione → Utenti**, i profili sono mostrati sotto il loro titolare. **Impostazioni del profilo** imposta:

- **Profili per account** (predefinito 6) e se i profili sono consentiti;
- **Limite di classificazione predefinito per i profili Bambini** se i nuovi profili Bambini nascondono i titoli senza classificazione e se **saltano la musica esplicita** (attivo di default: i brani segnati come espliciti sono nascosti e non vengono mai riprodotti; ogni profilo ha il proprio interruttore **Salta la musica esplicita**);
- **I profili Bambini possono guardare la TV in diretta** (i canali non hanno classificazioni per età, quindi è disattivato per impostazione predefinita).

Un profilo non ottiene mai più del suo titolare: vince il limite di classificazione più restrittivo, l'accesso alle librerie è un sottoinsieme di quello del titolare, e i tag bloccati, i tag consentiti e gli orari di visione del titolare valgono per il profilo oltre ai suoi.

## Profili senza password {#passwordless-profiles}

**Amministrazione → Impostazioni del server → Generale → Consenti profili senza password** permette di aprire dal selettore dei profili gli account non amministratori senza password, eventualmente con un PIN. Gli amministratori hanno sempre bisogno di una password.
