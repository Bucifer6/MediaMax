# Vibe mobile launch and review server

On the VPS, use a checkout of this revision with Docker Compose v2, Python 3 and an existing HTTPS reverse proxy.

1. From the repository root run `sh deploy/mobile-review/start.sh`. It builds this checkout, starts an isolated service on loopback port 18484, generates a 20-second H.264/AAC playback test, downloads the two open films and two licensed recordings, scans separate film and music libraries, and verifies visibility for both viewers. Re-running retains passwords and media.
2. Use `python3 website/build.py /srv/vibems-site` to assemble the public site in a dedicated directory readable by the web server.
3. Point the DNS A records for `vibems.uk` and `test.vibems.uk` to the VPS. Configure AAAA only for a working IPv6 address on that server. After provisioning succeeds, add the two virtual hosts from Caddyfile.example to the existing proxy and validate and reload its configuration. The example assumes Caddy runs on the host. For containerised Caddy, mount the static directory read-only and use a shared Docker network with the review service as upstream on port 8484.
4. From a mobile network, load the website, open the test server, sign in with each platform's assigned viewer and play **Big Buck Bunny** and **Carefree**. Exercise pause, seek and resume in each native build.
5. The account details are in `~/.local/state/vibe-mobile-review/accounts.json` under the provisioning user's home directory. Supply only the matching viewer entry and `https://test.vibems.uk` in each private review submission. The review-owner account is for server administration.

To suspend testing, remove the test virtual host and run `docker compose -f deploy/mobile-review/compose.yaml stop`. This preserves the database, media and credentials.

In both stores' private review notes, link to `https://vibems.uk/#credits` for the rights-holder pages and licences. Keep the credits accessible for the lifetime of the demo. Check playback over mobile data and retain the original film end credits and audio tags when creating review material. Public store screenshots should show cleared artwork and the actual mobile build.

After enabling HTTPS, run `python3 deploy/mobile-review/check-public.py` as the provisioning user. This reads only the viewer credentials for requests, validates the public certificate and checks a seek-sized byte range on one film and one track. A successful API check still needs a native playback test over mobile data.

For store screenshots, open the actual shipping iPhone build and Android build against the review library. On iPhone use the device screenshot controls, or on a Mac with the corresponding simulator build use `xcrun simctl io booted screenshot iphone-library.png`. On a connected Android test device use `adb shell screencap -p /sdcard/vibe-library.png` followed by `adb pull /sdcard/vibe-library.png android-library.png`. Repeat for film playback and the music player, using a distinct filename for each view. Inspect each image for correct artwork, account details and notifications before upload.
