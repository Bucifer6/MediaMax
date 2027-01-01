---
title: Buffering and slow streams
summary: What to try when videos stop to load, start slowly or look blurry.
section: troubleshooting
audience: everyone
keywords: buffering, loading, spinning, slow, stutter, stops, pauses, lag, blurry, low quality, wifi, bandwidth, playback error, smaller picture, lower resolution, slow server
related: streaming-quality, why-transcoding, remote-connection
order: 2
---

## Quick fixes

1. **Use Auto quality.** In the player's quality menu choose **Auto**, or set it as your default in **Settings → Playback → Streaming quality**. *Original* sends the full file even on a slow connection.
2. **Check your connection.** Wi-Fi far from the router is the most common cause. Try a cable, move closer, or test on another device.
3. **Pause for a moment.** Letting a few seconds load can get you past a busy patch.
4. **Pick a lower quality** for this video, for example *720p · 4 Mbps*.

## Find the cause with Stats for nerds

Press <kbd>I</kbd> in the player:

| Line | What to look at |
|---|---|
| **Network** | Your measured connection speed. |
| **Bitrate** | What the video needs. If it's higher than *Network*, it will buffer. |
| **Buffer** | Seconds loaded ahead. Near 0 means it's about to stop. |
| **Dropped frames** | A high percentage means your device, not the network, can't keep up. Try a lower quality or another app or browser. |
| **Playback** / **Why** | A transcode can buffer when the server is busy. See [Why is it transcoding?](help:why-transcoding). |

## It only happens away from home

The server's upload speed limits everyone watching from outside. Choose a lower quality, or ask your admin about a remote bitrate limit that suits the connection.

## It happens to everyone

If several people see buffering at once, the server may be overloaded by transcodes. Tell your admin; they can check **Admin → Overview** for active sessions.

When the computer that converts a film drops out, some films stop once for a moment and start again at the same place.

## When the server can't keep up: a faster setting {#faster-setting}

When the server can't convert a film as fast as it plays, it does something about that by itself:

