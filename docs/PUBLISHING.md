# Publishing the Vibe apps

Publisher: an individual (your legal name shows as the developer). Accounts you already have: **Apple Developer** and **Google Play Console**.

| App | Store | Account | Cost | Package | Status |
|---|---|---|---|---|---|
| iPhone / iPad | App Store | Apple Developer ✅ | $99/yr (have) | `apps/mobile` (EAS build) | Ready to build |
| Apple TV | App Store (same listing or separate) | Apple Developer ✅ | included | `apps/mobile` with `EXPO_TV=1` | Ready to build |
| Android phone / tablet | Google Play | Play Console ✅ | paid | `apps/mobile` (EAS build) | Ready to build |
| Android TV / Google TV | Google Play (same app, TV form factor) | Play Console ✅ | included | `apps/mobile` with `EXPO_TV=1` | Ready to build |
| Fire TV | Amazon Appstore | **Amazon Developer (free) — create** | free | Android TV build (same APK/AAB) | Needs account |
| Samsung TV (Tizen) | Samsung Apps TV (Seller Office) | **Samsung Seller Office (free) — apply** | free | `tv/dist/tizen` → `.wgt` | Needs account |
| LG TV (webOS) | LG Content Store (Seller Lounge) | **LG Seller Lounge (free) — apply** | free | `tv/dist/webos` → `.ipk` | Needs account |
| Hisense (VIDAA) | VIDAA Store | **VIDAA partner programme — apply** | free | `tv/dist/vidaa` | In progress |
| Roku | Roku Channel Store | **Roku Developer (free) — create** | free | `apps/roku/dist/Vibe.zip` | In progress |

## Decide before submitting

1. **The name: Vibe** (decided; the product was called MediaMax, then Kinora; both renames were done before any
   store release, while renaming was free). The store identifiers below keep the `kinora` family for compatibility. Store listings use **"Vibe"**; if a store reports a clash, use a descriptive
   store name such as **"Vibe – Home Media Server"** and keep "Vibe" under the icon. Before submitting, search each
   store for "Vibe" and check the live trade-mark registers (USPTO TSDR, UK IPO, EUIPO) in classes 9 (software) and
   41 (entertainment).
2. **App identifiers** (permanent once published), all from one family:

   | Where | Identifier | Set in |
   |---|---|---|
   | iOS / iPadOS bundle id, Android package | `uk.burdujeni82.kinora` | `apps/mobile/branding/defaults.json` (single source of truth) |
   | Apple TV, Android TV / Google TV, Fire TV | `uk.burdujeni82.kinora` (same record / listing as the phone app) | same file (`EXPO_TV=1` builds) |
   | URL scheme | `kinora://` (primary) and `mediamax://` (still registered) | same file (`scheme`, `legacySchemes`) |
   | LG webOS app id | `uk.burdujeni82.kinora` | `tv/webos/appinfo.json` |
   | Samsung Tizen | widget `http://burdujeni82.uk/kinora`, application `KinoraTV01.Kinora` | `tv/tizen/config.xml` |
   | Hisense VIDAA | `uk.burdujeni82.kinora.vidaa` | `tv/vidaa/app.json` |
   | Roku | channel "Vibe", package `apps/roku/dist/Vibe.zip` | `apps/roku/manifest` |

   Apple and Google tie the id to the listing for good, so don't change these after the first upload. A white-label
   build gets its own ids (`npm run brand -- <server> <brand> --bundle-id com.example.media`).
3. **A privacy policy URL.** Every store requires one: `https://vibems.uk/privacy/` (source in `website/`).
4. **A support URL and contact email** (shown publicly): `https://vibems.uk/support/` and `support@vibems.uk`.
   Marketing / website URL: `https://vibems.uk/`. See [`website/README.md`](../website/README.md) for hosting and email setup.

## Store art

