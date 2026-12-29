# Playback: subtitles and automatic quality

This page explains how Vibe players show subtitles and pick the stream quality, what you can change, and what
the server does behind the scenes. Audio (Dolby Atmos, DTS:X, passthrough, downmix, night mode, lip-sync) has its own
page: [AUDIO.md](AUDIO.md).

## Subtitles

Vibe players draw subtitles **themselves**. They never hand subtitles to the browser's or TV's built-in text-track
renderer or subtitle parser, which differ between devices and are unreliable on many smart TVs. This applies to the web
player in every browser, to TV mode on Samsung (Tizen) and LG (webOS), and to the phone, tablet and TV apps.

| Format | Web player and TV mode | Phone / tablet / TV apps |
|---|---|---|
| SRT, WebVTT (incl. positions, `line`/`position`/`align`, `<i> <b> <u>`, `<c.class>` colours, voices) | Our parser, drawn as text in your subtitle style | Our overlay, in your subtitle style |
| ASS / SSA | **libass** (full styling: fonts, colours, outlines, positioning, karaoke, rotation, animation), with fonts embedded in the MKV. Falls back to a simplified styled-text renderer on devices without WebAssembly | Text in your subtitle style |
| PGS (Blu-ray `.sup`) | Decoded by the player and drawn on a canvas | Its OCR text copy when there is one, else burned in by the server (choose it under *Burned in (bitmap)*) |
| VobSub (DVD), DVB bitmap | Its OCR text copy when there is one, else burned in by the server (marked *burn-in* in the menu) | Its OCR text copy, else burned in by the server |
| Text copy of a bitmap track (OCR, e.g. *English (OCR)*) | Like SRT (top lines stay at the top) | Like SRT |
| DVB teletext (recordings) | Converted to text by the server | Converted to text by the server |
| Live TV captions (CEA-608/708) | Parsed by the stream engine, drawn by our renderer | Platform player |

**Burn-in** is a last resort: the player only asks the server to draw subtitles into the picture for bitmap formats it
cannot render. That needs a transcode:

- **On the GPU** (VA-API, Quick Sync, NVENC), when **Detect hardware** saw that GPU's overlay work: the video is decoded,
  scaled and encoded on the GPU and never copied to system memory; only the subtitles are uploaded and blended there
  (`overlay_vaapi` / `overlay_qsv` / `overlay_cuda`). Bitmap subtitles are uploaded as they are; text subtitles
  (SRT, ASS) are drawn by libass on a transparent canvas of the output size (`subtitles=…:alpha=1`, at the video's
  frame rate up to 30 fps) and that canvas is overlaid. Needs the source size (probed) and, for text, an FFmpeg whose
  `subtitles` filter has `alpha` (5.0+).
- **On the CPU** otherwise (other accelerators, CPU decoding, CPU deinterlacing or CPU tone-mapping in the same
  transcode, or after the GPU overlay failed to start — the job then retries on the CPU path by itself): with hardware
  transcoding the GPU still decodes and encodes, and the frames are copied to system memory for the overlay.

Either way the bitmap subtitle canvas is scaled to the video frame when the source size is known, so a 1080p PGS track
on a 4K film covers the whole picture instead of its top-left quarter. The dashboard says where the subtitles are drawn.

### Bitmap subtitles as text (OCR)

Admins can have the server read bitmap subtitles (PGS, VobSub, DVB) into text tracks with the Tesseract OCR program
(optional, see the Help Centre article *Subtitles from pictures (OCR)*): per title from the subtitle search, or for the
whole library with the *OCR bitmap subtitles* task (off by default). The result is stored like a downloaded subtitle
(SRT in the data folder), titled after its source (*English (OCR)*) and linked to it (`ocrOf` in the track list), so
every client lists it with no change.

How a track is read: one ffmpeg pass that decodes only the subtitle stream (`-discard:v all -discard:a all`), draws it
through ffmpeg's sub2video on the subtitle's own canvas, premultiplied onto black, gray and negated (black text on
white), one PGM frame per change of what is shown, timed by `showinfo`:

