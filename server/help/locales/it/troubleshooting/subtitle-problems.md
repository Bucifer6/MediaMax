---
title: Sottotitoli mancanti o fuori sincrono
summary: Cosa fare quando i sottotitoli non compaiono, sono in anticipo o in ritardo, hanno un aspetto sbagliato o ci mettono molto ad apparire.
section: troubleshooting
audience: everyone
keywords: sottotitoli, subtitles, mancanti, non compaiono, non si vedono, fuori sincrono, out of sync, in anticipo, in ritardo, ritardo, delay, lingua sbagliata, caratteri strani, illeggibili, troppo piccoli, impressi, burn-in, lenti, opensubtitles
related: subtitles, no-sound, why-transcoding
order: 4
---

## I sottotitoli non compaiono {#subtitles-don-t-appear}

1. Controlla che ne sia selezionato uno nel menu **Sottotitoli** del player (oppure premi <kbd>C</kbd>).
2. Se il menu è vuoto, il file non ne contiene. Prova **Cerca online…** nel menu dei sottotitoli, se il tuo server lo offre.
3. *Solo forzati* mostra solo cartelli e battute in lingua straniera. Scegli una traccia completa, oppure modifica **Impostazioni → Riproduzione → Sottotitoli**.
4. File lunghi: i sottotitoli compaiono appena è stata letta la prima parte e si completano mentre guardi. Aspetta qualche secondo.

## Sono in anticipo o in ritardo {#they-re-early-or-late}

Usa **Sincronia e ritardo** nel menu dei sottotitoli, oppure premi <kbd>G</kbd> (prima) e <kbd>H</kbd> (dopo) a passi di 0,1 secondi. Se con il tempo si sfasano sempre di più, il file dei sottotitoli è stato creato per un'altra versione del video (per esempio con un frame rate o un montaggio diversi); prova un'altra traccia o scaricane una corrispondente.

## Hanno un aspetto sbagliato {#they-look-wrong}

- **Troppo piccoli, difficili da leggere**: modifica **Dimensione**, **Sfondo** e **Bordo del testo** in **Impostazioni → Riproduzione → Sottotitoli**.
- **Nascosti dietro le scritte nell'immagine**: imposta **Posizione** su *Rialzato* oppure aumenta **Distanza dal basso**.
- **Stili elaborati mancanti o eccessivi**: imposta **Stili ASS/SSA** su *Auto* per l'aspetto originale del file, oppure su *Il mio stile* per un testo semplice.
- **Caratteri strani**: il file dei sottotitoli usa una codifica del testo insolita. Segnalalo all'amministratore.

## Scegliere i sottotitoli fa ripartire o ricaricare il video {#picking-subtitles-makes-the-video-restart-or-reload}

I sottotitoli dei DVD e alcuni sottotitoli delle trasmissioni sono immagini che il player non sa disegnare, quindi è il server a disegnarle nel video. Serve una conversione, che fa ripartire lo stream e usa più risorse del server. Scegli una traccia di testo, se c'è: una traccia contrassegnata *(OCR)* è una copia in testo delle immagini. Gli amministratori possono crearne una con [Sottotitoli da immagini (OCR)](help:admin-subtitles).

## Le parolacce appaiono come f*** o **** {#swear-words-show-as-f-or}

**Nascondi parolacce** è attivo (lo è per impostazione predefinita nei profili per bambini). Disattivalo in **Impostazioni → Riproduzione → Sottotitoli → Regolazione fine**.