Rendered from the brand sources by `node scripts/brand-export.mjs` into [`branding/vibe/png/store/`](../branding/vibe/png/store/):
App Store icon (1024, opaque), Play icon (512), Play feature graphic (1024×500), Android TV banner (1280×720), Fire TV
background (1920×1080), Samsung/LG icon (512) and Roku channel poster (540×405). The in-app icons, Apple TV layers and
top shelf, Roku focus icons and splash screens are written straight into each app (see
[`branding/vibe/README.md`](../branding/vibe/README.md)).

## What every store review needs

Vibe is a client for a server the user runs, so reviewers can't test it without one. Prepare once, reuse everywhere:

- **A demo server** reachable from the internet over HTTPS, with **legal, freely redistributable content only** (public-domain films, Creative Commons shorts such as Blender Open Movies) and Live TV turned off, since there are no openly licensed channels to show on it.
- **A reviewer account** on it (username + password), no 2FA, plus a link code flow that works.
- **Review notes** explaining: the app connects to the user's own Vibe server; enter `https://test.vibems.uk` and the credentials; content on the demo server is openly licensed (credits at https://vibems.uk/credits/).
- **Listing wording**: describe the app as a client for the user's own media server. It doesn't provide content; users play their own media. Listings and screenshots show the openly licensed demo library and don't name third-party TV services or channel providers.
- **Screenshots** from the demo server (no copyrighted posters). The screenshot pipeline (`npm run screenshots`) already builds a fictional demo library; it can render store sizes.

### The demo server for reviewers

`deploy/mobile-review/` sets one up at `https://test.vibems.uk` with one command (see its README): an isolated container
beside your own server with openly licensed films and music, one viewer account per store, and the settings below.
DNS for `test.vibems.uk` is in place. What it is configured with:

