# Auto on a server that is a little too slow

Follows part 4 of `2026-12-22-smoother-conversions-design.md`. Approved by the owner on 2026-12-25: ideas (a) and (c), without (b).

## What it is for

A converter that is a little slower than the film: a film in Auto should stop less often, and the next films like it should
begin at what the server manages. Auto is what older accounts have, and everybody who picks it. New accounts begin with
Original (docs/decisions.md, 2026-12-06).

Today the web app sees an almost empty buffer after 18 to 22 s and takes the connection for slow. It throws away what it has,
which is where up to 10 s of standstill come from, goes back up after 50 s, and down again. The server has seen 8 s of film by
then and learns nothing.

## What was tried

In Chromium, converter at 0.9 times the film's speed, first two minutes of the first film, one run each, with (b) and (c)
put on 1.0.58 from outside:

| | A faster setting is left | None is left | Next film |
|---|---|---|---|
| 1.0.58 | 4 stops, 6.9 s | 4 stops, 14.4 s | the same again when nothing was learned |
| (a) learn from the size that the player leaves | the same | the same | begins at what the server manages |
| (b) the faster setting sooner | 2 stops, 0.8 s | the same | the same |
| (c) the app knows that the converter is slow | 3 stops, 1.2 s | 3 stops, 1.2 s | the same short stops when nothing was learned |

(b) fails at other speeds: 13.4 s of standstill in the first minute at 0.8 times, 5.2 s at 0.95 times, where the app that waits
had 1.9 s (at 0.8 times). Chosen: (a) and (c). Each covers what the other can't: (c) the first film in the web app, (a) the next
films, and those on phones and TVs.

## How it works

1. **The server says how its converter is doing**, in a header of each part of a film in Auto (`X-Kinora-Converter`):
   - `helping`: slower than the film, and the faster setting is still to come in this film, or has only just come.
   - `slow`: slower than the film, and nothing is left that would make it faster at this size. Never for a film from an address
     or on a worker: there it can be a connection that is slow, and a smaller picture wouldn't help.
   - `free`: nothing it knows speaks against the next larger size.
   - no header: nothing to say. An older app doesn't read it, and an older server doesn't send it: all is as before then.

   Slower than the film means: at least 8 s of film measured, two parts that took longer than they play, and at least 0.3 s
   behind. (Changed while building, from half a second: at 0.95 times the film's speed the app left 0.8 s before the server knew,
   and stood still for 9 s.) And no more than one finished part lies ahead of the player: with more it doesn't wait for the converter.
2. **The app waits for help.** When its rule for an almost empty buffer would go down and the server is helping, it keeps the size,
   for 20 s at most.
3. **The app goes down gently.** With `slow` the same rule goes down one size after the part that is on its way, and nothing that is
   loaded is thrown away. From then on it goes back up only with the word `free` for the size it is at. What needs no
   conversion (the original, the main file) isn't held back by that.
   A part that is coming in slowly, or an estimate that is too low for the size, means a slow connection: that goes as before.
4. **The server learns from a size that is left.** The player goes to a smaller size, had less than 10 s in hand just before (or nobody
   knows how much), no more than one finished part lay ahead of it, and the converter was slower than the film, by half a second or
   more, which is as exact as parts are timed: the next films begin with the faster setting if that was still to come,
   else one step smaller, once the file is known to be read fast enough. Films from an address, films on workers and films with
   settings that have changed since teach nothing, as before.
5. **`free` follows what the next films would get** (`SpeedMemory`): after 300 s of film at 2.5 times its speed in the smaller size the larger one
   may be tried again, in this film as in the next ones. In this film that also holds when the next ones only learn the faster setting.
6. **The message in the app names the server** when that is the reason.

## Limits

- The app decides: the server only says what it knows. A quality picked by hand is untouched.
- One film alone that keeps up never gets `helping` or `slow`, so nothing changes for it.
- After a slowdown that passes, Auto stays at the smaller size for at least 5 minutes of film. (1.0.58 tries again after about 50 s.)
- Phones and TVs choose the size by themselves: they gain with the next films only. Not measured here.
