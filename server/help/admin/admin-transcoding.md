---
title: Hardware transcoding and Detect hardware
summary: Use the GPU or other computers to convert video, find the right method with Detect hardware, and tune the transcoding settings.
section: admin
audience: admin
keywords: transcoding, hardware acceleration, other computers, another pc, worker, load balancing, gpu, intel, quick sync, qsv, vaapi, amd, nvidia, nvenc, videotoolbox, raspberry pi, detect hardware, hevc, av1, tone mapping, hdr, concurrent transcodes, preset, docker, /dev/dri
related: admin-other-computers, hwaccel-problems, admin-adaptive-streaming, why-transcoding
order: 6
---

{{product}} converts (transcodes) video only when a device can't play the original. The CPU can do it, but a GPU is much faster and uses far less power.

## Turning it on

1. Give {{product}} access to the GPU (below).
2. Open **Admin → Server settings → Transcoding** and press **Detect hardware**.
3. The server lists the GPUs it can see and runs a 2-second test transcode with every method (H.264, HEVC and AV1 encoding, hardware decoding, 10-bit HEVC decoding and HDR tone-mapping). Each card shows what works, with its speed, or ffmpeg's error.
4. Press **Use this** on the recommended card, then **Save changes**.

Results are kept until a GPU, its driver or ffmpeg changes. {{product}} looks for that at every start and every 6 hours, and tests only what is different (with another ffmpeg: everything). The look every 6 hours is the scheduled task **Detect transcoding hardware** (Admin → Scheduled tasks); press **Run now** there, or **Re-run detection** here, to test everything again at any time.

## Several GPUs: Advanced mode

**Basic** mode uses one hardware method for everything that this server converts, with the CPU as the fallback. Switch **Configuration mode** to **Advanced** to list several entries, in the order to try them. An entry is a GPU with its own settings; the same GPU can be listed more than once with different settings, for example a speed preset for some users or libraries and a quality preset for everything else. In **Detect hardware**, **Add to list** adds a working method as a new entry.

Each new transcode goes to an entry that matches and has room; **Load balancing**, below the table, decides which:

| Per entry | What it does |
|---|---|
| **Max transcodes** | How many may run on the entry at once. Entries on the same GPU also share the GPU's session limit (NVIDIA GeForce: 12 for all cards in the computer together). |
| **Encoder settings** | *Standard*, *Faster*, *Higher quality* or *Low latency* presets for the GPU's encoder. |
| **Decode on the CPU when this GPU can't** | When the GPU can't decode a source (seen in Detect hardware, or a failed start), decode on the CPU and still encode on the GPU. When off, those sources skip the entry. |
| **If it fails to start** | *Try the next entries*, or *Stop* to end the attempts there. |
| **Conditions** | Use the entry only for some output codecs (H.264, HEVC, AV1), for HDR or SDR sources, above or below a source height, with or without burned-in subtitles, or for some users or libraries. |

**Load balancing** decides which entry with room gets a new transcode: *Automatic*, *Fill in list order*, *Least busy first*, or *By share of each limit*. With *Automatic* each film goes to the device that has the most to spare, by what {{product}} knows of every device's speed, its work and the network. Graphics cards come first. Whatever only this server can convert goes by the order of the list then.

**Fall back to the CPU** encodes on the CPU when no entry can take a transcode. With *Automatic*, this server's CPU also takes a film that it does much better than the entries that have room. When it is off, the entries are used anyway, even when they are full or their conditions don't match. But then a new film is refused when only other computers could take it and none of them has room. With *Automatic*, full entries are not used even then, except for what only this server converts: a new film is refused when no entry on this server has room for it and no other computer is fast enough. When none of the entries can be used at all, for example because all of them are on other computers and these are off, this server's CPU takes the film all the same. With *Automatic*, a new film is refused instead when one of these computers is only paused. A film that is already playing is never refused. Either way, a full entry can take one more than its limit for a while: when *Auto* goes back to an earlier quality of a film, often only the entry that made that quality can go on with it, and the film would otherwise stop and load again.

