---
title: What's new in {{product}} {{version}}
version: 0.9.0
---

**Picture**

- **HDR looks right everywhere**: seek-bar previews and episode thumbnails of HDR films now have their real colours instead of a grey, washed-out look.
- **Choose how HDR is turned into SDR**: eleven tone-mapping curves (BT.2390, BT.2446 Method A, Spline, SMPTE ST 2094, Hable, Reinhard, Möbius and more), with a different one per HDR format if you like.

**Subtitles**

- **Subtitles burned in on the GPU**: when a device can't show a subtitle track itself, Intel, AMD and NVIDIA graphics now draw it into the picture without the video leaving the GPU, so 4K films play smoothly. Blu-ray subtitles also fill a 4K picture properly now.
- **Bitmap subtitles become text**: Blu-ray, DVD and DVB subtitle tracks can be converted to text, so devices that can't draw them get clean text instead of burned-in pictures (needs Tesseract on the server).
- **Swear-word filter and word replacements** for subtitles, per profile, on by default for Kids profiles (**Settings → Subtitles**).

**For admins**

- **Several GPUs**: **Advanced** transcoding mode lists GPUs in the order to use them, each with its own limit, encoder settings and conditions (HDR only, some codecs, users or libraries…), with load balancing and fallbacks when one fails. The same GPU can be listed twice with different settings.
- **Other computers' GPUs**: pair a Windows, Linux or Mac computer as a **remote worker** and its GPU transcodes for this server. It reads films from the server, so no shared folders are needed, and if it goes away mid-film the stream carries on.
- **Detect transcoding hardware** is now a scheduled task that tests again by itself when GPUs or drivers change, and it also tests subtitle burn-in on the GPU.
- The dashboard shows which GPU runs each transcode, the tone-mapping curve, and where subtitles are burned in.

**Since 0.9.0**

- Remote workers only run the commands a transcode needs: their command check was tightened twice (update the workers too, not just the server), and libplacebo tone-mapping now works on them.
- A worker that reconnects after a network blip no longer leaves its films stuck; they carry on on the next entry.
- With several GPUs, a fallback from one entry to another keeps playing on every device (HEVC is never sent in a format the player can't read), and HEVC on a remote worker's GPU is offered to devices that can play it.
- The swear-word filter no longer hides ordinary words ("curve", Romanian "arse").
- IPTV (Xtream) films in MKV or TS play with their picture and full length: they are checked once on first play instead of being taken for audio.
- Subtitle files in older encodings (Windows-1252, ISO-8859) keep their accented lines.
- The swear-word filter and word replacements also apply on Cast and in the app's Vibe player.
- A paused film no longer keeps the server encoding to the end; switching quality starts where you are; a stopped stream answers at once instead of after 45 seconds.
- Pairing a remote worker from the server's own computer shows its network address, not "localhost"; Copy works on plain-http pages.
- Release notes moved here from the pop-up that appeared after an update.
- Years read "2026" everywhere, not "2,026".

See [Hardware transcoding and Detect hardware](help:admin-transcoding) for the details.