```
ffmpeg -hide_banner -nostdin -nostats -loglevel info -discard:v all -discard:a all -i <file> \
  -filter_complex "[0:<index>]premultiply=inplace=1,format=gray,negate,showinfo[ocr]" \
  -map "[ocr]" -fps_mode passthrough -c:v pgm -f image2pipe pipe:1
```

The server reads the frames from the pipe as they come: repeats of the same picture (ffmpeg's heartbeat frames, fade
steps) are one subtitle, a blank frame ends it. Each text block (a sign at the top and dialogue at the bottom are
separate blocks) is cut out with a white margin, doubled in size when small (DVD), and read by
`tesseract <list> stdout -l <lang> --psm 6` in batches of 24 (one thread, lowest priority). The text is cleaned up
(`|` read for I or l, stray marks), blocks in the upper part of the picture get SRT's `{\an8}` (shown at the top), and
the SRT goes through the same clean-up as downloads (encoding, Romanian ș/ț).

**Instead of burn-in**: with *Show the text copy instead of burning in* (Server settings → Subtitles, on by default)
a bitmap track that has a text copy is left out of `burnInSubtitles`, so a client that can't draw it picks the text
copy (same language) and no transcode is needed. A client that draws the format itself (web player and PGS) still
lists the bitmap track first. An explicit burn-in request for the bitmap track is still honoured.

### Swear words and word replacements

*Hide swear words* (per profile, on by default for Kids profiles) masks strong language from small built-in English
and Romanian lists (`f***`, or `****`); *Word replacements* swap the viewer's own words or phrases first. Matching is
by whole word in any letter case, so words that only contain a swear word are left alone. The players apply it to
text subtitles next to the hearing-impaired clean-up: the web player (and TV mode) cue by cue with styling kept, to ASS
scripts drawn by libass and to live captions; the phone and TV app to its cues. Subtitles drawn as pictures can't be
filtered (use the OCR text copy), and subtitles burned in by the server, handed to an external player or a Cast device,
or drawn by the Roku channel itself are not filtered.

### Changing how subtitles look

*Settings → Subtitles* (and *Subtitles → Subtitle style…* in the player) has:

