---
title: "Sottotitoli: scelta, stile e sincronizzazione"
summary: Attiva i sottotitoli, scegli una lingua, cambia il loro aspetto, correggi la sincronizzazione e cerca quelli mancanti.
section: watching
audience: everyone
keywords: sottotitoli, subtitles, didascalie, captions, cc, lingua, forzati, forced, srt, ass, pgs, stile, dimensione, colore, sfondo, carattere, font, sincronia, sincronizzazione, ritardo, delay, opensubtitles, parolacce, volgarità, censura, sostituzione parole, bambini, ocr
related: subtitle-problems, audio, playing-videos
order: 3
---

## Attivare i sottotitoli {#turning-subtitles-on}

Nel player, apri il menu **Sottotitoli** e scegli una traccia, oppure premi <kbd>C</kbd> per scorrerle una alla volta. Sul telecomando della TV il tasto **Rosso** fa la stessa cosa.

Per sceglierli automaticamente ogni volta, imposta **Impostazioni → Riproduzione**:

- **Lingua sottotitoli preferita**.
- **Sottotitoli**:
  - *Smart* (predefinito): i sottotitoli nella tua lingua preferita si attivano per ogni film ed episodio. Se un titolo non ne ha in quella lingua, viene usata la tua seconda lingua dei sottotitoli, poi l'inglese. Se la tua lingua sottotitoli preferita è *Nessuno*, i sottotitoli in inglese si attivano solo quando l'audio non è in inglese; altrimenti vengono mostrati solo i sottotitoli forzati (cartelli o dialoghi in lingua straniera).
  - *Predefinito*: quelli che il file indica come sottotitoli predefiniti o forzati.
  - *Sempre*: sottotitoli nella tua lingua ogni volta.
  - *Solo forzati*: solo le righe pensate per tutti, come cartelli o dialoghi in lingua straniera.
  - *Nessuno*: nessun sottotitolo, a meno che non li attivi tu.

## Cambiare il loro aspetto {#changing-how-they-look}

**Impostazioni → Riproduzione → Sottotitoli** mostra un'anteprima dal vivo. Puoi modificare:

- **Dimensione**, **Colore**, **Sfondo** (nessuno, ombra esterna, riquadro semitrasparente o pieno) e **Carattere**.
- **Bordo del testo**: contorno, ombra esterna o nessuno.
- **Posizione** e **Distanza dal basso**, per spostarli sopra il testo impresso nell'immagine.
- **Stili ASS/SSA**: *Auto* mantiene gli stili elaborati del file (karaoke, cartelli, colori) dove il tuo dispositivo è in grado di disegnarli; *Il mio stile* mostra testo semplice nel tuo stile.

Le stesse opzioni si trovano nel player in **Sottotitoli → Stile sottotitoli…**.

## Nascondere le parolacce {#hiding-swear-words}

In **Regolazione fine** in **Impostazioni → Riproduzione → Sottotitoli** (e in **Impostazioni → Riproduzione** dell'app), attiva **Nascondi
parolacce**. Il linguaggio volgare nei sottotitoli in inglese e rumeno viene mascherato come `f***`, oppure come `****` se scegli
*Solo asterischi*. Vengono mascherate solo le parole intere, quindi le parole che ne contengono semplicemente una (come *Scunthorpe* o *class*) restano
intatte. Nei profili Bambini è attivo fin dall'inizio.

**Sostituzioni di parole** sostituisce qualsiasi parola o frase con un'altra, per esempio *damn* → *darn*. Corrispondono a parole intere in qualsiasi
combinazione di maiuscole e minuscole e si applicano in ogni player, prima che le parolacce vengano mascherate.

Entrambe funzionano sui sottotitoli di testo. I sottotitoli che sono immagini (Blu-ray, DVD) non possono essere modificati; scegli la loro copia di testo
(contrassegnata con *OCR*) se il tuo server ne ha creata una.

## Quando i sottotitoli sono in anticipo o in ritardo {#when-subtitles-are-early-or-late}

Apri **Sottotitoli → Sincronia e ritardo** nel player, oppure premi <kbd>G</kbd> (prima) e <kbd>H</kbd> (dopo) a passi di 0,1 secondi. La modifica si applica a questo video.

## Trovare i sottotitoli mancanti {#finding-missing-subtitles}

Se sul tuo server è configurato OpenSubtitles, **Sottotitoli → Cerca online…** nel player trova e scarica i sottotitoli nella tua lingua.

## Sottotitoli in formato immagine {#picture-based-subtitles}

I sottotitoli Blu-ray (PGS) vengono disegnati dal player web. I sottotitoli DVD e alcuni sottotitoli delle trasmissioni (e quelli Blu-ray nelle app) devono essere disegnati nell'immagine dal server ("sovraimpressi"), il che richiede una conversione e può impiegare qualche istante per partire.

Il tuo server potrebbe averli convertiti in testo con l'OCR: queste tracce sono elencate, per esempio, come **English (OCR)** e
funzionano come qualsiasi sottotitolo di testo, nel tuo stile e senza conversione.

Problemi ancora? Vedi [Sottotitoli mancanti o non sincronizzati](help:subtitle-problems).
