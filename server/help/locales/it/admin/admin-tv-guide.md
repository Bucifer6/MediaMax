---
title: Fonti della guida TV e abbinamento dei canali
summary: Aggiungi fonti per la guida (EPG) e abbina loro i tuoi canali.
section: admin
audience: admin
keywords: guida tv, tv guide, epg, guida programmi, xmltv, schedules direct, guida hdhomerun, iptv-org, epg.pw, abbinamento, abbinamento canali, channel matching, spostamento orario, time shift, fuso orario, guida mancante, suggerimenti
related: admin-live-tv, live-tv-problems, live-tv
order: 9
---

**Amministrazione → Guida TV** ha due schede: **Fonti della guida** e **Abbinamento della guida**.

## Fonti della guida {#guide-sources}

| Tipo | Note |
|---|---|
| **URL XMLTV** o **file** | Qualsiasi guida XMLTV (gzip e xz vengono riconosciuti). I file richiedono un percorso assoluto sul server. |
| **Guida gratuita della community** | Guide gratuite di iptv-org ed epg.pw per paese. Gestite da volontari, quindi la disponibilità varia. |
| **Schedules Direct** | Palinsesti accurati per USA/Canada e altro (circa 35 $ all'anno). Aggiungi le lineup per paese e codice postale. |
| **HDHomeRun** | La guida di SiliconDust per il tuo sintonizzatore, gratuita per chi lo possiede. |
| **Guida del provider** | La guida del tuo provider IPTV, oppure quella di un ricevitore TVHeadend o Enigma2. Creata automaticamente. |

Ogni canale prende i programmi dalla guida con la priorità più alta che ha dati per quel canale; le guide più in basso colmano le lacune. Una guida può valere per tutte le sorgenti live o solo per alcune. Una guida che non si riesce a scaricare mantiene i dati precedenti, quindi la guida non resta mai vuota; l'errore compare sulla sua scheda.

## Abbinamento della guida {#guide-matching}

L'abbinamento viene eseguito dopo ogni aggiornamento della guida. Gli abbinamenti con un'affidabilità dell'80 % o più vengono applicati automaticamente; quelli tra il 50 % e l'80 % restano in attesa come suggerimenti.

- Filtra per **non abbinati**, **bassa affidabilità** o **guida mancante**.
- **Accetta tutti i suggerimenti** quando ti sembrano corretti.
- Apri un canale per cercare nell'elenco dei canali di ogni guida, vedere in anteprima il programma attuale e il successivo, impostare uno **spostamento orario** (± ore), segnare **Nessuna guida** o tornare all'abbinamento automatico.

Le scelte manuali vengono mantenute dopo gli aggiornamenti.

## Gli orari sono sbagliati {#times-are-wrong}

- Un'intera guida è sfasata di qualche ora: imposta un fuso orario personalizzato sulla guida (per esempio `Europe/London`).
- Un solo canale è sfasato (per esempio un canale "+1"): imposta uno spostamento orario per quel canale nell'editor di abbinamento.
