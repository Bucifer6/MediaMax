---
title: Streaming adattivo e limiti di banda
summary: Livelli di qualità per le transcodifiche, limite di bitrate remoto e limiti di stream per utente.
section: admin
audience: admin
keywords: streaming adattivo, adaptive streaming, abr, rendition, livelli di qualità, limite bitrate, bitrate, remoto, upload, banda, larghezza di banda, stream, limite, segmento
related: streaming-quality, admin-transcoding, buffering
order: 7
---

Le impostazioni si trovano in **Amministrazione → Impostazioni del server → Transcodifica → Streaming adattivo**.

| Impostazione | Cosa fa |
|---|---|
| **Offri livelli di qualità (rendition) per le transcodifiche** | I player impostati su *Auto* ricevono una scala 1080p / 720p / 480p / 360p (mai sopra l'originale) e cambiano livello in base alla connessione. Viene codificato solo il livello che si sta guardando. Attiva per impostazione predefinita. |
| **Limite di bitrate remoto (kbps)** | Limita la qualità per chi guarda da fuori dalla tua rete, per esempio per proteggere la tua velocità di upload. Se vuoto, non c'è alcun limite. Chi guarda in locale non viene mai limitato, a meno che la sua stessa misurazione non indichi una connessione più lenta. |
| **Interrompi i livelli di qualità inattivi dopo (s)** | Per quanto tempo un livello che nessuno guarda continua a essere codificato (predefinito 20 s). |

## Scegliere un limite remoto {#choosing-a-remote-limit}

La tua velocità di upload è condivisa da tutti quelli che guardano da fuori. Dividila per il numero di persone che prevedi guardino contemporaneamente e lascia un po' di margine. Per esempio, con 40 Mbps di upload e 3 spettatori remoti, un limite di circa 10000 kbps ciascuno è sicuro.

## Limiti per utente {#per-user-limits}

In **Amministrazione → Utenti**, **Stream simultanei massimi** limita quanti stream un account (con tutti i suoi profili) può avviare contemporaneamente. Disattivando **Consenti la transcodifica** si forza la riproduzione diretta per quell'utente: non usa la CPU del server, ma non funziona sui dispositivi che non riescono a riprodurre il file.

## Altre regolazioni {#other-knobs}

- **Bitrate predefinito (kbps)**: la qualità usata quando un player non indica cosa vuole.
- **Durata segmento HLS (s)**: segmenti più corti avviano e cambiano livello più rapidamente; quelli più lunghi gestiscono meglio una latenza elevata. Il valore predefinito (4 s) va bene per la maggior parte delle configurazioni.

Cosa vedono gli utenti è spiegato in [Qualità dello streaming, Auto e consumo di dati](help:streaming-quality).
