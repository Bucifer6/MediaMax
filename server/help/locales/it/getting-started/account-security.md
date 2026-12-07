---
title: Il tuo account, la password e l'accesso in due passaggi
summary: Cambia la password, attiva l'accesso in due passaggi e disconnetti i dispositivi che non usi più.
section: getting-started
audience: everyone
keywords: password, 2fa, autenticazione a due fattori, two-factor, verifica in due passaggi, totp, authenticator, app di autenticazione, codici di recupero, sicurezza, dispositivi, esci, disconnetti, chiave api, api key, subsonic
related: profiles, login-problems, apps-and-devices
order: 4
---

Tutto questo si trova in **Impostazioni**. Le sessioni dei profili non hanno queste opzioni: passa prima al profilo del titolare dell'account.

## Cambiare la password {#changing-your-password}

Apri **Impostazioni → Sicurezza**, inserisci la password attuale e quella nuova due volte, poi scegli **Cambia password**. Gli altri dispositivi restano connessi; disconnettili in **Impostazioni → Dispositivi** se pensi che qualcun altro conosca la vecchia password.

## Accesso in due passaggi {#two-factor-sign-in}

L'accesso in due passaggi chiede, oltre alla password, un codice di 6 cifre da un'app di autenticazione (come Google Authenticator, Microsoft Authenticator, 1Password o Aegis).

1. Vai in **Impostazioni → Sicurezza → Autenticazione a due fattori** e attivala.
2. Scansiona il codice QR con l'app di autenticazione e digita il codice che mostra.
3. **Salva i codici di recupero** in un posto sicuro. Ognuno funziona una sola volta, se perdi il telefono.

Quando accedi ti verrà chiesto il codice. Se l'orologio del telefono è sbagliato, i codici vengono rifiutati: imposta l'ora automatica. Se perdi sia il telefono sia i codici di recupero, chiedi all'amministratore del server di reimpostare l'accesso in due passaggi per il tuo account.

## Dispositivi connessi {#signed-in-devices}

**Impostazioni → Dispositivi** elenca ogni browser e app connessi al tuo account, con la data dell'ultimo utilizzo. Scegli un dispositivo per disconnetterlo; dovrà accedere di nuovo.

## App musicali e chiavi API {#music-apps-and-api-keys}

**Impostazioni → Sicurezza** contiene anche le **Chiavi API** (per strumenti e script) e i dati per le app musicali Subsonic come Symfonium o Feishin. Con l'accesso in due passaggi attivo, accedi alle app musicali con una chiave API invece che con la password.

## Troppe password sbagliate {#too-many-wrong-passwords}

Dopo 5 password sbagliate di fila l'account viene bloccato per 15 minuti, da qualunque dispositivo provengano i tentativi. Vedi [Non riesco ad accedere o sono bloccato](help:login-problems).

## Eliminare il tuo account {#deleting-your-account}

**Impostazioni → Sicurezza → Elimina il mio account** (nelle app per telefono e tablet: **Impostazioni → Sicurezza dell’account**) elimina il tuo account da questo server, con profili, cronologia, liste, playlist, valutazioni e impostazioni. Inserisci la password per confermare; se accedi con il single sign-on, scrivi il tuo nome utente. L’operazione non si può annullare.

L’unico amministratore non può eliminare il proprio account: prima rendi amministratore qualcun altro. I profili li elimina l’account a cui appartengono, in **Impostazioni → Profili**. Gli amministratori possono eliminare qualsiasi account in **Amministrazione → Utenti**.
