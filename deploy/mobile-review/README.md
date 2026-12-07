# Vibe review server (test.vibems.uk)

A separate, self-contained Vibe server for App Store and Google Play reviewers, with only openly licensed media: two Blender films, two Kevin MacLeod tracks and a generated test clip. It runs beside your own server on the VPS without touching it. The credits are at https://vibems.uk/credits/.

DNS is done: `test.vibems.uk` points at the VPS (DNS only, not proxied by Cloudflare, so video streams straight from the server).

## Set it up

You need Docker Compose v2, Python 3 and Caddy on the VPS.

1. From the repository root run `sh deploy/mobile-review/start.sh`. It builds this checkout into an isolated container on loopback port 18484, then:
   - generates a 20-second H.264/AAC playback clip;
   - downloads the four openly licensed works and checks each one;
   - makes a poster, a backdrop and a description (with the licence) for each film;
   - creates the Films and Music libraries and scans them;
   - turns off Live TV, recordings, requests and the support link on the demo server (it has no TV tuner or download tools to show);
   - creates three accounts, turns off problem reports for the two viewers, and checks that both can see everything.

   Running it again keeps the passwords and media.
2. Add the `test.vibems.uk` block from `Caddyfile.example` to the VPS's Caddy configuration, then validate and reload it. Caddy gets the certificate itself. If Caddy runs in a container, put it on a shared Docker network with this service and use `review:8484` as the upstream.
3. Keep the review accounts working. Reviewers can delete the account (Apple checks that this works), change its password or turn on two-factor sign-in, which would lock out the next reviewer. Re-running `provision.py` repairs all of that without touching media, so schedule it hourly as the same user (`crontab -e`, with your checkout's path):

   ```
   17 * * * * cd /opt/vibe-review/MediaMax && python3 deploy/mobile-review/provision.py >> ~/.local/state/vibe-mobile-review/provision.log 2>&1
   ```
4. Run `python3 deploy/mobile-review/check-public.py` as the same user. It checks the public certificate, both viewer logins, and a seek-sized byte range on one film and one track.
5. From a phone on mobile data, open the app, enter `https://test.vibems.uk`, sign in as each viewer and play **Big Buck Bunny** and **Carefree**. Try pause, seek and resume.

## Accounts

The passwords are in `~/.local/state/vibe-mobile-review/accounts.json`, under the home directory of the user who ran `start.sh`:

- `iphone-review`: give this one to Apple.
- `android-review`: give this one to Google (and Amazon).
- `review-owner`: the administrator. Don't give it to reviewers.

Put only the matching viewer and `https://test.vibems.uk` in each store's private review notes, and say there that Live TV, recordings and requests are turned off on the demo server because they need the user's own TV tuner and download tools.

## Pause or remove it

To pause, remove the `test.vibems.uk` block from Caddy and run `docker compose -f deploy/mobile-review/compose.yaml stop`. The database, media and passwords are kept. Keep it running while either store is reviewing, including updates.

## Store screenshots

Take them from the real shipping builds signed in to this server, so they only show the openly licensed media:

- iPhone: the device's screenshot buttons, or `xcrun simctl io booted screenshot iphone-library.png` on a simulator.
- Android: `adb shell screencap -p /sdcard/vibe-library.png`, then `adb pull /sdcard/vibe-library.png android-library.png`.

Take the library, film playback and music player, and check each picture for account details and notifications before uploading.
