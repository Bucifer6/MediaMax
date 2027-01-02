# Vibe apps: privacy policy

The published privacy policy is at **https://vibems.uk/privacy/**. Its source is
[`website/_src/pages/privacy.html`](../website/_src/pages/privacy.html); edit it there and run
`python3 website/_src/build.py` (see [`website/README.md`](../website/README.md)).

Keep it in step with the app: if the app gains a permission, an SDK or a direct request to anyone other than
the user's own server, update the policy and the stores' privacy forms (App Store "App Privacy", Google Play
"Data safety") in the same change.

Outside services a server uses (metadata, artwork, lyrics, song recognition) are contacted by the server, not the app,
and carry no personal data. Song recognition sends only song identities: sound fingerprints, MusicBrainz ids, artist and
title, never history, likes or user ids (details in [METADATA.md](METADATA.md#privacy-and-network-use)).

## Other computers that help convert films

* **On the home network** a server answers computers that look for it by UDP on port 8484. Who asks from a home address hears the server's name, id, version and web
  port, which is less than `/system/info` says to everybody who can open the web page. `VIBE_WORKER_SEARCH=0` switches it off. A computer that looks for a server says the
  name of its PC to the network, and for some minutes Admin shows that it has Vibe Worker.
* A helper gets the films that it converts, and neither their titles nor the names of viewers. It keeps no copy.
* **Updates come from GitHub.** Each PC with Vibe Worker fetches the server's version there by itself, and GitHub sees its address as with any download. On a
  Windows server installed with the setup program this follows the server's own switch (**Admin → Updates → Install updates automatically**, with **Check for new versions
  automatically** on too). On every other server it has one of its own (**Other computers → Update the other computers automatically**). To offer the download, a server asks GitHub which release has the program when an admin opens that page or Overview. Nothing about the server, its users or its library is sent.

## Playlist import

**Playlists → Import playlists** runs on the server, never in the apps, and only when a user starts it.

* What each service receives: **Spotify**, **Tidal** and **Google / YouTube** get the sign-in itself (the admin's client
  id, the redirect or device-code exchange, and then requests that read the user's playlists and liked songs). Scopes are
  read-only: Spotify `playlist-read-private playlist-read-collaborative user-library-read` (the last reads Liked Songs), Tidal `playlists.read collection.read`, Google
  `youtube.readonly`. **plex.tv** and the user's Plex servers get the existing PIN sign-in and a read of audio playlists.
  **Deezer** and public **YouTube** links are fetched without sign-in (the playlist id; the admin's optional YouTube API key
  is sent only as a fallback for YouTube links). Uploaded files are parsed on the server and not sent anywhere; only a
  Google Takeout playlist's YouTube video ids are looked up at YouTube (with the admin's API key when set, else one at a
  time through YouTube's public oEmbed address) while the import runs.
* Song matching happens entirely on the server against its own library: titles and artists from the source are never
  sent to another service.
* The user's access tokens are kept in memory only while the import runs (30 minutes at most, even if the import is
  still running then) and are never saved to the database, logs or backups. The admin's client secrets and API key are write-only settings, like the other stored keys.
* Nothing about MediaMax users (names, history, ids) is sent to these services. The last report (matched, check-these
  and missing songs) is kept in the user's own account until they dismiss it or the account or profile is deleted; it is
  left out of the admin's diagnostics bundle.

## Jellyfin apps

Jellyfin apps (Android TV, Swiftfin, the official Jellyfin phone apps and Jellyfin's website) are off until an admin turns them on.

* The server downloads Jellyfin's website once from repo.jellyfin.org (which redirects to a mirror) when an admin turns Jellyfin apps on or presses Download. It is a plain GET of a fixed address and sends nothing about users, libraries or history.
* An offline copy given by the admin (a file path or an upload) makes no connection at all.
* Jellyfin's apps and the website talk only to this server. The Chromecast and YouTube parts of the website are switched off, and a Content-Security-Policy stops the website from contacting anyone else.