- **Content:** public-domain and Creative Commons films and music only (Blender Open Movies, Internet Archive
  public-domain films, Kevin MacLeod's music from incompetech.com), with their own posters and NFO files so titles, descriptions and artwork
  come from the files rather than from online metadata. No posters of commercial films, anywhere.
- **Reviewer accounts:** normal users, **not administrators**, with no 2FA and no PIN: `iphone-review` for Apple and
  `android-review` for Google and Amazon. Put the matching username and password in each store's review notes.
- **Features off:** Live TV and DVR, external sources / source plugins, requests, problem reports (`reportIssues`),
  Discover (it lists titles from TMDB that aren't on the server), and the support link in Branding (`supportUrl`).
- **Help Centre:** articles are shown according to the server's feature flags, so with Live TV off its articles are
  hidden automatically. Nothing needs to be removed from the server's copy of the help.
- **Self-repair:** the provisioning step runs every hour. It re-applies the settings above and recreates either review
  account if it is missing, with the same password. Apple's reviewers may test **Delete my account**; the next hourly
  run brings the account back, so the credentials in the review notes keep working.
- **HTTPS** with a real certificate, on `test.vibems.uk` (Caddy in front, as in `deploy/mobile-review/Caddyfile.example`).

What store builds include and leave out (`EXPO_PUBLIC_VIBE_STORE=1`, set by every store profile in `eas.json`; see
`apps/mobile/src/storeBuild.ts`): store builds play from the user's own server and include tuner and receiver Live TV
sources. They leave out the in-app APK updater (stores update apps themselves), source plugins and external sources,
adding provider accounts or playlists as Live TV sources in Admin, and the Android Auto service unless
`KINORA_ANDROID_AUTO=1`. Sources an administrator already added keep working, and the web app manages them.

### Review notes (paste into each store, edit the address and account)

> Vibe is a client for a media server the user runs at home. It doesn't provide any content:
> users play their own videos, music and photos from their own server.
> To review: on first launch enter `https://test.vibems.uk`, then sign in as `iphone-review` (App Store) or
> `android-review` (Google Play, Amazon) / `<password>`. The demo server only holds openly licensed media; credits and
> licences: https://vibems.uk/credits/
> Users connect to their server on their home network, which commonly uses plain http on local addresses; that is
> why the app allows local networking (NSAllowsLocalNetworking). Everything else uses HTTPS.
> Accounts are created by the server's owner or through an invite link from them. Users can delete their account in
> the app: Settings → Account security → Delete my account.
> Comments on requests and problem reports are private messages between a user and their server's administrators;
> no content is shared between users of different servers or with the public.

## Apple (App Store: iPhone, iPad, Apple TV)

1. In App Store Connect create the app with your final name and bundle id. Category: *Entertainment*. Age rating questionnaire: unrestricted web access = No; user-generated content = No.
2. **App Privacy** ("nutrition label"). The app sends what it needs to the user's own server, which you don't
   operate, so that isn't "collected". But the iPhone/iPad app includes the **Google Cast SDK**, which sends Google
   anonymous usage statistics about Cast device interactions
   ([Google's disclosure](https://developers.google.com/cast/docs/android_sender/data_disclosure)). Answer:
   *Data Not Linked to You* → **Usage Data → Product Interaction**, purpose **Analytics**, not used for tracking.
   Apple TV builds have no Cast SDK. (If crash reporting or analytics is ever added, update this and
   `website/_src/pages/privacy.html`.)
3. **Export compliance**: already declared (`ITSAppUsesNonExemptEncryption: false`, HTTPS only).
4. **App Transport Security**: the app allows plain HTTP only on the local network (`NSAllowsLocalNetworking`; there is no `NSAllowsArbitraryLoads`), so a server reached over the internet must use HTTPS. The review notes above explain why. Jellyfin, Plex and Infuse are accepted on the same basis.
5. **CarPlay** is off in builds until Apple grants the CarPlay audio entitlement: request it at
   developer.apple.com/contact/carplay, add it to the App ID, then build with `KINORA_CARPLAY=1` (or `"carplay": true`
   in the brand file). A build that asks for the entitlement without the grant can't be signed for the App Store.
6. Build and submit with EAS (from `apps/mobile`):
   ```bash
   npx eas-cli build --profile ios --platform ios
   ```
   ```bash
   npx eas-cli submit --platform ios --latest
   ```
   Apple TV: build with `EXPO_TV=1` and add the tvOS platform to the same App Store record.
7. Ship to **TestFlight** first (up to 10,000 testers by link) so your users can try it while the public review runs.

## Google Play (phone, tablet, Android TV)

1. Personal developer accounts created after Nov 2023 must run a **closed test with at least 12 testers for 14 consecutive days** before production access. Start this immediately with your own users — it's the longest step.
2. Create the app and complete:
   - **Data safety.** Data collected: **App activity → App interactions**, by the Google Cast SDK
     ([Google's disclosure](https://developers.google.com/cast/docs/android_sender/data_disclosure)): not shared,
     encrypted in transit, required (can't be turned off), purpose **Analytics**, processed anonymously; users can't
     request deletion of it (Google keeps it briefly, then aggregates it). Nothing else is collected: what the app
     sends to the user's own server isn't collected by you. **Account deletion:** the app lets people create accounts
     through invite links, so give `https://vibems.uk/support/#delete-account` as the web deletion link and say
     accounts are deleted in the app under Settings → Account security → Delete my account.
   - **Foreground service** declaration: `FOREGROUND_SERVICE_MEDIA_PLAYBACK`, for playing music, audiobooks and
     podcasts with the screen off. Upload a short video showing music continuing on the lock screen.
   - **Content rating** (IARC questionnaire): no user-generated content shared between users; no unrestricted web access.
   - **Target audience:** 13 and over (kids profiles are parental controls, not a children's app). Don't put kids
     profiles in the screenshots.
   - **App access:** the demo server and reviewer account.
   - **Android Auto:** store builds leave it out. To ship it, build with `KINORA_ANDROID_AUTO=1`, then opt in under
     Advanced settings → Form factors → Android Auto and pass the car app quality review.
3. Build and upload:
   ```bash
   npx eas-cli build --profile android --platform android
   ```
   ```bash
   npx eas-cli submit --platform android --latest
   ```
4. **Android TV**: in Play Console → Advanced settings → Form factors, add Android TV. It needs a TV banner (1280×720: `branding/vibe/png/store/android-tv-banner-1280x720.png`), TV screenshots, and passes a separate TV quality review (D-pad navigation everywhere, no touch-only screens).

## Amazon Appstore (Fire TV)

Free account at developer.amazon.com. Upload the Android TV build (same AAB/APK), mark Fire TV devices as supported, add Fire TV screenshots (1920×1080) and the demo server details. Review is usually a few days.

## Samsung (Tizen)

Apply at seller.samsungapps.com as an individual seller (TV apps from individuals are accepted, but approval of the seller account can take a couple of weeks). Then: create a Samsung certificate in Tizen Studio, package `tv/dist/tizen` (see `tv/README.md`), and submit the `.wgt` with the demo server details. Samsung tests on real TVs, including D-pad, Back key and app exit behaviour.

## LG (webOS)

Register at seller.lgappstv.com. Package `tv/dist/webos` with `ares-package`, submit the `.ipk`. Expect pre-checks (icon sizes, app id format) and a functional review on a TV.

## Hisense (VIDAA)

VIDAA publishes third-party apps through its partner programme; apply via the VIDAA developer/partner site. See `tv/README.md` (VIDAA section) for packaging and test steps.

## Roku

Free account at developer.roku.com. Enable developer mode on a Roku, sideload `apps/roku/dist/Vibe.zip` to test, then package it on the device (Roku signs packages on-device) and publish as a **public** channel, or as a **beta/non-certified** channel shared by access code if you only want your own users (no certification needed, up to 20 testers, expires after 120 days).

## Packages on GitHub releases

The iPhone / iPad and Apple TV apps are distributed only through the App Store; releases don't attach an iOS build.
Every tagged release can carry these packages for devices without a store listing yet:

- **Android phones and Android TV / Fire TV** (`vibe-android-phone-<v>.apk`, `vibe-android-tv-<v>.apk`). Installed apps
  check `GET /apps/latest` on their Vibe server and offer **Settings → About → Update** (stable or beta channel per
  device); Android's own installer takes over. Only attached when the repository has a stable signing key, because an
  APK signed with CI's throwaway debug key could never update an installed app. Add these repository secrets once:
  `ANDROID_KEYSTORE_BASE64` (`base64 -w0 release.keystore`), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`,
  `ANDROID_KEY_PASSWORD`. Keep the keystore safe: losing it means users must uninstall to update.
  Store builds (Google Play / Amazon) are built with `EXPO_PUBLIC_VIBE_STORE=1` and never show the in-app update.
- **LG webOS (developer mode)**: `vibe-webos-<v>.ipk` and `vibe-webos.manifest.json`, the Homebrew Channel package
  manifest. Install with `ares-install`, or list the manifest URL in a Homebrew Channel repository.

## Suggested order

1. Today: fix the name and identifiers, host the privacy policy, set up the demo server with public-domain content.
2. Apple TestFlight + Google Play closed test (starts the 14-day clock) — your users can use both while reviews run.
3. Apply for Amazon, Samsung, LG, VIDAA and Roku accounts in parallel (approvals take days to weeks).
4. Public App Store + Play submissions once TestFlight feedback is in; then Fire TV, then the TV stores as accounts are approved.

## What I can do for you vs. what only you can do

- **I can:** set the name/identifiers in code, generate store icons, banners and screenshots at every required size, write listing text and review notes, prepare the privacy policy, build the packages, set up the EAS config, and walk you through each submission screen.
- **Only you can:** create and pay for accounts, verify your identity, accept store agreements, sign packages with certificates tied to your account, press Submit, and answer reviewer messages.
