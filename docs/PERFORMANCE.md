# Performance

How fast Vibe is on a big install, how to measure it, what was changed to make it faster, and what is left.

The target is one home server with about 10 drives, 20,000 movies, 2,000 shows (60,000 episodes), a few thousand IPTV
channels with a large XMLTV guide, 80 users and up to 10 streams at once. The web app is also the Samsung and LG TV
app, so the client numbers below are taken with the CPU slowed down 4× to stand in for a TV.

## Measuring it yourself

The tools live in `scripts/perf/`, except the last two, and use the built server (`npm run build` first).

| Command | What it does |
|---|---|
| `npm run perf` (`node scripts/perf/run.mjs`) | Seeds a synthetic large library straight into SQLite (once; it is cached in your temp folder), boots the server with `VIBE_PERF=1` and times the hot API endpoints: a sequential pass (latency and SQL statements per request), then 1, 10 and 50 concurrent clients spread over the 80 seeded users. Writes `scripts/perf/results/<label>.json`. |
| `node scripts/perf/compare.mjs before.json after.json --level=10` | Markdown before/after table of two runs. |
| `node scripts/perf/web.mjs` | Playwright and Chromium against the seeded server, CPU throttled 4×: Home first paint and time to the first rows, bytes downloaded, library grid and TV guide scroll frame rate and long tasks, Home → title → player, and in TV mode the time per D-pad press on Home and on a library grid of about 3,000 cards. |
| `node scripts/perf/playback.mjs` | Generates short test files with ffmpeg and measures `POST /playback` → first media bytes for direct play, remux and transcode. |
| `node scripts/perf/trace.mjs /home` | Every SQLite statement one request runs, with timings (cold, then warm). |
| `node scripts/conversion-rig.mjs <check>` | How long viewers wait when films are converted, one alone and several at once: see [Conversions, measured](#conversions-measured). `speed`: how fast this computer converts each kind of film: see [Who converts a film, measured](#who-converts-a-film-measured). `--help` lists the checks; `--root` takes another build or an unpacked release. Needs ffmpeg and about 5 GB for its test films. |
| `node scripts/sharing-evening.mjs` | One evening of ten films with three computers, and whether anybody had to wait, as one JSON verdict: see [Who converts a film, measured](#who-converts-a-film-measured). Linux with 4 cores, under 8 minutes, after up to 2 minutes of waiting until nothing else is at work. |

Useful options: `--label=name`, `--repo=<other checkout>` (benchmark an older build side by side, which is how the
"before" numbers below were taken), `--scale=0.25` (smaller seed), `--quick`, `--only=home,search`.

Perf mode (`VIBE_PERF=1`) adds `X-MM-Queries` and `X-MM-Time` headers to every response and logs statements slower
than `VIBE_PERF_SLOW_MS` (default 20 ms). It is off by default and costs nothing when off.

### The seeded library

20,000 movies, 2,000 shows, 8,038 seasons, 60,521 episodes, each title with cast and crew (30,000 people), genres,
studios and media rows with full probe data (two audio tracks, two subtitle tracks); 80 users (every eighth one a
PG-13 profile) with watch history (30,000 user-data and play-history rows, shows in progress, a watchlist each);
3,000 IPTV channels in 40 categories with a 72-hour guide (200,000 programmes); 200 real artwork files.

### Test machine

A shared cloud VM: 4 vCPU Intel Xeon @ 2.1 GHz, Node 22.23, Linux. Other jobs ran on the same machine at times, so
treat single numbers as ±15%; the large differences are far outside that. The browser runs headless with software
rendering (no GPU), which makes painting slower than on a real TV and puts a ceiling on the frame rates below.

## Results

### Server API (`npm run perf`)

Sequential p50 latency, then p95 latency and throughput with 10 concurrent clients, SQL statements per request and
bytes on the wire. "Before" is the tree this work started from, run on the same seed and machine.

| Endpoint | p50 ms (seq) | p95 ms @10 | req/s @10 | SQL statements | Wire size |
|---|---|---|---|---|---|
| auth: /system/info (no auth) | 1.3 → **1.2** 1.1× | 5.4 → **7** | 3307 → **2757** | 4 → 4 | 0.3 KB → 0.3 KB |
| auth: /auth/me (token lookup) | 1.4 → **1.1** 1.3× | 7.2 → **8.2** | 2595 → **2754** | 4 → 4 | 1.1 KB → 1.1 KB |
| home | 498 → **74.4** 6.7× | 7758 → **424** | 2 → **30** | 135.9 → 113.9 | 297 KB → 45 KB (br) |
| home (restricted profile) | 504 → **51.1** 9.9× | 8675 → **372** | 2 → **32** | 120.4 → 97.8 | 270 KB → 39 KB (br) |
| browse movies: title p1 | 44.9 → **6.3** 7.1× | 797 → **77** | 22 → **194** | 8 → 7 | 107 KB → 16 KB (br) |
| browse movies: title deep page | 305 → **6.3** 48× | 5664 → **74.4** | 3 → **193** | 6 → 7 | 108 KB → 17 KB (br) |
| browse movies: added desc | 46.5 → **6.2** 7.5× | 852 → **58.7** | 21 → **207** | 6 → 7 | 108 KB → 17 KB (br) |
| browse movies: rating desc | 45.1 → **5.7** 7.9× | 799 → **60.9** | 21 → **211** | 6 → 7 | 108 KB → 17 KB (br) |
| browse movies: genre filter | 48 → **24.5** 2.0× | 846 → **245** | 21 → **47** | 6 → 7 | 108 KB → 17 KB (br) |
| browse movies: unwatched | 45.3 → **20.6** 2.2× | 864 → **220** | 21 → **53** | 6 → 7 | 107 KB → 16 KB (br) |
| browse movies: letter M | 26.6 → **7.3** 3.6× | 503 → **71.9** | 36 → **161** | 6 → 7 | 108 KB → 16 KB (br) |
| browse shows: title p1 | 19.6 → **6** 3.3× | 313 → **72.3** | 56 → **183** | 6 → 7 | 108 KB → 16 KB (br) |
| browse movies (restricted) | 47.3 → **21.3** 2.2× | 823 → **232** | 21 → **52** | 6.8 → 7.8 | 107 KB → 16 KB (br) |
| genres list | 25.3 → **0.8** 32× | 436 → **5** | 39 → **4290** | 6.2 → 5 | 0.2 KB → 0.2 KB |
| item: movie | 1.4 → **1.3** 1.1× | 15.8 → **18.8** | 1132 → **990** | 10 → 10 | 2.5 KB → 2.5 KB |
| item: movie similar | 58.2 → **16.3** 3.6× | 868 → **221** | 20 → **67** | 20.7 → 20.7 | 29 KB → 5.2 KB (br) |
| item: show | 1.4 → **1.4** 1.0× | 13.2 → **14.1** | 1271 → **1195** | 10 → 10 | 1.8 KB → 1.8 KB |
| item: show seasons | 1.5 → **1.5** 1.0× | 14.7 → **17.3** | 1149 → **997** | 10 → 11 | 3.2 KB → 3.2 KB |
| item: show next-up | 1.4 → **1.5** 0.9× | 25.8 → **17.1** | 743 → **995** | 12 → 13 | 1.0 KB → 1.0 KB |
| item: season episodes | 1.6 → **1.4** 1.1× | 14.9 → **14.6** | 1162 → **1170** | 10 → 11 | 6.0 KB → 6.0 KB |
| item: episode | 1.3 → **1.3** 1.0× | 16.1 → **13.3** | 1121 → **1304** | 10 → 10 | 1.7 KB → 1.7 KB |
| search "shadow" | 283 → **107** 2.6× | 5189 → **1142** | 3 → **9** | 11 → 12 | 87 KB → 15 KB (br) |
| search "Smith" (people) | 285 → **123** 2.3× | 4572 → **1317** | 4 → **8** | 11.5 → 11 | 54 KB → 8.9 KB (br) |
| watchlist | 2.8 → **4.1** 0.7× | 39.7 → **36.9** | 452 → **372** | 9 → 9 | 54 KB → 9.1 KB (br) |
| guide 6h x 500ch | 32.9 → **40.3** 0.8× | 475 → **363** | 37 → **31** | 9 → 9 | 1624 KB → 280 KB (br) |
| guide 6h x 60ch (web page) | 6.2 → **9.4** 0.7× | 96.1 → **94.4** | 175 → **123** | 9 → 9 | 194 KB → 33 KB (br) |
| channels (now/next) 200 | 10.4 → **13.8** 0.8× | 179 → **141** | 100 → **84** | 6 → 6 | 246 KB → 38 KB (br) |
| admin: system stats | 4 → **2.8** 1.4× | 59.9 → **37.9** | 285 → **452** | 10 → 10 | 0.2 KB → 0.2 KB |
| admin: stats/server 30d | 80.9 → **66.2** 1.2× | 1274 → **737** | 13 → **15** | 3 → 3 | 9.5 KB → 1.7 KB (br) |
| admin: sessions | 0.8 → **0.8** 1.0× | 6.1 → **4** | 4081 → **4935** | 2 → 2 | 0.0 KB → 0.0 KB |
| admin: activity | 1 → **0.8** 1.3× | 8.6 → **6** | 2650 → **3290** | 4 → 4 | 1.3 KB → 1.3 KB |
| admin: users | 1.9 → **2.8** 0.7× | 27.2 → **41.4** | 668 → **364** | 83 → 83 | 85 KB → 1.5 KB (br) |
| image: cached w=300 | 0.9 → **1.2** 0.8× | 10 → **11.1** | 2334 → **2391** | 1 → 1 | 15 KB → 15 KB |
| image: cached w=300 revalidate | 0.8 → **0.7** 1.1× | 9.3 → **7.6** | 2580 → **4680** | 1 → 1 | 15 KB → 0.0 KB |
| static: main JS chunk | 1.8 → **2.7** 0.7× | 25.4 → **22.2** | 725 → **667** | 0 → 0 | 389 KB → 59 KB (br) |

Notes:

- **Home**, the first thing every TV and browser loads, went from about half a second of SQLite work to 50–75 ms, and
  from 2 to 30 requests a second. With 10 people opening Home together the slowest wait went from 7.8 s to 0.4 s.
- **Library browsing** is now an index walk whatever the sort or page: deep pages (offset 6,000) went from 305 ms to
  6 ms.
- Small responses (a single title, an episode, a season) are unchanged: they are under 8 KB and not compressed.
  The large ones (guide, channel lists, the watchlist) take a few milliseconds longer over loopback because they are
  now compressed, and arrive much sooner over any real network: a 500-channel guide page is 1.6 MB uncompressed and
  280 KB with Brotli, 0.1 s instead of 0.5 s over 25 Mbit/s TV Wi-Fi.
- Search is 2.3–2.6× faster but still the slowest request (105–125 ms): see "What's left".

### Playback start (`node scripts/perf/playback.mjs`)

Median of 5 starts of a 1080p test file, from `POST /playback` until the first media bytes (HLS: master playlist,
media playlist and first segment) have arrived.

| Method | `POST /playback` | First media bytes |
|---|---|---|
| Direct play (H.264/AAC MP4) | 3 ms → **3 ms** | 8 ms → **8 ms** |
| Remux (H.264 + AC-3 MKV → HLS) | 410 ms → **249 ms** | 429 ms → **266 ms** |
| Transcode (MPEG-2 → H.264 HLS) | 13 ms → **9 ms** | 3,077 ms → **1,244 ms** |

### Web client and TV app (`node scripts/perf/web.mjs`, CPU 4× slower)

| Measure | Before | After |
|---|---|---|
| Home: first contentful paint | 472 ms | **420 ms** |
| Home: first title cards on screen | 1,118 ms | **839 ms** |
| Home: JS / CSS / API bytes on the wire | 550 / 231 / 321 KB | **105 / 31 / 52 KB** |
| Home: long tasks during load | 732 ms | **534 ms** |
| Home → title page (click a poster) | 513 ms | 547 ms |
| Title page → player on screen (click Play) | 218 ms | **183 ms** |
| Library (20,000 movies): frame rate while scrolling and loading pages | 8.2 fps (2,820 cards loaded) | **9.5 fps** (3,060 cards) |
| Library: long tasks during that scroll | 40.6 s | **31.6 s** |
| Library: frame rate scrolling back up through all cards | 6.4 fps | **7.4 fps** |
| TV guide: first programmes on screen | 1,739 ms | **854 ms** |
| TV guide: frame rate while scrolling and loading channels | 1.1 fps | **6.7 fps** |
| TV guide: long tasks during that scroll | 248.6 s | **31.9 s** |
| TV guide: horizontal scroll | 52.8 fps | **77.9 fps** |
| TV mode: D-pad press on Home | 17 ms | **13 ms** |
| TV mode: D-pad press on the library grid (about 2,900 cards) | 260 ms | **19 ms** |

"Home → title page" is unchanged within noise: the title page is now a separate chunk, loaded when a poster is hovered
or focused or when the browser is idle after Home, which hides the extra request in normal use but not in a test that
clicks immediately.

Bytes are what goes over the wire (compressed where the server compresses). Home numbers are medians of 7 cold loads,
the rest medians of 2 runs. The frame rates are low in absolute terms because the headless browser paints in software;
compare the columns, not the numbers with a real TV.

## What changed

### Database and queries (`server/src/db.ts`, `services/items.ts`, `services/recommend.ts`)

- **Two-step paged queries.** Item lists (library pages, Home rows, search, smart lists) first fetch the matching ids
  with the filter, sort and `LIMIT`, then load the full rows for just that page. SQLite computes every selected column
  for every row it sorts, and the item `SELECT` has correlated subqueries (child count, unplayed episodes per viewer);
  a sorted page of 60 used to run them for the whole library.
- **Only the joins a query uses.** The viewer's `user_data`, the watchlist and the parent rows are joined only when the
  filter or sort refers to them. SQLite did not drop the unused `LEFT JOIN`s, so a `COUNT(*)` of a 20,000-movie
  library probed `user_data` 20,000 times (33 ms → 0.6 ms).
- **Indexes** (one new migration): `items(library_id, type, sort_title | added_at | rating)`, `items(type, added_at)`,
  `items(type, rating)`, `items(grandparent_id, added_at)`, then `ANALYZE`.
- A query already limited to one library the viewer may see skips the library-access clause (it is true for every row),
  so it can be answered from the indexes; the "not an extra" test is skipped when videos aren't requested; the title
  tie-break is not repeated when the sort is already by title (a repeated `ORDER BY` term forced a sort).
- `ud.favorite = 1` / `ud.played = 1` instead of `COALESCE(ud.x, 0) = 1` (same rows): the favourites row now starts
  from the viewer's own rows instead of scanning every title (190 ms → under 1 ms).
- **Next Up**: one query for all recently watched shows instead of two per show (up to 120 statements).
- **Featured (hero) row**: recently added titles come from an index range; the whole library is only shuffled when
  there aren't enough new titles. Same ordering rule as before.
- **Search**: a plain substring test on the raw cast JSON runs before the JSON is parsed (exact for search terms
  without characters JSON escapes; other terms use the old path).
- **Genre lists** are cached per library and access rules until any item is added, removed or re-tagged (a counter
  kept by temporary triggers on the one database connection).
- **Recommendations / "More like this"**: candidates walk the `(type, rating)` index best-first per type and stop,
  instead of testing the genres of every title and sorting them all.
- The recordings Home row loads its items in one query.
- **SQLite settings**: 64 MB page cache (the default is 2 MB; the database of a library this size is a few hundred MB),
  256 MB memory-mapped reads, `temp_store = MEMORY`. WAL, `synchronous = NORMAL` and `busy_timeout` were already set.

### HTTP (`server/src/app.ts`, `routes/library.ts`, `services/images.ts`, `web/vite.config.ts`)

- **Response compression**: JSON, HTML and XML bodies over 8 KB are compressed with Brotli (or gzip) when the client
  accepts it; very large bodies use the fastest level. Streams are never compressed: media, HLS segments and
  playlists, images and downloads go out untouched.
- **Pre-compressed static files**: the web build writes `.br` and `.gz` next to every JS, CSS and WebAssembly file and
  the server sends them (`@fastify/static` `preCompressed`).
- **Immutable assets actually cached**: hashed files under `/assets/` are sent with
  `Cache-Control: public, max-age=31536000, immutable`. They always were meant to be, but `@fastify/static`'s own
  default header (`max-age=0`) overwrote it, so every page load revalidated every chunk.
- **Artwork**: weak `ETag` and `Last-Modified`, `304 Not Modified` on revalidation, a week of caching with
  `stale-while-revalidate`; the file checks on this path are asynchronous.
- `index.html` is held in memory until the file changes.

### Background work (`services/scanner.ts`, `util/misc.ts`, `services/events.ts`)

- **Library scans no longer freeze the server.** The folder walk was fully synchronous (`readdirSync`/`statSync` over
  every drive), blocking every request for as long as it took; it is asynchronous now. A rescan of unchanged files
  only awaited promises that were already resolved, which never let a request in until the whole library was done;
  the scan worker pool now yields to the event loop every ~15 ms.
- WebSocket broadcasts are serialised once for all recipients (session updates were already throttled to 300 ms and
  scan progress to 750 ms).

### Playback start (`services/transcoder.ts`, `routes/playback.ts`)

- The first segment of a transcode is served as soon as ffmpeg has written it. Segments are written to a temporary
  name and renamed when complete (`hls_flags temp_file`), so an existing segment is a finished one; the server also
  waited for the *next* segment to appear, adding a full segment (4 s of video) of encoding to every start and seek.
  Live streams keep the old rule.
- Wait loops poll every 40 ms while a stream starts (150–200 ms before).
- Finding the newest segment resumes from the last one found instead of checking every segment file from the start
  of the run (thousands of synchronous file checks per request late in a film).

### Conversions (`services/filmRuns.ts`, `services/pauseControl.ts`, `services/fileChoice.ts`, `services/room.ts`, `services/keepUp.ts`, `services/readTest.ts`)

Measured on 2026-12-22 on a 4-core Linux machine without a graphics card, before the work began. Use the numbers to compare.

| | Measured |
|---|---|
| A film starts beside three others, each 20 s ahead of its viewer, that convert at full speed | 8.5 s to the first part |
| The same with those three paused | 1.9 s with signals, 2.6 s with the pause keys of Windows |
| One second of film converted from a 4K HDR file | 3.2 and 2.4 CPU-seconds, measured again (on 2026-12-22: 5.7) |
| The same from its 1080p copy | 0.9 and 0.7 CPU-seconds, measured again (on 2026-12-22: 1.3) |

The last two rows were measured again with the shipped converter on two shared cloud machines with 4 cores, otherwise idle: the
first figure on 2026-12-25 (Intel Xeon at 2.3 GHz), the second on 2026-12-26 (Intel Xeon at 2.1 GHz). Each is 12 s of the film of
`scripts/conversion-rig.mjs`, converted as the server does it (`veryfast`, 1080p, 8 Mbit/s, 4 s parts), two runs: the converter's
CPU time divided by 12. Which film the figures of 2026-12-22 come from wasn't recorded, so the two can't be compared.

- **A conversion pauses** with more than 3 minutes ready ahead of its viewer and goes on below 80 seconds. On Windows nothing was
  ever paused, so each conversion ran at full speed to the end of the film. What it costs there: a skip of more than
  about 3 minutes takes about 2 seconds or more, longer beside other conversions, and the graphics card and the film's file
  stay in use while the film is watched.
- **A skip no longer has finished parts made a second time**: each run ends where they begin, and the next goes on after them.
- **An equal copy plays instead of being converted**, or the one that is less work is converted.
- **Films make room for each other, and a film that can't keep up gets a faster setting, then a smaller picture**: see below.

#### When a conversion is too slow

"Ahead" is what is finished without a gap from the part that the player asked for last; "in hand" is what the player has loaded
and not shown yet, as far as the server can tell. Both are seconds of film, whatever the length of a part.

| Rule | Limits |
|---|---|
| A film asks for room | less than 8 s ahead in the first 20 s after a start, a skip or a change of quality (once it has had 8 s: less than 4 s), or its player runs short |
| Running short | a player waits for a part that isn't finished and has less than 10 s in hand |
| A film gives room | with 16 s ahead, until that is down to 8 s; or with 30 s in its player's hands, until that is down to 16 s (not in *Auto* in the phone and TV apps); one that is prepared and not started always does. Only on the same device: one graphics card, or the processor of one computer |
| Limits of that | for one viewer others stand still at most 20 s in any minute, counted only while a converter really stands still; a film let go is left alone for 2 s |
| Faster setting | processor only: 2 s behind 1.1 times the film's speed, and the player runs short (or has never said where it is). `superfast` is about 1.4 times as fast as `veryfast` at 1080p. In fMP4 only `veryfast` can change in the middle of a film; slower presets change with the next one |
| Another machine | only when another computer could take films; not for a film from an IPTV provider, nor on a worker that doesn't say what it waits for; no faster setting left, or the line is what is slow; the player runs short; making room was tried and the film is too slow, both as for the smaller picture; somebody else does it well enough and at least 1.25 times as fast as it gets on now; and it can go on there without a stop. Somebody is asked every 5 s at most |
| Smaller picture | nobody else would take the film; not for a film from an IPTV provider, nor on a worker that doesn't say that its converter is what is slow; no faster setting left; the player runs short; for 4 s on end nobody could make room, or the film has asked for 60 s; 2 s behind the film's speed; and slower than the film both over its latest 16 s and over its latest 160 s (or all since the last step). In the middle of a film only in MPEG-TS, when the app sent `midFilmSize` and the quality isn't *Auto*; otherwise, and always in fMP4 (HEVC, AV1, or sound such as AC-3 and E-AC-3), only from the next film on |
| Size of a step | two thirds of the height, at most two steps below the film's own size, never below 360 |
| What counts as delay | at most 1 s for one look at the finished parts (every 0.5 s); not pauses, nor a run's first part |
| Test of the file | before a film moves or its picture gets smaller: up to 64 MB in at most 1.5 s, at a place the converter hasn't read yet; it must come twice as fast as the film plays. A file that was too slow is tested again after 5 minutes at the earliest; one that was fast enough isn't tested again by the same conversion (another quality is another conversion) |
| Slower than the film, in *Auto* | this run has made at least 8 s of film that could be timed, at least two of its parts took longer than they play, and it is behind: by 0.3 s for what the player is told, by half a second for what the next films learn |
| What a player in *Auto* is told | with each part: *helping* when it is slower than the film and the faster setting is still to come in this film, or came less than 8 s of film ago, or when the film is about to go on at a faster machine; *slow* when nothing is left that would make it faster at this size (never for a film from an IPTV provider, or on a worker that doesn't say that its converter is what is slow); *free* when nothing is remembered against the next larger size, and it wasn't too much in this film. Nothing while it is slower but two or more finished parts lie ahead of the player: then it waits for something else |
| What the web app does with that | when it would go down because of an empty buffer: with *helping* it waits, 20 s at most; with *slow* it goes down one size after the part on its way, keeps what is loaded, and goes back up only with *free*. An estimate that is too low for the size, or a part that is coming in too slowly, counts as the connection, and nothing of this holds |
| Learned from a size that is left | in *Auto*, when the player goes to a smaller size while the converter is slower than the film, no more than one finished part lies ahead, and it had less than 10 s in hand before that, or nobody knows how much: the faster setting if that was still to come, else one step smaller, after the test of the file. In this film a larger size than that is *free* again once there is plenty to spare |
| Remembered | for a device, a kind of work (output codec, source above 1080p, HDR, burned-in subtitles) and as many conversions at once, or more; not what a film from an IPTV provider needed. Where films go to whoever has the most to spare, a size for a week |
| Given back | on average over at least 300 s of film: 2.5 times the film's speed gives the next films a picture half as high again. The preset comes back when the film ran with `superfast` at 1.6 times (`veryfast`), 2.4 (`faster`), 3 (`fast`), 3.8 (`medium`), up to 11.8 (`veryslow`). One thing for each film |

A film whose speed swings strongly around real time can still be lowered: a slow stretch is enough that brings both averages below
it while the player runs short, even if a faster one would have followed.

#### Conversions, measured

With `node scripts/conversion-rig.mjs` on 2026-12-25, on a shared cloud machine with 4 cores (Intel Xeon at 2.3 GHz), Linux,
without a graphics card. The films are test pictures with noise, 1080p H.264 at 12.5 Mbit/s with AC-3 sound; this machine converts
one of them about three times as fast as it plays. The versions up to 1.0.58 (3af8043) ran in turn, one run at a time,
1.0.60 later on the same day. "Keys" is how conversions pause on Windows,
tried here on Linux. The rows about *Auto* come from the web app itself in Chromium, driven by a script that isn't in the
repository, with a 1080p HEVC film and the converter of `encoder-09`.

| Check | 1.0.56 | 1.0.57 | 1.0.58 | 1.0.60 | Wanted |
|---|---|---|---|---|---|
| `start`: first part of a film beside three that are each 20 s ahead (alone: 1.6 s); the middle of 4 runs | 6.7 s (6.3–8.0) | 6.7 s (6.5–7.8) | 1.5 s (1.4–1.8) with signals, 2.1 s (1.8–2.4) with keys | 1.5 s with signals (1 run) | under 2.5 s, 3.5 s with keys |
| `skip`: longest wait after a skip four to five minutes ahead | 1.5 s (3 skips) | 1.7 s (10) | 1.8 s (20) | 1.7 s (7) | 5 s at most |
| Back, to before all that is converted there | 1.5 s (3) | 1.6 s (10) | 1.8 s (20) | 1.9 s (7) | the same |
| To the last converted part, and on over its end | 0.04 s (3), then the film **stood still for 42 to 44 s** each time | 1.1 s (10), no stop at the end | 0.03 s (20), no stop at the end | 0.03 s (7), no stop at the end | the same |
| To just beyond the converter: three parts after the one it is making | 4.3 s (3) | 4.5 s (10) | **5.06 s**: one of 20 was over 5 s | 4.0 s (7) | the same |
| `copy`: a 4K HDR film with a 1080p copy, browser without HEVC (measured with the 4K film without its HDR mark) | converts the picture: 116 CPU-seconds in 30 s | nothing converted, only repacked: 0.9 | the same: 0.8 | the same: 0.9 | no picture converted |
| `skipper`: one viewer skips every 5 s beside three others, 3 minutes, three times each | | | the others never stopped, with and without making room. The one who skips waited 4.4 to 4.9 s as a rule (the middle of each run); in the last two runs 6 of 72 skips had no picture after 5 s | the others never stopped; 4.0 s in the middle, 4.5 s at most (48 skips, 2 minutes, once with and once without making room) | the others stop no longer than without |
| `encoder-105`: a converter at 1.05 times the film's speed, 10 minutes | | | faster setting after 50 s, never a smaller picture, no stop | the same after 50 s (3 minutes) | never a smaller picture |
| The same without a faster setting left | | | never a smaller picture, no stop | the same (3 minutes) | never a smaller picture |
| `encoder-09`: at 0.9 times, 5 minutes | | | faster setting after 19 s, no stop after that | the same after 19 s (3 minutes) | one more stop at most |
| The same without a faster setting left (the control) | | | 720p after 32 s, once; no stop after that | the same after 32 s (3 minutes) | exactly one smaller picture |
| `remember`: the next two films on that converter, quality picked by hand | | | begin at 720p, no stop, no step | the same | the same |
| *Auto* in Chromium: the first film, 4 minutes of it, without a faster setting left | | 6 stops, 25 s in all | tried three times: 5, 5 and 11 stops, 20 to 25 s in all | tried twice: 3 stops, 1.3 s in all, each time; 720p after 18 s, and it stays there | |
| The same with the faster setting left | | | tried twice: 3 and 4 stops, 11 and 14 s in all | tried twice: 3 stops, 1.3 s in all, each time; the faster setting after 19 s, and 1080p all along | |
| *Auto* in Chromium: the next film | | the same again: 5 stops, 22 s | when the first one has taught the server something (4 of those 5 did, after 1.5 to 3 minutes): **no stop**, at 720p or with the faster setting; otherwise the same again | after each of those 4: **no stop**, at 720p or with the faster setting | begin smaller, no stop |
| `together`: three viewers, one skips while another starts, 5 minutes, twice | | | no error, nothing left, every run and pause in the log. The longest wait after a skip was **6.4 s** in the first run (27 skips) and 3.6 s in the second (29) | no error, nothing left, all in the log; the longest wait after a skip was 3.2 s (12 skips, 2 minutes, once) | no error, nothing left, all in the log |
| `ending`: the server is stopped while a film is paused | | | no converter and no folder left | the same | the same |

- Until the first step at 0.9 times the speed the film stopped for about 0.4 s every 4 s: 3 times before the faster setting, 6 times
  before the smaller picture. Without either (`--test no-keep-up`) it went on like that: 27 stops in the first two minutes.
- When the converter was fast again, the next film still began at 720p. After 300 s of it had been converted (2.5 minutes here), the
  film after that had its own size again.
- **Skipping ahead to just beyond the converter**: up to three parts beyond the one it is making the server waits for it, since a new
  start takes about as long on a slow computer. For a film alone, converted at three times its speed, that is up to 5.3 s by the
  numbers. (Two runs before these, with the places closer together, had 5.07 s once, in such a skip.)
- **Beside other films a skip takes longer, and 5.3 s is no limit there**: every new start shares the processor with them. See
  `skipper`, where the viewer skips on after 5 s, so that the longest waits were never seen to their end, and `together`.
- **In *Auto* the web app decides before the server does** when the converter is only a little too slow: with less than 2.5 s in hand
  for 2 s, here after 18 s. Up to 1.0.58 it took that for a slow connection. It threw away what it had, stood still for about 10 s,
  went back up some 50 s later and down again, and the server learned from it only when it happened to stay up for long enough. Now
  the server tells it that the converter is slow. It waits for the faster setting, which comes a second later here, or goes down
  after the part that is on its way, and stays there. What is left are the short stops until then: three times 0.4 s.
- At other speeds, in Chromium (1.0.58 in brackets): at 0.95 times the first 90 s had 1 stop of 0.3 s (2 stops, 10 s; one run each),
  and the next film none. At 0.8 times with the faster setting left the first 40 to 60 s had 2 or 3 stops, 1.8 to 2.4 s in all in 5
  runs (4 runs: 2 s twice, 13 s twice). At 1.05 times, and with a converter that isn't slowed down, nothing happens, as before: no
  stop and no step.
- **At half the film's speed the first film gains next to nothing**: 33 s of standstill in 100 s (36 s). The app leaves two sizes before
  the server has timed enough of either. The next film does: 1.3 s in 40 s (12.3 s).
- **A slow connection goes as before**: with 5 Mbit/s from second 15 on and a fast converter both versions go from 1080p to 480p
  after 21 and 22 s without a stop, say that it is the connection, and the server learns nothing.
- After a slowdown that passes, *Auto* stays at the smaller size until 300 s of film were made at 2.5 times its speed. 1.0.58 tried the
  larger one again after about 50 s.
- **On an overloaded server the others may stop earlier** than without making room, by at most the lead that they gave: about 15 s
  each. Four of these films together don't overload this machine, so nobody stopped here.
- While a film is held for another, its player can wait more than 10 s for the next part. hls.js then asks for it again; the picture
  goes on, since only a film with at least 16 s in its player's hands is held for so long.
- Not measured here: graphics cards, Windows itself, phones and TVs.

#### Who converts a film, measured

When other computers help, a film goes to whoever has the most to spare, by how fast each device is with such a film (see
[REMOTE_TRANSCODING.md](REMOTE_TRANSCODING.md#who-gets-a-film)). A device is tested with one kind of film, or two; the figures
for all other kinds are worked out from that, until films have shown better ones. `node scripts/conversion-rig.mjs speed` holds
each of these figures against a film: a minute of a noisy test picture, made like that of the test, converted by the server
alone with its own command (`veryfast` unless it says otherwise, 1080p with 8 Mbit/s, 720p with 4, 4K with 20). Two runs on
2026-12-29, on a shared cloud machine with 4 cores (Intel Xeon at 2.1 GHz), Linux, without a graphics card, with the FFmpeg that
comes with Vibe. Its speed test said 2.61 and 2.67. All numbers are times the film's playing speed.

| Film | Figure | Film | Film ÷ figure |
|---|---|---|---|
| Full HD | 2.61 and 2.67 | 2.87 and 2.89 | 1.10 and 1.08 |
| Full HD, faster setting (`superfast`) | 3.66 and 3.73 | 4.55 and 4.51 | 1.24 and 1.21 |
| Full HD to 720p | 4.18 and 4.26 | 4.47 and 4.82 | 1.07 and 1.13 |
| Full HD, 40 Mbit/s | 2.09 and 2.13 | 2.15 and 2.11 | 1.03 and 0.99 |
| Full HD, 50 pictures a second | 1.31 and 1.33 | 1.89 and 2.00 | **1.45 and 1.51** |
| Full HD in HDR | 1.44 and 1.47 | 1.57 and 1.65 | 1.09 and 1.12 |
| 4K to Full HD | 1.10 and 1.12 | 1.34 and 1.32 | 1.22 and 1.18 |
| 4K HDR to Full HD | 0.89 and 0.91 | 1.07 and 1.07 | 1.20 and 1.17 |
| 4K HDR to 720p | 1.07 and 1.09 | 1.38 and 1.36 | **1.29** and 1.25 |
| 4K HDR to 4K | 0.40 and 0.41 | 0.46 and 0.47 | 1.15 and 1.15 |

- The rule counts on figures and films being no further apart than a quarter: that is why a device is only *comfortable* with
  1.5 times what its films need. Films with 50 pictures a second are further off, and 4K HDR to 720p was just over it once. Both
  are faster than their figure. A device that is said to be slower than it is gets fewer films than it could, until films have
  shown better; one that is said to be faster would get too many, and their viewers would have to wait.
- So the check fails when a film is slower than three quarters of its figure, and names one that is more than 1.25 times as fast
  without failing. Beyond twice the figure it fails too: then the figure says less than half of what the computer does, and
  something is wrong with it. Both runs pass by that, and name the films in bold. When a speed test gave no figure, the check
  stops and says so.
- Two more runs on 2026-12-30, with 2.49 and 2.53 from the speed test: the film with 50 pictures a second was 1.63 and 1.60 times as
  fast as its figure. Both runs pass, and name it. The film was made as fast as before (2.02 and 2.04). Its figure is half of the
  speed test's, and that was lower. The other films were 1.04 to 1.41 times as fast as their figures.
- No film was slower than its figure by more than a hundredth. A film just like the test's is about a tenth faster than the figure:
  the start of the converter is in that, and ten seconds are short.
- Films differ, too: one of the other checks, whose picture is easier to read, was made 1.4 times as fast as the figure (3.8 for
  2.77, once).
- Not measured here: graphics cards, for which `speed` tests each one that works, and other processors.

`node scripts/sharing-evening.mjs` plays an evening by these figures: ten films of 360 lines, five at once, with this server and two
workers. Each of the three has a core of its own, and the server may convert one film at a time. One worker is shut down and comes
back, and is paused in Admin; the line of the other one carries 16 Mbit/s each way and later half of that, but for its last film as
much as before. Three runs in a row on 2026-12-30, on the same kind of machine:

| | Run 1 | Run 2 | Run 3 |
|---|---|---|---|
| Longest start, of ten | 2.8 s | 2.8 s | 2.8 s |
| Longest stop in the middle of a film | 1.7 s | 1.1 s | 0.5 s |
| Longest wait after a skip, of six | 5.1 s | 5.2 s | 5.8 s |
| Films that left the worker when it was shut down, and when it was paused | 2 and 1 | 2 and 1 | 2 and 1 |
| Films at once on this server | 1 | 1 | 1 |
| What the server counted on for the line that got slower: the least before, and in the end | 22.3 and 11.7 Mbit/s | 22.7 and 12.0 Mbit/s | 21.3 and 11.7 Mbit/s |
| Film alone ÷ its computer's figure, afterwards: this server | 1.05 | 1.01 | 1.06 |
| The same: the first worker | 1.11 | 0.99 | 1.04 |
| The same: the worker whose line had got slower, over the line as fast as before | 1.06 | 0.99 | 0.99 |
| Memory of the server, after the first films and at the end | 298 and 319 MB | 293 and 307 MB | 304 and 312 MB |
| Memory of the first worker, just after it came back and at the end | 116 and 127 MB | 113 and 131 MB | 111 and 121 MB |
| The whole script, without the 5 s until it knew that the machine was quiet | 340 s | 348 s | 349 s |

- By the speed test the three can do 1.6 to 1.8 of such small films, by the first film on each 5.9 to 6.9. It takes seven minutes
  of film until a figure goes up: here a bit more than a minute. (The day before it was 1.2 to 1.4 and 4.5 to 5.6 on this kind
  of machine, which is a shared one.)
- The longest start is at the worker that has four films just then, each made 1.5 to 1.7 times as fast as it plays. A skip there
  takes longer still, since the film has to be opened at another place: tried by itself 5.3 and 5.8 s, where a start took 3.9 s. From
  1.5 times on whoever skips stays there, and waits 3.6 to 4.7 s; with less, as the day before, the film goes back to the other
  worker with the skip. The longest skip is over the line that has just got slower. The script allows a stop 2 s more than the longest
  start of the evening, and a skip 4 s more.
- After the evening a computer can be faster than its figure. What a film shows counts from one minute of film on when it is less
  than the figure, and from seven on when it is more; most films of an evening like this are in between.
- The figure of the worker with the slow line stayed right, though its films waited for that line: what a film shows then only counts
  when it is more than the figure. The last film there got 4.4 to 4.5 to spare and not 6.5 to 6.8, because the server still went by
  the slow line, whose figure changes only while films wait for it.
- Each figure is about the time when it was measured. Another run failed for that reason: all three computers made their last film 25
  to 35 % slower than the same kind of film three minutes earlier, with nothing else at work here. So the machine itself, which is a
  shared one, had become slower. When all three are off in the same direction, look there first.
- A line that gets slower is noticed only while films wait for it, and its figure is the middle one of the last ten looks, one every
  five seconds. So it took about 20 s until it went down at all, and 40 to 55 s until it was right.
- Afterwards no converter, no file and no connection was left.

What Vibe Worker's side costs a home without a second computer, beside 1.0.68 on 2027-01-02: the server holds about 3 MB more (133.8 instead
of 131.0 MB, the middle of 20 starts each). Its start, its processor at rest and beside a film, the start of a film and Admin's pages came out the
same within what this machine varies by.

### Web client (`web/src/`)

- **Smaller first load**: the title page, library, search, login, setup and device-link pages are now route chunks;
  Home stays in the main bundle. The full-screen Now Playing overlay (visualiser, lyrics editor) is its own chunk, the
  AI vocal-separation code loads only when a track is prepared, and the app shell no longer creates the DJ engine just
  to show the "mix playing" dot. Main JS 398 KB → 215 KB (60 KB with Brotli); CSS 236 KB → 212 KB (31 KB).
- **Prefetching**: once Home's rows are on screen the title, library and search chunks load in idle time; hovering or
  focusing a link loads its page chunk (a D-pad focus on a poster loads the title page); hovering or focusing a play
  button (`data-play`) loads the player chunk, and the title page's Play button is focused when it opens.
- Route chunks load inside the shell, so the navigation stays on screen instead of the whole app blanking to a
  spinner on the first visit to a page.
- **No re-render storms while music plays**: every poster card subscribed to the whole music player state through
  `usePlayItem`, which changes on every audio `timeupdate`, so every card on screen re-rendered about four times a
  second. Cards now use a stable "actions" context.
- **Hover blur only while visible**: each card's hidden "My List" button had a `backdrop-filter` blur that the
  browser still processed per card per frame; it roughly halved the scroll frame rate of a long grid.
- **TV guide**: rows are memoised (opening a programme or loading more channels no longer re-renders every row and
  programme), only newly loaded channels are sorted, rows scrolled out of view skip layout and paint
  (`content-visibility`, fixed row height, the focused row always renders fully), and programme times use one shared
  `Intl.DateTimeFormat` with a cache instead of `toLocaleTimeString` thousands of times per render.
- **Home** shows the last response straight away when you come back to it and refreshes it in the background; the
  featured titles stay the same instead of swapping under you.
- Images already used `loading="lazy"`, `decoding="async"` and server-resized widths (`?w=`), and hls.js / mpegts.js
  were already loaded on demand; those were left as they were.

TV D-pad navigation was checked with Playwright in TV mode (`?tv=1`) on Home, the library grid and the guide: the
focus path is identical to the old build, focused cards render unclipped, and the focused element is always scrolled
into view.

- **TV D-pad navigation on long pages** (`web/src/tv/spatial.ts`, `nav.ts`): each arrow press used to query every
  focusable element in the page and measure and visibility-check each one (13,000 on a library grid of 3,000 cards,
  about 200 ms per press on a TV). It now searches a band of half a screen ahead of the focused element: lists with
  many children (the grid, the Home rows, the guide) are binary-searched by position, so far-away cards are never
  touched, and `settled()` proves from the band's edges that nothing left out could have won; otherwise it searches a
  wider band, then the whole page. Visibility is checked only for elements
  that would become the pick. Open dialogs are tracked with a `MutationObserver` instead of a document-wide query per
  press, and the "is a player open?" and peek-card checks no longer query the whole document on every key. The target
  is the same element as before: the old algorithm was run inside each press of a Playwright random walk (Home, grid,
  A–Z and list views, guide, a dialog) and matched on all of about 870 presses, and `web/test/spatialNav.test.ts`
  checks the pick and the band proof against the old code on thousands of random layouts.
- **Left/Right only leave the row for something on screen** (`nav.ts`, a behaviour change): Right from the last card
  of a short row, or from a row's scroll button, used to jump to a card scrolled out of sight in another row's scroller
  (or, in the guide, to a date chip off the right edge at the top of the page): 26 of about 900 random presses on Home
  and the guide. Now focus stays put there; moving along the row (which scrolls it to its next card) and diagonal
  moves to cards on screen are unchanged. A Left/Right target off the row is then always within a known distance of
  it, so a dead end (the last column of the grid) is proven from the band too instead of searching the whole page:
  139 → 6 ms per press on the 3,000-card grid, and the grid's slowest presses (p90) 151 → 19 ms. Every other press
  went to the same element as before in the same random walk (about 900 presses).
- **Up/Down look one screen ahead first** (`nav.ts`, a behaviour change): the cone widens with distance, so with
  nothing directly ahead it could reach a row far away before the nearby fallback was tried. Down from the last letter
  of the library's A–Z bar went to a list row 1,300 px below (skipping a screen of rows), and Down from the guide's
  category chips to channels 17–35 instead of the first. Now Up/Down take the best cone target within one screen
  height, then the nearest row (the fallback), and only then a cone target further away; the fallback's "nearest
  line" is now measured from the closest edge rather than chained along the candidates in page order. Anything
  more than a screen ahead then can't beat what the band found, so those presses are proven from a band reaching a
  little over a screen ahead instead of searching the whole page: Down from the A–Z bar with the whole list loaded (5,000 rows)
  went from 130–180 ms to 13–16 ms. Pressing Up and Down from every element on screen on 11 pages (2,588 presses):
  28 whole-page searches before, none now. In that sweep and in the random walk, every press matched the new rule's
  reference, and the 25 presses whose target changed (20 in the sweep, 5 in the walk) all went from something more than a screen away to something
  next to the focused element. True dead ends (Down from the last row, Up from the top) never needed the whole page:
  the band reaches the end of it, so nothing is left out.
- **Card focus and hover without layout** (`styles/components.css`): `.card-art` now has a transform at rest
  (`translateY(0)`), so the TV focus scale and the desktop hover lift only change its value. Going from no transform
  to one needed layout, and a CSS grid lays out every card again: one 45–55 ms layout (4× CPU, ~3,300 cards) after
  every D-pad press, now none (press on a ~2,900-card grid 67 → 19 ms). The pointer lifting cards as it passes over
  them did the same while scrolling: scrolling back up through the grid went from 9.1 to 10.9 fps (long tasks
  33.0 → 23.9 s). `.card-art` was already a stacking context (`isolation: isolate`) and positioned, so nothing paints
  differently: TV focus and peek on Home, TV focus on the grid, and desktop hover and keyboard focus were
  pixel-identical before and after.

## What's left

- **Search** (100–130 ms): `LIKE '%term%'` on titles, cast and 200,000 programme titles cannot use an index. An FTS5
  trigram index (substring search with an index, SQLite 3.34+) on item titles/people and programme titles would make
  it a few milliseconds; it needs triggers to stay in sync and a migration that builds the index.
- **Very long library grids**: the grid keeps every loaded card in the page (D-pad navigation finds the next card in
  the page), so scrolling gets slower as thousands load. True windowing with spatial-navigation support (render a
  window of rows, keep the focused one, map D-pad moves onto the data) is the next step. `content-visibility` was
  tried on grid cards and measured slower.
- **Guide payload**: a 500-channel page is 1.6 MB of JSON because every programme carries its description. Loading
  descriptions on demand (the programme dialog) would cut it by about two thirds.
- **Genre filter and "unwatched" counts** (20–25 ms): they test JSON genres or the viewer's data for every title. A
  genre join table, or caching counts by the items version counter, would make them indexed.
- **Admin user list**: 83 statements for 80 users (one per user). Fast enough (3 ms) but easy to batch.
- **Server statistics** (70 ms): aggregates 30 days of play history in JavaScript; could be grouped in SQL.
- **Remux start** (~430 ms): ffmpeg's first segment has to be complete before the playlist lists it. A shorter first
  segment (`-hls_init_time`) would start film remuxes sooner, but never for live: a first segment shorter than the rest
  changes the target duration, which Apple players don't survive (lesson L33).
- **hls.js** (600 KB) loads when the stream info arrives; it could load in parallel with `POST /playback` on clients
  that will use it.
- Branding and settings are read and parsed from SQLite about 30 times per Home request (cheap, but avoidable with a
  cache invalidated on save).
