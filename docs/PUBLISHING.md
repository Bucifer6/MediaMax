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
3. Enter `https://vibems.uk/privacy/` for privacy and `https://vibems.uk/#help` for support after verifying both load without sign-in. The support page routes software issues to GitHub. Use `support@vibems.uk` as the public support email. Verify delivery before submitting the listing.

## Store art

Rendered from the brand sources by `node scripts/brand-export.mjs` into [`branding/vibe/png/store/`](../branding/vibe/png/store/):
App Store icon (1024, opaque), Play icon (512), Play feature graphic (1024×500), Android TV banner (1280×720), Fire TV
background (1920×1080), Samsung/LG icon (512) and Roku channel poster (540×405). The in-app icons, Apple TV layers and
top shelf, Roku focus icons and splash screens are written straight into each app (see
[`branding/vibe/README.md`](../branding/vibe/README.md)).

## What every store review needs

**Public listing copy.** Vibe is a personal media player for your Vibe server. Browse your film and music libraries, stream to your phone and resume playback where you left off. Connect to a server you run or one whose owner has given you access.

**Private review notes.** Enter https://test.vibems.uk and use the credentials supplied in the store's private app-access fields. Open Review films and play Big Buck Bunny, then open Review music and play Carefree. The developer operates this evaluation server. The rights holders and Creative Commons licences are listed at https://vibems.uk/#credits.

Use iphone-review for Apple and android-review for Google. Obtain each password from the deployed instance. Run the public playback check documented in deploy/mobile-review/README.md before submitting, then exercise sign-in, seek and resume in each actual store build over mobile data. Explain any additional advertised features and provide access to evaluate them. Describe IPTV as an operator-configured source if included in the listing. Keep claims about offline copies specific to authorised media.

Capture separate iPhone and Android screenshots from their actual release builds: library, film playback and music playback. Use the cleared evaluation titles and original in-app artwork. Exclude credentials, account settings and personal data. Existing web gallery images are for the website. See the capture commands in the deployment guide.

## Apple (App Store: iPhone, iPad, Apple TV)

1. In App Store Connect create the app with your final name and bundle id. Category: *Entertainment*. Answer the age-rating questionnaire for the actual build and accessible features.
2. **App Privacy.** Review the hosted evaluation server and all included SDKs. Assess account and device identifiers, playback interactions, optional profile images and any diagnostics under Apple's definitions. Set purposes and account linkage for each applicable type. Confirm the answers against the signed build and enabled integrations.
3. **Export compliance**: already declared (`ITSAppUsesNonExemptEncryption: false`, check the encryption declaration for the signed build).
4. **App Transport Security**: the app allows plain-HTTP connections for home servers on the LAN. In review notes say: "Users connect to self-hosted media servers on their home network, which commonly use http:// on local addresses."
5. Build and submit with EAS (from `apps/mobile`):
   ```bash
   npx eas-cli build --profile ios --platform ios
   ```
   ```bash
   npx eas-cli submit --platform ios --latest
   ```
   Apple TV: build with `EXPO_TV=1` and add the tvOS platform to the same App Store record.
6. Ship to **TestFlight** first (up to 10,000 testers by link) so your users can try it while the public review runs.

## Google Play (phone, tablet, Android TV)

1. Personal developer accounts created after Nov 2023 must run a **closed test with at least 12 testers for 14 consecutive days** before production access. Start this immediately with your own users — it's the longest step.
2. Create the app, complete the **Data safety** form using the same data-flow inventory, including the developer-operated test server and third-party SDKs. Assess collection, sharing, purposes, optionality, deletion and encryption in transit, including supported HTTP connections. Complete the content rating (IARC questionnaire), target audience (not for children), and "App access" with the demo server + reviewer account.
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

## Sideloading outside the stores (GitHub releases)

Every tagged release can carry apps for people who don't use a store:

- **Android phones and Android TV / Fire TV** (`vibe-android-phone-<v>.apk`, `vibe-android-tv-<v>.apk`). Installed apps
  check `GET /apps/latest` on their Vibe server and offer **Settings → About → Update** (stable or beta channel per
  device); Android's own installer takes over. Only attached when the repository has a stable signing key, because an
  APK signed with CI's throwaway debug key could never update an installed app. Add these repository secrets once:
  `ANDROID_KEYSTORE_BASE64` (`base64 -w0 release.keystore`), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`,
  `ANDROID_KEY_PASSWORD`. Keep the keystore safe: losing it means users must uninstall to update.
  Store builds (Google Play / Amazon) are built with `EXPO_PUBLIC_VIBE_STORE=1` and never show the in-app update.
- **iPhone / iPad via AltStore or SideStore**: `vibe-ios-<v>.ipa` is unsigned (AltStore / SideStore sign it on the
  device with the viewer's own Apple ID) and `vibe-altstore.json` is the source to add in AltStore / SideStore
  (`https://github.com/<owner>/<repo>/releases/latest/download/vibe-altstore.json`).
- **LG webOS (developer mode)**: `vibe-webos-<v>.ipk` and `vibe-webos.manifest.json`, the Homebrew Channel package
  manifest. Install with `ares-install`, or list the manifest URL in a Homebrew Channel repository.

## Suggested order

1. Today: fix the name and identifiers, host the privacy policy, set up the demo server with the credited evaluation catalogue.
2. Apple TestFlight + Google Play closed test (starts the 14-day clock) — your users can use both while reviews run.
3. Apply for Amazon, Samsung, LG, VIDAA and Roku accounts in parallel (approvals take days to weeks).
4. Public App Store + Play submissions once TestFlight feedback is in; then Fire TV, then the TV stores as accounts are approved.

## What I can do for you vs. what only you can do

- **I can:** set the name/identifiers in code, generate store icons, banners and screenshots at every required size, write listing text and review notes, prepare the privacy policy, build the packages, set up the EAS config, and walk you through each submission screen.
- **Only you can:** create and pay for accounts, verify your identity, accept store agreements, sign packages with certificates tied to your account, press Submit, and answer reviewer messages.