- **Size**, **Colour**, **Background** (none, outline, translucent or solid box), **Font**, **Text edge** (outline, drop shadow, none)
- **Position** and **Lift from bottom** (5–20 % of the picture), e.g. to clear burnt-in lower thirds
- **ASS/SSA styling**: *Auto* (the file's own styles with libass where the device can run it), *Always the file's styles*
  (libass even on slower devices), or *My style* (plain text in your style)

On TVs (TV mode) text is larger and kept away from the screen edges. While the controls are showing, bottom subtitles
move up so they aren't hidden.

### Timing

Subtitles follow the video every frame, including at 0.5×–2× speed and while seeking. If they are early or late, use
**Sync & delay** in the subtitle menu, or press **G** (earlier) / **H** (later) in 0.1 s steps.

Long files: the server extracts only the selected track. Subtitles appear as soon as the first part is read, and the rest
fills in while you watch. Resume a film, skip far ahead or turn subtitles on in the middle, and the server reads the
next 20 minutes from there first, instead of making you wait for everything before it.

## Automatic quality (Auto)

New accounts start with *Original*. Pick **Auto** in the player's quality menu, or as your default, and the player measures your connection
and keeps adjusting:

1. **At start** the player times a short download from the server (about half a second; the result is remembered for 10
   minutes per server and network). If the original file fits your connection it plays directly; otherwise an equal copy
   that fits plays (see [Several files of a title](#several-files-of-a-title)), or the server transcodes at a fitting quality.
2. **While playing** the player keeps measuring how fast video arrives, how full its buffer is and whether frames are
   dropped. It lowers quality quickly when the connection gets worse (at once if the buffer is about to run out) and
   raises it one step at a time once the faster connection has lasted a while, so quality doesn't flap up and down.
3. When the quality drops a message says so, e.g. *"Lowered quality to 720p due to connection speed"*. Press **I** for
   *Stats for nerds*: the *Quality* line shows the mode, the current level and the estimated bandwidth.
4. **When the server is what is slow**, the web app knows: with each part of a converted film the server says how its converter is doing
   (header `X-Kinora-Converter`). While a faster setting is on its way the size stays, for 20 seconds at most. When nothing makes the
   converter faster, the app goes down one size without throwing away what is loaded, says *"Lowered quality to 720p because the server
   converts too slowly"*, and goes back up once the server has plenty to spare.

Behind the scenes:

- **Transcodes are offered as several quality levels** (e.g. 1080p, 720p, 480p, 360p, never above the original). Only the
  level you are watching is encoded; when the player switches, the server starts that level from the current position,
  and the two line up exactly, so the switch is seamless. Levels nobody is watching stop after 20 seconds.
- **Direct play that becomes too slow** switches to a transcode at a fitting quality without stopping playback (the new
  stream loads while the old one keeps playing), and **switches back to the original** when the connection recovers. On the
  web it also goes from a copy up to the title's main file, when only the connection was against that one.
- With a single hardware encoder (e.g. Raspberry Pi), changing level restarts the encoder at the new bitrate — still
  without a visible restart.
- The phone and TV apps send the measured bandwidth and let the system player (AVPlayer, ExoPlayer) switch between the
  quality levels.

You can still pick a fixed quality (*Original*, *1080p · 8 Mbps*, …) in the player's quality menu or as your default in
*Settings → Playback → Streaming quality*. A fixed choice turns Auto off for that playback. *Original* means "without
converting": the title's best file as it is or, when your device can't play that one, an equal copy of it.

## Several files of a title

When a title has more than one file, the main (widest) one plays. Only when its picture would have to be converted does
the server look at up to four other files of the title:

- **An equal copy that needs no picture conversion plays instead.** Equal means: the same edition and the same marks in
  the file name (*Extended*, *IMAX*, *3D*, *Black & White*, *Sing-Along*…), a length within 2 seconds, a sound track and
  subtitle like the ones you have, and no fewer sound channels (Atmos and DTS:X are kept).
- **Never a smaller picture than the conversion would give**, where 1080p counts as enough. Pick *4K · 40 Mbps* to have a 4K
  file converted all the same.
- **When no copy plays as it is**, and a file above 1080p would be converted to 1080p or less, the copy that is the least
  work is converted: 1080p instead of 4K, SDR instead of HDR.
- **If the chosen copy fails**, the film goes on with the main file.

A version you pick on the title's page of the phone or TV app is always the one that plays (on the web that list only
shows each file's details). *Stats for nerds* and *Admin → Overview* say when another copy plays, and the overview also
says why a copy was not used. It works on the web, in the Samsung, LG and Hisense TV apps and in the phone and TV apps
from 1.0.50 on. Other players (Roku, the Jellyfin apps, Play to devices) and downloads take the main file, as before.

## Conversions

What the server does while it converts a film:

- **Other computers can help.** A film then goes to whoever has the most to spare, by how fast each device is, what it is doing
  and how fast the network is: graphics cards first, and this server's processor last. In Advanced mode that is the way of
  balancing called *Automatic*; the other ways go by your list. See
  [REMOTE_TRANSCODING.md](REMOTE_TRANSCODING.md#who-gets-a-film).
- **It works ahead, then pauses.** With 3 minutes ready ahead of you the conversion pauses, and it goes on when less than
  80 seconds are left. On Windows this needs the FFmpeg that comes with Vibe; another one runs on to the end at full speed,
  and the log says so once. A film that is only repackaged isn't paused on Windows once it plays.
- **Finished parts stay until you close the film.** Skipping back plays them at once, and the conversion goes on with the
  first part that is missing. A skip to a place more than 12 seconds past the conversion starts it there: about 2 seconds
  or more. Skips that follow each other quickly share a start.
- **On Windows the film's file can't be renamed, replaced or deleted meanwhile**, and the graphics card stays in use.
  Sonarr and Radarr can replace the file once the film is closed.
- **It gets over trouble.** A run that is stuck or cut short is made again. A network share or provider that is away has two
  minutes to come back. When the connection to a worker breaks, the film goes on from what is ready, and the worker
  carries on when it is back. If it stays away, the next entry takes over. A graphics card that fails hands over as well,
  and when that was its own fault it gets no new films until it has passed a test. A film that can't change machines in the
  middle, because its player has one stream header for the whole film, stops once and starts again at the same place
  (see [REMOTE_TRANSCODING.md](REMOTE_TRANSCODING.md)).
- **Films make room for each other.** A film that has just started, skipped or changed quality, or whose player is about to
  run out, gets more of the graphics card or processor that converts it: other conversions there that are well ahead of their
  viewers stand still meanwhile. Their viewers don't notice, and for one viewer others stand still for at most 20 seconds in any
  minute. What another card, the processor beside it or another computer converts goes on.
- **A film that can't keep up gets a faster setting.** When a processor converts it more slowly than it plays, and its player
  is about to run out, it goes on with `superfast` instead of the *Encoder preset* of the settings. The picture stays almost the same.
  Where the stream is fMP4 (its sound isn't AAC or MP3, as surround sound often isn't, or the film was started in HEVC or AV1),
  only `veryfast` can change in the middle of a film. With a slower preset such a film keeps that to its end and
  its picture isn't lowered either; the next one like it begins with `superfast`.
  A film on a remote worker keeps its preset while the connection to that worker is what is slow, since a faster one wouldn't help.
  Workers from 1.0.64 on say so; with an older one a slow connection looks just like a slow converter.
- **Then another computer**, when one helps: a film that is still too slow goes on at a machine that converts it at least 1.25
  times as fast, also when it is the connection to its computer that is slow. It keeps its size, and doesn't stop for it. A film
  with one stream header for all of it can't do that and stays where it is.
- **Then a smaller picture**: two thirds of the height (1080p, 720p, 480p), at most twice and never below 360p, and only when
  nothing before that has helped and the film's file can be read fast enough. In the middle of a film this happens only in Chrome, Edge
  and other Chromium browsers, with *Original* or a quality picked by hand, and not in an fMP4 stream. Everywhere else a film keeps
  its size and the next one starts smaller. In *Auto* the player stays in charge of the size: the next film only has fewer large
  ones in its list. During a film the picture never gets larger again. It doesn't get smaller when it can be a connection
  that is slow: with a film from an IPTV provider, and on a remote worker unless that says that its converter is what is slow.
- **What a device manages is remembered**, and the next films of the same kind begin with it. *Why* in Stats for nerds then says
  *"Starting at 720p: this server could not keep up at 1080p"*, or names the other computer. A film with plenty to spare gives
  one step back to the ones after it. What a film from an IPTV provider needed isn't remembered: the provider may have been
  slow. All of it is forgotten when the server restarts, when the transcoding settings change and after a new hardware test. Where
  films go to whoever has the most to spare, a device that needed a smaller picture gets films of the larger size only when nobody
  else does them comfortably, and the size is forgotten there after a week.
- *Admin → Overview* says so beside a film that got the faster setting or a smaller picture, or has moved to another computer.
  The limits behind all this are in [PERFORMANCE.md](PERFORMANCE.md#when-a-conversion-is-too-slow).
- **A full segment disk stops nothing for good.** The finished parts stay, and the film goes on when there is room;
  *Admin → Overview* shows *"The segment disk is full"*. The disk is the one with `VIBE_TRANSCODE_DIR`. Parts already watched
  are not deleted yet, so a long film needs about 4 GB for every 65 minutes at 8 Mbps.

### Server settings (admins)

*Admin → Settings → Transcoding → Adaptive streaming*:

- **Offer quality levels for transcodes**: the multi-level streams described above (on by default).
- **Remote bitrate limit**: caps the quality for viewers outside your network (local viewers are never capped unless
  their measurement says their connection is slower).
- **Stop idle quality levels after**: how long an unwatched level keeps encoding.
