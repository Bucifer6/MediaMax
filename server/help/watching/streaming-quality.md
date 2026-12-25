---
title: Streaming quality, Auto and data use
summary: How Auto quality works, how to pick a fixed quality, and how to use less mobile data.
section: watching
audience: everyone
keywords: quality, auto, bitrate, resolution, 4k, 1080p, 720p, data, mobile data, bandwidth, original, direct play, lowered quality
related: buffering, why-transcoding, playing-videos
order: 2
---

## Auto {#auto-the-default}

New accounts start with *Original*. Pick **Auto** in the player's quality menu, or set it as your default in **Settings → Playback → Streaming quality**.

With **Auto**, the player measures your connection when a video starts and keeps measuring while you watch:

- If the original file fits your connection and your device can play it, it plays as it is (**direct play**), in full quality.
- If not, an equal copy of the title that does fit plays instead (see [Another copy of the title](help:why-transcoding#another-copy)). Without one, the server converts the video to a quality that fits.
- When the connection gets worse, quality drops quickly so the video doesn't stop. A message says so, for example *"Lowered quality to 720p due to connection speed"*. When it is the server that is slow, the message says that instead (see [A smaller picture](help:buffering#smaller-picture)).
- When the connection improves, quality goes back up one step at a time, and back to the original file when it fits again.

## Choosing a fixed quality

- **For one video**: open the quality menu in the player and pick a level, such as *Original* or *1080p · 8 Mbps*.
- **As your default**: **Settings → Playback → Streaming quality**.

A fixed choice turns Auto off. *Original* means without converting, even on a slow connection: the best file of the title as it is or, when your device can't play that one, an equal copy. Only when neither works does the server convert the video.

| Quality | Data per hour (about) |
|---|---|
| 4K · 40 Mbps | 18 GB |
| 1080p · 8 Mbps | 3.6 GB |
| 720p · 4 Mbps | 1.8 GB |
| 480p · 1.5 Mbps | 0.7 GB |
| 360p · 720 kbps | 0.3 GB |

## Saving mobile data

Pick **720p · 3 Mbps** or lower as your default on your phone, or download titles on Wi-Fi to watch later (see [Downloads and offline viewing](help:downloads)).

## Why isn't it in full quality?

Your admin may have set a limit for streams outside the home network, or your account may not be allowed to use conversion. Press <kbd>I</kbd> in the player: the *Quality* line shows the current level and the measured bandwidth.

The server can be the reason too. When it couldn't convert a film as fast as it plays, the next ones like it can start with a smaller picture, and the *Why* line says so, for example *"Starting at 720p: this server could not keep up at 1080p"*. With Auto the player picks the size itself. See [A smaller picture](help:buffering#smaller-picture).
