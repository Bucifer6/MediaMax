---
title: Live TV won't play
summary: Channels that don't start, freeze, show "Channel unavailable", "All the tuners are in use" or "No signal", or have no guide.
section: troubleshooting
audience: everyone
features: liveTv
keywords: live tv, channel unavailable, not playing, black screen, freezing, iptv, xtream, connections, guide missing, no information, epg, tuner, retry as hls, tuners in use, all tuners in use, no signal, server busy, converting, decode live tv on this device, hdhomerun
related: live-tv, admin-live-tv, admin-tv-guide
order: 8
---

## For everyone

- **"Channel unavailable"**: the channel may be off air, or the provider may be having problems. Try another channel; if none work, tell your admin.
- **"All the tuners are in use"**: every tuner is busy with a recording, another viewer or another app. Stop another channel or recording, then try again. When another tuner has the same channel, {{product}} uses that one by itself.
- **"This channel has no signal right now"**: the tuner can't receive the channel at the moment (weak signal, bad weather, the aerial, or an encrypted channel). Try another channel; if none have a signal, tell your admin.
- **"The server is busy converting other streams"**: the server is already converting as many streams as it may. Try again shortly, or turn on **Decode live TV on this device** (below) so this device needs no conversion.
- **Retry as HLS**: if a channel fails, the error offers **Retry as HLS**, which asks the server to repackage the stream. This often fixes channels that freeze or show a black picture in a browser.
- **Freezes after a while**: usually the connection to the provider. Try again in a moment.
- **Too many people watching**: IPTV providers and tuners allow a limited number of streams at once. If others are watching, a new channel may not start until someone stops. Multiview uses one connection per tile.
- **No guide information**: the channel isn't matched to a guide yet. Your admin can fix this.

### Decode live TV on this device {#decode-on-device}

**Settings → Playback → This device → Decode live TV on this device** (in a browser, shown in TV mode) plays tuner channels as the tuner sends them, so the server doesn't have to convert them: channels start sooner and the server keeps room for others. It is on by default in the Android and Fire TV apps, and off on iPhone, iPad, Apple TV and in the browsers of Samsung, LG and Hisense TVs, whose players often can't show a tuner's picture as it is sent. Browsers on Fire TV and Android TV start with it on.

- Turn it **off** if channels don't start, stutter or look jagged (fine lines on moving pictures). The server then converts tuner channels for this device.
- Turn it **on** if channels play well but are slow to start, or you often see *The server is busy converting other streams*.

Internet (IPTV) channels are not affected.

## For admins

1. **Test the source.** **Admin → Live TV sources**: edit the source and press **Test** (Xtream shows the account status and expiry). Expired accounts are the most common cause.
2. **Check connection limits.** Set the provider's maximum connections on the source so {{product}} warns before exceeding it. An HDHomeRun's limit is its number of tuners, read from the device at each refresh.
3. **Refresh now** on the source if channels changed.
4. **Read the log.** **Admin → Activity & logs → Server log** shows the provider's error (for example HTTP 403 or 509). A channel that doesn't start leaves one warning with the channel, the person, the device and the reason. When an HDHomeRun turns a channel down because every tuner is in use, the log also lists what each tuner is tuned to and the address it streams to, so you can tell a recording or another app from a viewer.
5. **No signal**: a channel with no signal on one HDHomeRun is tried on your other tuners that have it. If it has no signal anywhere, check the aerial or cable and scan for channels again in the HDHomeRun's own app; encrypted channels can't be played.
6. **Missing guide**: **Admin → TV guide → Guide matching**, filter by *unmatched* or *missing guide*. **Admin → Channels** marks channels with a *Missing guide* badge.
7. **Tuners in Docker**: HDHomeRun and SAT>IP discovery needs host networking, or add the tuner by its address.