Entries remember the card by its PCI address, so they keep working when render nodes or adapter numbers change (a card added or moved to another slot). The dashboard shows which entry runs each transcode, and the list shows how many are running on each.

## Other computers

Other Windows, Linux or Mac computers can convert films for this server, with or without a graphics card, in Basic mode and in Advanced mode. You find them under **Other computers** on the Transcoding page.

**A Windows PC:** install Vibe Worker there and approve it. [Let other computers help](help:admin-other-computers) shows each step. It then helps *Automatically*, and in Advanced mode its devices come to the end of your list by themselves, graphics cards first.

**Linux, a Mac or Docker:** pair the computer with a command:

1. Under **Add another computer**, open **Linux, Mac or Docker: pair with a command**, type a name, press **Pair** and copy the command it shows (the key is shown only once).
2. On the other computer, install {{product}} and run that command: `vibe worker --server http://your-server:port --key …`. Keep it running, for example as a service.
3. The computer connects and tests its hardware, which takes about a minute.
4. Choose under **Use it** when it is to help. In Advanced mode, also add its devices to your list: they are in the **GPU / method** list of an entry, under the computer's name.

| **Use it** | What it means |
|---|---|
| **Automatically** | The computer gets a film whenever it does that best. |
| **Only when the server is busy** | It gets a film only when nobody else does it comfortably. |
| **Never** | It gets no films, in Advanced mode too, whatever is in the list. |

In Basic mode a computer that was paired with a command gets no films until you choose one of the first two. In Advanced mode those two only differ when **Load balancing** is set to *Automatic*: otherwise your list decides.

- For each computer the page shows what it is doing, about how many films each of its devices manages at a time, and how fast the network to this server is.
- **Pause** gives a computer a rest: it gets no new films until you press **Go on**. Films that can change computers without a stop go on elsewhere if there is room, the others finish there. If {{product}} on that computer is too old for this, update it there.
- **Max concurrent transcodes** counts only what this server converts itself. When the server is at that limit, other computers can still take films.
- The network counts too: a line of 100 Mbit/s carries about three Full HD films at once.
- A computer that drops out three times within an hour gets a film only when nobody else does it comfortably, until it has held for an hour. Where your list decides, it comes after all other entries that have room.

The other computer reads each film from this server and sends the converted one back, so it needs no shared folders or copies of the library. Live TV, remote sources and text subtitles to burn in stay on this server.

When the connection to a computer breaks for a short time, the film goes on from what is ready and that computer carries on when it is back. If it stays away, another computer or this server takes over. Not every film can change computers in the middle, for example many with surround sound or in HEVC: such a film stops once for a moment and starts again at the same place. In a Jellyfin app it may end with an error.

## Burned-in subtitles

When a device can't show a subtitle track by itself, the server draws it into the picture. With VA-API, Quick Sync or NVIDIA, and when **Detect hardware** shows *Subtitle burn-in on the GPU* working, this happens on the GPU and the video never leaves it, which matters for 4K films. Otherwise the subtitles are drawn on the CPU (the GPU still decodes and encodes). If the GPU overlay fails to start, {{product}} switches to the CPU for that stream by itself. The dashboard shows *Subtitles burned in on the GPU* or *on the CPU*.

## Giving the server the GPU

| Setup | What to do |
|---|---|
| **Docker, Intel or AMD** | Add the device `/dev/dri:/dev/dri`. The image already contains the drivers. |
| **Docker, NVIDIA** | Install the NVIDIA Container Toolkit and give the container the GPU (`--gpus all`, capabilities `gpu,video`). `nvidia-smi` must work inside the container. |
| **Linux service** | Add the service user to the `render` and `video` groups and install the VA-API driver. |
| **Windows** | Install the current GPU driver. Nothing else is needed. |
| **Synology** | Map `/dev/dri`. If the test says *permission denied*, run `sudo chmod 666 /dev/dri/renderD128` (DSM resets it at boot; add it as a boot-up task). |
| **Raspberry Pi 4** | `v4l2m2m`, H.264 only, about one 1080p stream. The Pi 5 has no hardware encoder. |

