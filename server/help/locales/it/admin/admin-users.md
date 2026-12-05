---
title: Utenti, permessi, inviti e profili
summary: Aggiungi utenti, invita persone con un link, imposta cosa può fare ogni account e gestisci i profili e i profili Bambini.
section: admin
audience: admin
keywords: utenti, aggiungi utente, invito, invitare, link di invito, permessi, accesso alle librerie, limite di classificazione, controllo parentale, parental control, bambini, kids, profili, stream, transcodifica, solo casa, download, tv in diretta, live tv, dvr, gestore richieste, disattivare, reimposta due fattori, 2fa, sso, oidc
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

## Profili {#profiles}

I titolari degli account aggiungono i profili da soli (**Impostazioni → Profili**). In **Amministrazione → Utenti**, i profili sono mostrati sotto il loro titolare. **Impostazioni del profilo** imposta:

- **Profili per account** (predefinito 6) e se i profili sono consentiti;
- **Limite di classificazione predefinito per i profili Bambini** se i nuovi profili Bambini nascondono i titoli senza classificazione e se **saltano la musica esplicita** (attivo di default: i brani segnati come espliciti sono nascosti e non vengono mai riprodotti; ogni profilo ha il proprio interruttore **Salta la musica esplicita**);
- **I profili Bambini possono guardare la TV in diretta** (i canali non hanno classificazioni per età, quindi è disattivato per impostazione predefinita).

Un profilo non ottiene mai più del suo titolare: vince il limite di classificazione più restrittivo e l'accesso alle librerie è un sottoinsieme di quello del titolare.

## Profili senza password {#passwordless-profiles}

**Amministrazione → Impostazioni del server → Generale → Consenti profili senza password** permette di aprire dal selettore dei profili gli account non amministratori senza password, eventualmente con un PIN. Gli amministratori hanno sempre bisogno di una password.