1. **Other films make room.** Films that are converted well ahead of their viewers rest for a moment, so that the server has more time for the one that is starting or about to stop. They go on playing from what is ready, and they rest for at most 20 seconds a minute for each viewer who needs that time.
2. **A faster setting.** If the processor does the converting, the film goes on with a faster setting. The picture stays almost the same. When a film can't change its setting while it plays, the next one like it begins with the faster one.
3. **Another computer.** When [other computers](help:admin-transcoding#other-computers) help your server, a film that is still too slow goes on at one that converts it faster, or comes back to the server from one that is too slow. Films that can't change computers without a stop stay where they are. Another Windows PC at home can do that: see [Let other computers help](help:admin-other-computers).
4. **A smaller picture**, but only when nothing else helps: see [A smaller picture](help:buffering#smaller-picture).

Admins: with a faster setting, **Admin → Overview** shows *"Faster setting used: this server could not keep up"* on the film. You don't have to do anything, but [hardware transcoding](help:admin-transcoding) takes this work off the processor.

## A smaller picture {#smaller-picture}

When all that isn't enough, the server makes the picture smaller: 720p instead of 1080p, for example, then 480p if it has to, but never below 360p.

- **In Chrome, Edge and similar browsers**, with *Original* or a quality you picked yourself, this can happen in the middle of a film. The picture then stays smaller for the rest of the film.
- **In other browsers, in any browser on an iPhone or iPad, on TVs and in the phone and TV apps**, a film keeps its size, and the next one like it starts smaller.
- **With Auto** the player picks the size itself, wherever you watch. In a browser, and in the TV apps for Samsung, LG and Hisense, it waits for a moment when a faster setting is on its way. If nothing makes the server faster, it goes down one size and says *"Lowered quality to 720p because the server converts too slowly"*. It goes back up once the server has shown that it has plenty to spare, which takes a few minutes. The phone apps and the other TV apps can't tell a slow server from a slow connection, so there the size can change sooner. The next film like it usually starts with what the server can manage, whichever app you use.

Films like it then start at a size that the server can manage, and **Why** in Stats for nerds says so: *"Starting at 720p: this server could not keep up at 1080p"*. You see that in a browser and in the TV apps for Samsung, LG and Hisense; the other apps don't show it. When a film shows that the server has plenty to spare, the ones after it start larger again.

Films from an IPTV provider are an exception: when one is slow, the picture stays as it is, in that film and in the next ones. It may be the provider that is slow, and then a smaller picture wouldn't help.

Admins: this is what the notes on **Admin → Overview** mean. The *Starting at* line is only in the web app's Overview, not in the phone app's.

| Note | What it means |
|---|---|
| *"Faster setting used: Garage PC could not keep up"* | The computer in the note was too slow for this film with the usual setting. The film goes on with a faster one, even if it is converted somewhere else by now. The picture stays almost the same. |
| *"Picture lowered to 720p: this server could not convert 1080p as fast as it plays"* | The film goes on with a smaller picture. |
| *"Picture lowered to 720p: Garage PC could not convert 1080p as fast as it plays"* | The computer that converts this film was too slow, and no other one would do better. The film goes on there with a smaller picture. |
| *"Starting at 720p: this server could not keep up at 1080p"* | An earlier film was too much for the server at 1080p, so this one began smaller. |
| *"Starting at 720p: Garage PC could not keep up at 1080p"* | An earlier film was too much for that computer at 1080p, so this one began smaller there. |
| *"Reading the file is slower than playback: check the disk or network share"* | The film's file comes in too slowly. A smaller picture wouldn't help, so the size stays. Check the disk, network share or cloud drive that it is on. |
| *"4K HDR is too much for this server's processor: turn on hardware conversion"* | The processor is too slow for this film, and there is nothing left that the server could change. It takes a GPU, in this server or in another computer that helps. |
| *"Moved from Garage PC: it was too slow for this film"* | Another computer converted this film, but it or its connection was too slow. The film goes on where it is converted faster. |
| *"Moved from this server: it was too slow for this film"* | This server was too slow for the film, which goes on at another computer that converts it faster. |
| *"Moved from Garage PC: it takes no films just now"* | The computer that converted this film takes none at the moment, for example because it is paused. The film goes on at another computer or on this server. |

What helps:

- [Hardware transcoding](help:admin-transcoding): a GPU converts much faster than the processor.
- Fewer conversions at the same time.
- A 1080p copy beside a 4K film: many devices can play it as it is, and then nothing has to be converted (see [Another copy of the title](help:why-transcoding#another-copy)).

## A moment's wait after a skip {#after-a-skip}

When the server converts the video, what it has already converted stays ready while you watch. Skipping back usually plays right away, and so does a skip of up to about 3 minutes ahead. Further ahead, the server has to start at the new place: that takes about 2 seconds or more, longer when it is converting for other people too.

## "The segment disk is full" {#segment-disk-full}

Admins: **Admin → Overview** shows this on a film when the disk for converted video has no room left. The film keeps what is already converted, stops to load, and carries on by itself as soon as there is room. If that takes too long, the player may show an error: play the film again.

- The disk is the one with the transcode folder: `/transcode` in Docker, `transcodes` in the data folder elsewhere, or the folder set with `VIBE_TRANSCODE_DIR`.
- In Docker that folder is often a small disk in memory. Give it more room with `size=` under `tmpfs` in `docker-compose.yml`, or put it on a real disk.
- A converted film needs room until it is closed, for the part already watched too: about 4 GB for an hour at 8 Mbps. Close films that nobody is watching, or pick a lower quality.

## "Playback error"

Choose **Try lower quality** in the error message, which asks the server to convert the video. If it keeps failing, tell your admin about the title (see [Telling your admin about a problem](help:problem-with-a-title)).
