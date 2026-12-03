---
title: Sottotitoli da immagini (OCR)
summary: Trasforma i sottotitoli a immagini di Blu-ray, DVD e trasmissioni TV in tracce di testo con Tesseract, così telefoni e TV mostrano il testo invece di sovraimprimerli.
section: admin
audience: admin
keywords: sottotitoli, subtitles, ocr, tesseract, pgs, sup, vobsub, dvd, dvb, bitmap, sottotitoli a immagini, sovraimpressione, burn-in, converti in testo, traccia di testo, attività pianificata
related: admin-transcoding, admin-ai, subtitles, why-transcoding
order: 20
---

I sottotitoli Blu-ray (PGS), DVD (VobSub) e delle trasmissioni DVB sono **immagini**, non testo. Il player web disegna
da solo i PGS, ma i sottotitoli DVD e DVB, e i PGS nelle app per telefono e TV, devono essere disegnati nel video dal
server ("sovraimpressi"), il che richiede una transcodifica. {{product}} può leggere quelle immagini con il programma OCR
gratuito **Tesseract** e salvare ciò che legge come una normale traccia di testo. Gli spettatori la vedono poi in ogni
player come, per esempio, **English (OCR)**: disegnata nel loro stile di sottotitoli, ricercabile, filtrabile per le
parolacce e senza transcodifica.

## Installare Tesseract {#installing-tesseract}

Tesseract è facoltativo e non fa parte di {{product}}. Installalo con il tuo gestore di pacchetti, insieme ai dati delle
lingue che ti servono:

- Debian / Ubuntu: `apt install tesseract-ocr tesseract-ocr-eng tesseract-ocr-ron`
- macOS: `brew install tesseract tesseract-lang`
- Windows: il programma di installazione del progetto Tesseract (build di UB Mannheim), con le lingue che ti servono
  selezionate.
- Docker: Tesseract non è nell'immagine; crea una tua immagine `FROM` quella, aggiungendo `apt-get install tesseract-ocr`.

{{product}} trova `tesseract` nel PATH. Se si trova altrove, imposta la variabile d'ambiente `VIBE_TESSERACT` con il suo
percorso completo e riavvia {{product}} (per sicurezza, le pagine di amministrazione non possono scegliere un programma da
eseguire). **Impostazioni del server → Sottotitoli** mostra se è stato trovato, la sua versione e le lingue installate.

Ogni traccia viene letta con i dati della sua lingua (il rumeno con `ron`, il tedesco con `deu`, …). Quando quei dati non
sono installati, la traccia viene letta con l'inglese e il lavoro indica quali dati di lingua mancano; installali e
converti di nuovo la traccia per risultati migliori.

## Convertire i sottotitoli {#converting-subtitles}

- **Un titolo**: apri la ricerca dei sottotitoli del titolo (**Cerca online…**). Gli amministratori vedono le sue tracce
  di sottotitoli a immagini in **Sottotitoli bitmap**, ognuna con **Converti in testo**. La lettura parte subito, una
  traccia alla volta, a bassa priorità, e la traccia di testo compare quando ha finito (un film di solito richiede
  qualche minuto).
- **Tutta la libreria**: attiva **Leggi i sottotitoli bitmap ogni giorno** in **Impostazioni del server → Sottotitoli**.
  L'attività **OCR sottotitoli bitmap** mette poi in coda ogni traccia a immagini senza una copia di testo, a partire dai
  titoli più recenti. Prende solo le lingue per cui Tesseract ha i dati e, se nella stessa pagina sono impostate delle
  **Lingue**, solo quelle. Legge i file multimediali, quindi la modalità di risparmio del disco (Amministrazione →
  Archiviazione) la limita alla finestra di manutenzione.

La coda, con avanzamento, errori e **Interrompi**, si trova in fondo a **Impostazioni del server → Sottotitoli**. Una
traccia interrotta riparte dall'inizio all'esecuzione successiva.

## Testo invece della sovraimpressione {#text-instead-of-burn-in}

**Mostra la copia di testo invece di sovraimprimere** (attivo per impostazione predefinita): a un player che non sa
disegnare una traccia a immagini viene offerta la sua copia di testo, e la traccia a immagini non viene più elencata per
la sovraimpressione. I player che disegnano da soli le immagini (il player web con i PGS) continuano a elencarle
entrambe.

## Quanto funziona bene? {#how-good-is-it}

I sottotitoli sono immagini pulite e ad alto contrasto, quindi l'OCR di solito è molto preciso. Gli errori più comuni
vengono corretti automaticamente (`|` letto al posto di `I` o `l`, segni spuri dai contorni). Le righe mostrate in alto
nell'immagine (cartelli, didascalie) restano in alto. Il corsivo non viene mantenuto. Una copia di testo si può eliminare
dalla ricerca dei sottotitoli come un download.
