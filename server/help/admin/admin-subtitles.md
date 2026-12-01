---
title: Subtitles from pictures (OCR)
summary: Turn Blu-ray, DVD and broadcast picture subtitles into text tracks with Tesseract, so phones and TVs show text instead of burning them in.
section: admin
audience: admin
keywords: subtitles, ocr, tesseract, pgs, sup, vobsub, dvd, dvb, bitmap, picture subtitles, burn-in, convert to text, text track, scheduled task
related: admin-transcoding, admin-ai, subtitles, why-transcoding
order: 20
---

Blu-ray (PGS), DVD (VobSub) and DVB broadcast subtitles are **pictures**, not text. The web player draws PGS itself,
but DVD and DVB subtitles, and PGS on the phone and TV apps, have to be drawn into the video by the server
("burned in"), which costs a transcode. {{product}} can read those pictures with the free OCR program **Tesseract**
and save what it reads as a normal text track. Viewers then see it in every player as, for example,
**English (OCR)**: drawn in their own subtitle style, searchable, filterable for swear words, and with no transcode.

## Installing Tesseract

Tesseract is optional and not part of {{product}}. Install it with your package manager, together with the language
data you need:

- Debian / Ubuntu: `apt install tesseract-ocr tesseract-ocr-eng tesseract-ocr-ron`
- macOS: `brew install tesseract tesseract-lang`
- Windows: the installer from the Tesseract project (UB Mannheim builds), with the languages you need ticked.
- Docker: Tesseract isn't in the image; build your own image `FROM` it with `apt-get install tesseract-ocr` added.

{{product}} finds `tesseract` on the PATH. If it is somewhere else, set the `VIBE_TESSERACT` environment variable to
its full path and restart {{product}} (for security, admin pages can't choose a program to run). **Server settings →
Subtitles** shows whether it was found, its version and the installed languages.

Each track is read with the language data for its language (Romanian with `ron`, German with `deu`, …). When that
data isn't installed, the track is read with English and the job says which language data is missing; install it and
convert the track again for better results.

## Converting subtitles

- **One title**: open the title's subtitle search (**Search online…**). Admins see its picture subtitle tracks under
  **Bitmap subtitles**, each with **Convert to text**. Reading starts at once, one track at a time, at low priority,
  and the text track appears when it is done (a film usually takes a few minutes).
- **The whole library**: turn on **Read bitmap subtitles every day** in **Server settings → Subtitles**. The
  **OCR bitmap subtitles** task then queues every picture track without a text copy, newest titles first. It only
  takes languages Tesseract has data for, and with **Languages** set in the same page, only those. It reads media
  files, so disk-friendly mode (Admin → Storage) keeps it to the maintenance window.

The queue, with progress, errors and **Stop**, is at the bottom of **Server settings → Subtitles**. A stopped track
starts again from the beginning on the next run.

## Text instead of burn-in

**Show the text copy instead of burning in** (on by default): a player that can't draw a picture track is offered its
text copy instead, and the picture track is no longer listed for burn-in. Players that draw the pictures themselves
(the web player with PGS) still list both.

## How good is it?

Subtitles are clean, high-contrast pictures, so OCR is usually very accurate. Common slips are fixed automatically
(`|` read for `I` or `l`, stray marks from outlines). Lines shown at the top of the picture (signs, captions) stay at
the top. Italics are not kept. A text copy can be deleted from the subtitle search like a download.
