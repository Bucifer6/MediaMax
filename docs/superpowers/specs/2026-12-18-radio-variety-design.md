# Radio that stays fresh and stays in style: design

Status: approved by the owner on 2026-12-18. It was approved as the "If I were designing this myself" proposal.

## Intent

The owner heard the old phone DJ "cycling through the exact same songs in the exact same order" while also "varying wildly in what kinds of songs it played". The phone DJ is gone, but its causes partly survive in Radio and in the web DJ. Radio (phone, TV and web) should feel like a good station: different each time you start it, but recognisably the same vibe for as long as it plays. The owner also wants to see how much of the library has been analysed.

Evidence comes from a code audit of `server/src/services/dj/mix.ts` and related files on 2026-12-18:
- Radio never reads the listener's play history, and nothing carries over between sessions.
- Picks are the single best-scoring song plus a ±0.04 tie-break, so the same seed gives mostly the same songs.
- Genre radios have no anchor (`mix.ts:560`). Mood, beat and decade radios have none for their first batch, so they drift.
- With the `'steady'` energy curve, energy re-centres on the last song at every top-up (`mix.ts:952`).
- Seedless web DJ mixes and "Anything" sets on older phone builds use explore mode, which draws random songs with no style profile (`mix.ts:988-1011`).
- The clients send only the last 200 played ids, so after about 200 songs a radio offers its first songs again and runs dry.
- The phone stopped sending skip feedback when the DJ was removed.
- The analysis coverage count shows only on the web DJ page, only while below 100 %, and counts failed analyses as done.

## Goals

1. **Recent memory.** Songs this listener played in the last **7 days** are kept out of Radio. Older plays are not kept out, but count against a song more the more recently it was heard. If excluding recent songs leaves too little to play, they come back, least recently played first.
2. **Variety.** Radio picks at random among the **10–15 best-fitting** candidates, weighted towards the better ones, instead of always taking the single best. The same radio started twice takes a different path. The style ladder (same genre, then the genre family, then related genres, then anything) stays.
3. **A home for every radio.** Genre, mood, beat and decade radios anchor on their first few songs (1–3). They keep the starting energy for the whole session, so `'steady'` stops re-centring on each top-up. Seeded radios keep their seed anchor as today.
4. **Old DJ "Anything" mixes.** These are seedless `mode: 'mix'` requests, with or without favourites, from the web DJ and from older phone builds. They get the same style anchor and variety instead of random draws or a greedy chain.
5. **Long sessions.** Phone and web send up to **2,000** played ids, so a long session doesn't run dry.
6. **Skips.** The phone reports early skips during Radio to `/dj/feedback` again, as the web does.
7. **Admin.** These show permanently on the web admin page:
   - "Analysed X of Y (Z failed)" for per-track analysis, with failed analyses no longer counted as analysed;
   - "Sound measured X of Y" for sound vectors.
8. **Fresh libraries.** New songs are analysed right after a library scan adds music, instead of waiting up to 6 hours for the next scheduled run.

## Non-goals

- No change to Made for You. It is the same all day on purpose.
- No change to mix-mode transitions, rendering or the web DJ's sound.
- No new recommendation model, and no change to how sound or analysis is measured.
- No phone UI for analysis coverage. Admin visibility is web only.

## Anti-goals

These would make the work a failure even if it technically works:
- A radio that stops early, or stops on a small library, because recent memory excluded too much.
- Variety that breaks style: random picks must stay within the same style ladder step a best-pick would have used.
- Older apps breaking. The server must keep accepting today's requests, including a 200-id history and no new fields.
- Slower Radio starts. Reading play history must be one indexed query per request (`play_history_user` on `(user_id, started_at)`).

## Constraints

- **Server, then clients.** Goals 1–4 and 7–8 are server-side, so they fix phone, TV, web and old app builds at once.
- **New shared request or response fields are optional.** Examples are the resolved energy target and the anchor. Types are generated from `shared/src/types.ts` by `scripts/sync-types.mjs`.
- **No new or removed locale strings for the apps.** New admin labels on the web need strings in `shared/src/locales`, added to every locale file the repo keeps, as the repo does for other strings.
- **Tests.**
  - Server behaviour is tested with the existing server test setup (`server/test/*.test.ts`, temp database).
  - Randomness is injectable, as `buildMix` already takes a `random`, so tests are deterministic.
- **Phone app changes go on the phone-player branch.** The phone-app parts (goals 5 and 6) touch `apps/mobile` code that the unmerged phone-player branch (`claude/phone-music-player`, Bucifer6/MediaMax#222) rewrites. They go on that branch, not this one, so the two don't conflict. The server and web parts go on `claude/radio-variety`, off main.

## Approaches considered

1. **Server-side memory and selection (picked).** Radio reads `play_history` and skip feedback on the server, samples among the top candidates, and resolves an anchor and energy target that top-ups carry. It fixes every client, including old ones, in one place. It costs one more query per request.
2. **Client-side memory.** Each app would keep its own played list and send it as `history`. Rejected: per-device, lost on reinstall, does nothing for old builds or the web, and makes requests large.
3. **Shuffle the final list.** Keep best-pick selection and shuffle the batch. Rejected: the same songs still come back every session, and shuffling breaks the smooth energy and style flow inside a batch.

## Decided

- Recent-memory window: 7 days, excluded. Older plays get a recency-weighted penalty.
- Fallback when the pool runs out: recent songs come back, least recently played first, before the ladder widens to "anything".
- Variety: weighted random among the top 10–15.
- Anchors: the first 1–3 songs for seedless radios. The starting energy is held for the session.
- Explore mode gets the same anchor and variety treatment.
- Client history: up to 2,000 ids.
- Phone skips: reported again.
- Admin counts: on the web admin page, permanently.
- Analysis: runs after a scan that adds music.

## Left to the builder

These are the builder's calls; record each one in the plan:
- the exact penalty curve for older plays and its weight against style;
- the sampling temperature;
- the anchor size within 1–3;
- how the resolved anchor and energy target travel in the request and response;
- what counts as "too little to play";
- what counts as an early skip on the phone (follow the web's rule);
- where on the admin page the counts sit;
- how a scan triggers analysis (follow the task system).

## Verification

- Server tests cover:
  - recent songs excluded, and the fallback order;
  - two radios from the same seed differ while staying in the same ladder step;
  - a genre radio's later picks stay close to its start;
  - energy held across top-ups;
  - a 2,000-id history accepted;
  - a 200-id request from an old client still works;
  - coverage counts excluding failures;
  - analysis queued after a scan.
- Web and app tests cover the history length and the phone skip report.
- The owner listens: start the same radio on two days and hear a different but similar set.
