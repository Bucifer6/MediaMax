# Help Centre: editing and adding articles

The in-app Help Centre (`/help` in the web app, **Settings → Help** in the phone and TV apps) is built from Markdown
files in [`server/help`](../server/help). They ship with the server (Docker image: `server/help`; release archives:
`help/` next to the binary; `VIBE_HELP_DIR` overrides the location) and are read and indexed once at startup.
Restart the server after editing them.

## Layout

```
server/help/
  sections.json                 section order, titles, icons, audience
  whats-new.md                  release notes of this version, shown on Admin → Updates
  getting-started/welcome.md    one file per article; the file name is the slug (/help/welcome)
  watching/…  requests/…  tv/…  admin/…  troubleshooting/…
```

## Translations

```
server/help/locales/<lang>/
  sections.json                 [{ "id", "title", "description" }] — section titles in that language
  watching/subtitles.md         same folder and file name as the English article
```

The server answers in the reader's language (their profile's interface language, else the app's `Accept-Language`) and
falls back to English per article. A translation replaces `title`, `summary`, `keywords` and the body; `section`,
`audience`, `order` and `related` always come from the English file. Search runs in the reader's language first and
then in English. Every heading carries an explicit `{#anchor}` equal to the English one, so `help:slug#anchor` links,
the player's "Why" links and bookmarks work in every language. When you edit an English article, update its
translations too: `server/test/help.test.ts` fails when a translation's anchors, links or front-matter drift from
English, or when an interface language has no help translation. `locales/<lang>/whats-new.md` translates the release
notes: add each new note there too (the test compares versions and bullets; a stale translation is replaced by English).

## Front-matter

```markdown
---
title: Subtitles: choosing, styling and timing
summary: One sentence shown in lists, search results and related links.
section: watching            # an id from sections.json (defaults to the folder name)
audience: everyone           # or admin: invisible (404) to everyone else, including search
keywords: captions, cc, sync # extra search terms, comma separated
related: subtitle-problems, audio
order: 3                     # position within the section
---
```

`whats-new.md` takes `title` and `version` only.

## Writing

- Plain language, short steps, the UI's exact labels in **bold** (`**Settings → Playback**`).
- `{{product}}` becomes the server name from the Branding studio, `{{version}}` the server version. Never write the
  product name literally: white-labelled servers show their own.
- Supported Markdown: `##`/`###` headings (custom anchor: `## Bitrate too high {#bitrate}`), paragraphs, `-` and
  `1.` lists (one nested level), pipe tables, fenced code, `>` quotes, `**bold**`, `*italic*`, `` `code` ``,
  `<kbd>K</kbd>`. Other HTML is shown as text: the renderer never injects HTML.
- Links: `[text](help:slug)` or `help:slug#anchor` for other articles, `/settings/playback` for app pages,
  `https://…` for the web. Links to admin-only articles render as plain text for non-admins.
- Keep the anchors in `troubleshooting/why-transcoding.md` and `buffering.md` in step with `web/src/utils/helpLinks.ts`,
  which maps the server's transcode reasons to them (the tests check both). Notes of *Admin → Overview* are quoted in
  `buffering.md` as they are in `shared/src/locales`, and so is the "Starting at 720p" line of "Why": change both together (a test
  compares them).

## Checks

`npm test -w server` (`server/test/help.test.ts`) checks front-matter, sections, `related` slugs, `help:` links and
anchors, placeholders, search ranking and audiences. `npm test -w web` checks that every article parses.

## Contextual help

`<HelpLink slug="subtitles" />` (web) adds a "?" button that opens an article; admin pages pass `help="…"` to
`AdminHeader`. The player's *Stats for nerds* links each "Why" reason to the section that explains it, mostly in *Why is it transcoding?*.

## Diagnostics

**Admin → Activity & logs → Download diagnostics** (`GET /api/v1/admin/diagnostics.zip`, admins only, once per 30 s) bundles
versions, OS/CPU/memory/disks, ffmpeg versions, the last hardware detection report, how fast each device of this server and of
other computers converts films with the last choices of who gets one (no titles), network mode, library counts, scheduled tasks,
settings and the last 5 MB of logs. Settings go through the existing write-only masking and then a key-name redactor (passwords,
keys, tokens, webhook URLs, hashes); URLs keep only scheme and host; log lines lose tokens, API keys, credentials,
`Authorization` headers and Xtream paths, but keep titles of films and names of viewers (who watched what), which the help and
the ZIP's README say. Tables with credentials (users, API keys, live sources, guide sources, linked accounts) are only
counted.
