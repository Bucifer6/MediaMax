---
title: Metadata providers and Fix match
summary: Configure TMDB and the other metadata providers, choose artwork sources, and correct wrong matches.
section: admin
audience: admin
keywords: metadata, tmdb, thetvdb, fanart.tv, theaudiodb, musicbrainz, acoustid, listenbrainz, last.fm, song recognition, recognise music, audnexus, omdb, lrclib, open library, google books, artwork, posters, fix match, wrong match, edit metadata, lock, refresh metadata, episode order
related: admin-libraries, missing-items
order: 10
---

## Providers

**TMDB** is the main source for movies and shows: add its API key in **Admin → Server settings → General**. The other providers are in **Admin → Server settings → Metadata**:

| Provider | Fills | Key |
|---|---|---|
| TheTVDB | Shows, including aired, DVD or absolute episode order | Required |
| fanart.tv | Logos, clear art, backgrounds | Required (free) |
| TheAudioDB | Artist biographies and artwork | Required |
| MusicBrainz | Artist and album ids, genres | None |
| AcoustID | Identifies songs by sound (**Music identification**, at the bottom of the page) | Required (free) |
| ListenBrainz | Song tags and similar artists for song recognition, while MusicBrainz is on | None |
| Last.fm (tags) | Song tags for song recognition | The Last.fm API key in **Admin → Server settings → Last.fm** |
| Audnexus, Open Library, Google Books | Audiobooks, chapters | None (Google Books optional) |
| LRCLIB | Synced lyrics | None |
| OMDb | IMDb, Rotten Tomatoes and Metacritic ratings | Required |

Providers run from top to bottom and only fill empty, unlocked fields. **Test** checks a key. Keys are write-only once saved. Providers without a key are on by default.

**Preferred artwork source** chooses which provider may replace downloaded artwork per type. Local artwork files and artwork you uploaded or locked are never replaced.

## Song recognition

**Song recognition** keeps radio, mixes, **Your DJ** and **Made for you** in the right kind of music. It is in **Admin → Server settings → Metadata → Music identification** and is on by default. Every 12 hours, or when you press **Recognise now**, it looks songs up online:

- **MusicBrainz**: each song's genres and tags, by its MusicBrainz recording id or, without one, a strict artist and title search. Only while the MusicBrainz provider is on.
- **ListenBrainz**: the tags of songs that already have a MusicBrainz recording id in your library (a song found only by the MusicBrainz search gets none), plus similar artists. Only while the MusicBrainz provider is on.
- **Last.fm**: each song's top tags, by artist and title. Only when a Last.fm API key is set in **Admin → Server settings → Last.fm**.
- **AcoustID**: songs without a MusicBrainz recording id are first identified by sound, only when AcoustID has a key and **Identify untagged tracks automatically** is on. A song that already has artist and title tags only gets the id (for matches scoring 0.9 or more) and keeps its title; untagged songs are identified as before.

Only song identities are sent: sound fingerprints, MusicBrainz ids, artist and title. Nothing about your users, what they play or what they like.

The genres shown in your library never change, and files are never written: what is found only guides radio, mixes, Your DJ and Made for you. If you edited a song's genres in **Edit metadata**, which locks them, only those genres count for that song and online Christmas tags are ignored for it; mark it yourself with **Christmas music** in the edit dialog.

The counts show your tracks, how many are identified, how many have genres of their own from these services, how many artists are linked to similar artists, how many of your songs have their sound measured (*X of Y*), how many songs use a style learned from sound, and the **learner accuracy**, how often the learner was right on songs it had not seen, over all its predictions. It shows *not yet* until the learner has enough to learn from and to check itself on: at least 200 tagged songs with their sound measured, in at least two genre families, some of them with genres of their own or online genres. It is not the 85 % bar below, which is judged only on the confident predictions, so a proven learner can show a lower number. Turning off **Recognise songs online** stops all of these lookups. The **Identify untagged tracks** task and the identification after each scan follow only **Identify untagged tracks automatically**, not this switch.

**Sound and learned styles.** The **Analyse music for DJ mode** task (every 6 hours) also measures how each song sounds and, from that, gives a style to songs that have no genre at all: none of their own, none from their album or artist, and none online. After an update it measures your existing songs in the background, a few thousand per run, so a large library takes a few runs. Everything happens on your server and nothing is sent anywhere. Genres you or your tags set are never changed: a learned style never replaces or outranks a song's own genres, its album's or artist's genres (edited or not) or its online tags; it only fills the gap. The learner can also recognise Christmas songs by their sound, but only once it has proved accurate on songs it had not seen (its confident predictions right at least 85 % of the time, over at least 50 songs), only for songs with no genre, and never against the **Christmas music** setting of the song or its album.

## Fixing a wrong match

1. Open the title and choose **Edit metadata → Fix match…** (admins only).
2. Search the provider and pick the right entry.
3. {{product}} drops the old match and its downloaded artwork, then fetches everything again. Locked fields and your own artwork stay.

For movies, adding the year to the folder name, or `[tmdbid-12345]`, prevents most wrong matches in the first place.

## Editing by hand

**Edit metadata** lets you change titles, plots, dates and more. Edited fields are locked so refreshes won't overwrite them. **Upload artwork** replaces posters and backgrounds. **Refresh metadata** on a title, or **Refresh all metadata** on a library (**Admin → Libraries → More**), fetches again.