## When the server is too slow {#too-slow}

{{product}} does what it can by itself; there is nothing to switch on. When a film is converted more slowly than it plays, films that are well ahead make room for it. Then it gets a faster setting. If that isn't enough, it goes on at another computer that helps and is faster, or else gets a smaller picture. [Buffering and slow streams](help:buffering#faster-setting) says what viewers notice and what the notes on **Admin → Overview** mean.

- Films begin with your **Encoder preset** (below). When the processor can't keep up, *superfast* takes its place, unless yours is as fast already. With a preset slower than *veryfast*, some films can't change it while they play, often those with surround sound: such a film goes on as it is to its end, and the next one like it begins with *superfast*.
- What a film needed is remembered. Others like it (the same output codec, above 1080p or not, HDR or not, with or without burned-in subtitles) begin with that when at least as many conversions are running, live TV and downloads included. When one of them shows, over at least five minutes of film, that the server has plenty to spare, the next ones get a larger picture or your own preset back. With *Auto* the player often lowers the picture itself first. The server can then need a few minutes of a film to learn from it, and sometimes learns nothing.
- It is forgotten when the server restarts, when you change the transcoding settings, and after a new hardware test. Where {{product}} chooses the computer itself (in Basic mode with other computers, or with *Automatic*), a device that needed a smaller picture gets films of the larger size only when no other device does them comfortably. That lasts a week, then a film is tried there in its full size again.
- When a film is too slow on another computer, it goes to a faster one if there is one, else its picture gets smaller there too. That needs a worker of the last few versions: it says whether its connection or its conversion is what is slow.
- Films from an IPTV provider get the faster setting as well, but their picture isn't made smaller when they are slow: a slow connection can look just like a slow conversion. What such a film needed isn't remembered. It does begin with what the server's other films have needed, which can be a smaller picture.

## Other settings

| Setting | What it does |
|---|---|
| **Enable transcoding** | When off, devices must play the original or a remux. |
| **Preferred output codecs**, **Allow HEVC encoding**, **Allow AV1 encoding** | With a hardware encoder, devices that play HEVC or AV1 get it at about two-thirds of the H.264 bitrate. Never encoded on the CPU. |
| **Max concurrent transcodes** | How many this server converts at once. What [other computers](help:admin-transcoding#other-computers) convert doesn't count. Further transcodes wait or are refused, but a film that is already playing goes on. |
| **Encoder preset** | CPU encoding only: faster presets use less CPU but give a softer picture. When a film can't keep up with it, that film or the next one like it gets a faster one (see [above](help:admin-transcoding#too-slow)). |
| **Tone-map HDR to SDR** and **Tone-map on the GPU when possible** | Keeps colours right on SDR screens. |
| **Tone-mapping curve** | How HDR brightness is squeezed into SDR: BT.2390, BT.2446 Method A, Spline, SMPTE ST 2094-40 and ST 2094-10, Hable, Reinhard, Möbius, Clip, Linear or Gamma. *Automatic* keeps each path's default. libplacebo (Vulkan) has every curve; the CPU and OpenCL paths have Hable, Reinhard, Möbius, Clip, Linear and Gamma (and BT.2390 with jellyfin-ffmpeg); VA-API and Quick Sync always use the driver's curve. A path without the chosen curve uses its default. **Curve per HDR format** sets a different one for HDR10, HDR10+, HLG or Dolby Vision. |
| **Tone-map scrub previews and thumbnails** | HDR films get correct colours in the seek-bar previews and episode thumbnails instead of grey, washed-out ones. Previews made before are made again by the next **Generate scrub previews** run. |

If a chosen tone-mapping curve fails (an older libplacebo may not have every curve), {{product}} retries with the default curve. If a hardware transcode fails to start, {{product}} retries in software automatically and shows *"Hardware transcoding failed, used software"* on the dashboard. See [Hardware transcoding isn't working](help:hwaccel-problems).
