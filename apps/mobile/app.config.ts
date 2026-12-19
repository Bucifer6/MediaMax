/// <reference types="node" />
/**
 * Dynamic Expo config for the Vibe white-label apps.
 *
 * Everything visual inside the app (name shown on screens, logos, colours, fonts,
 * layout, home rows, feature toggles) is fetched from the server at runtime.
 * Only what the OS needs *before* the app starts — app name under the icon,
 * bundle id, icon, splash and TV banners — is baked in at build time. Those come
 * from an optional brand folder produced by `npm run brand -- <serverUrl>`:
 *
 *   branding/<brand>/brand.json   (written by scripts/brand.mjs)
 *   branding/<brand>/icon.png     (1024x1024)
 *   branding/<brand>/splash.png
 *
 * Select a brand with KINORA_BRAND=<brand> (or the original MEDIAMAX_BRAND). TV builds are selected with
 * EXPO_TV=1 (read by @react-native-tvos/config-tv).
 *
 * The stock app's name, URL scheme and store identifiers live in branding/defaults.json (the single source of
 * truth); a brand's brand.json overrides them field by field.
 */
import type { ConfigContext, ExpoConfig } from 'expo/config';
import fs from 'node:fs';
import path from 'node:path';

interface BrandFile {
  appName?: string;
  slug?: string;
  scheme?: string;
  bundleId?: string;
  androidPackage?: string;
  /** Baked-in server; when set with lockServer the connect screen is skipped. */
  serverUrl?: string | null;
  lockServer?: boolean;
  splashBackgroundColor?: string;
  primaryColor?: string;
  version?: string;
  /**
   * iOS: Siri "Play … in Vibe" (INPlayMediaIntent + com.apple.developer.siri entitlement).
   * Needs the Siri capability on the App ID; also enabled by KINORA_SIRI=1 (or MEDIAMAX_SIRI=1). See README › Siri.
   */
  siri?: boolean;
  /**
   * iOS: CarPlay (com.apple.developer.carplay-audio entitlement and the CarPlay scene). Off unless set: Apple must
   * grant the CarPlay audio entitlement to the team first, and a build that asks for it without the grant can't be
   * signed for TestFlight or the App Store. KINORA_CARPLAY=1 / =0 overrides it. The stock Vibe app has it on
   * (branding/defaults.json "carplay"). See README › CarPlay & Android Auto.
   */
  carplay?: boolean;
  /**
   * Android: Android Auto (the car media service and automotive_app_desc). On for sideloaded builds; off for store
   * builds (EXPO_PUBLIC_VIBE_STORE=1) unless set, because Google Play then requires the Android Auto opt-in and a
   * car-quality review. KINORA_ANDROID_AUTO=1 / =0 overrides both.
   */
  androidAuto?: boolean;
  /** The app's privacy policy and support pages, linked from the connect screen and Settings › About. A white-label
   *  build links only to its own: the defaults (vibems.uk) are for the Vibe app. */
  privacyUrl?: string;
  supportUrl?: string;
  /** Credits and open-source licences (TMDB attribution included), linked from Settings › About. */
  creditsUrl?: string;
}

interface Defaults {
  appName: string;
  slug: string;
  scheme: string;
  legacySchemes: string[];
  bundleId: string;
  androidPackage: string;
  privacyUrl: string;
  supportUrl: string;
  creditsUrl: string;
  /** The stock app's CarPlay: on once Apple granted the CarPlay audio entitlement for its bundle id (not inherited by brands). */
  carplay?: boolean;
}
const DEFAULTS = JSON.parse(fs.readFileSync(path.join(__dirname, 'branding', 'defaults.json'), 'utf8')) as Defaults;
const PKG = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8')) as { version?: string };

/** KINORA_<name> wins over the original MEDIAMAX_<name>. */
const env = (name: string): string | undefined => process.env[`KINORA_${name}`] ?? process.env[`MEDIAMAX_${name}`];

const isTV = process.env.EXPO_TV === '1' || process.env.EXPO_TV === 'true';
/** Fire TV builds (EXPO_FIRETV=1 when generating the native project for the Amazon Appstore). */
const isFireTV = process.env.EXPO_FIRETV === '1' || process.env.EXPO_FIRETV === 'true';
/** App Store / Google Play / Amazon builds: every build except the sideloaded ones (see src/storeBuild.ts). */
const storeBuild = process.env.EXPO_PUBLIC_VIBE_STORE === '1' || process.env.EXPO_PUBLIC_VIBE_SIDELOAD !== '1';
const brandName = env('BRAND');
const brandDir = brandName ? path.join(__dirname, 'branding', brandName) : null;

function readBrand(): BrandFile {
  if (!brandDir) return {};
  const file = path.join(brandDir, 'brand.json');
  if (!fs.existsSync(file)) {
    throw new Error(`KINORA_BRAND=${brandName} but ${file} does not exist. Run: npm run brand -- <serverUrl> ${brandName}`);
  }
  return JSON.parse(fs.readFileSync(file, 'utf8')) as BrandFile;
}

/** Use the brand's asset if present, else the stock Vibe asset. */
function asset(name: string, fallback: string): string {
  if (brandDir) {
    const p = path.join(brandDir, name);
    if (fs.existsSync(p)) return `./branding/${brandName}/${name}`;
  }
  return fallback;
}

/**
 * TV artwork: the brand folder's file, else (stock Vibe builds only) the Vibe artwork in
 * assets/tv, rendered by scripts/brand-export.mjs. A white-label build never falls back to Vibe
 * TV artwork; without its own it gets the platform defaults derived from its icon.
 */
function optionalAsset(name: string): string | undefined {
  if (brandDir) return fs.existsSync(path.join(brandDir, name)) ? `./branding/${brandName}/${name}` : undefined;
  const stock = path.join(__dirname, 'assets', 'tv', name);
  if (fs.existsSync(stock)) return `./assets/tv/${name}`;
  return undefined;
}

/** Apple TV icon layers (front = mark, back = background) for the focus parallax, when available. */
function appleTVLayers(size: string): { front: string; back: string } | undefined {
  const front = optionalAsset(`appletv-icon-front-${size}.png`);
  const back = optionalAsset(`appletv-icon-back-${size}.png`);
  return front && back ? { front, back } : undefined;
}

/** The release's version (VIBE_APP_VERSION, e.g. "0.8.0" or "0.8.0-beta.2"), or none outside release builds. */
const releaseVersion = (process.env.VIBE_APP_VERSION || '').replace(/^v/i, '') || undefined;
/** App version shown by the OS: three numbers (iOS requires it); betas are told apart by the version / build code. */
const appVersion = releaseVersion?.match(/^\d+\.\d+\.\d+/)?.[0];
/**
 * Version / build code from a release version: (major·10000 + minor·100 + patch)·100 + 0–98 for pre-release n, 99 for
 * the final. So 0.8.0 → 80099, 0.8.1-beta.1 → 80101 (above 0.8.0), 0.8.1 → 80199. In-app updates compare these.
 */
export function versionCodeOf(version: string | undefined): number | undefined {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-[a-z]*\.?(\d+)?)?/i.exec(version ?? '');
  if (!m) return undefined;
  const base = (Number(m[1]) * 10000 + Number(m[2]) * 100 + Number(m[3])) * 100;
  const pre = /^\d+\.\d+\.\d+-/.test(version ?? '');
  return base + (pre ? Math.min(98, Number(m[4] ?? 0)) : 99);
}

export default ({ config }: ConfigContext): ExpoConfig => {
  const brand = readBrand();
  const appName = brand.appName ?? DEFAULTS.appName;
  const bundleId = brand.bundleId ?? DEFAULTS.bundleId;
  const androidPackage = brand.androidPackage ?? (brand.bundleId ? bundleId : DEFAULTS.androidPackage);
  // Every build registers the stock schemes: kinora:// (primary: OIDC redirects, pairing links) and the legacy
  // mediamax://, so links made by older servers or web clients still open the app. A brand's own scheme comes first.
  const schemes = [...new Set([brand.scheme, DEFAULTS.scheme, ...DEFAULTS.legacySchemes].filter((x): x is string => !!x))];
  // Stock Vibe: dark ground #0C0C10 (light-mode splash #F7F6FA). A brand's splash colour is used for both.
  const splashBg = brand.splashBackgroundColor ?? '#0C0C10';
  const splashBgLight = brand.splashBackgroundColor ?? '#F7F6FA';
  const icon = asset('icon.png', './assets/icon.png');
  const splash = asset('splash.png', './assets/splash-icon.png');

  const tvBanner = optionalAsset('tv-banner.png');
  const tvIcon = optionalAsset('tv-icon.png');
  const layers = { iconLayers: appleTVLayers('1280x768'), iconSmallLayers: appleTVLayers('400x240'), iconSmall2xLayers: appleTVLayers('800x480') };
  const appleTV = {
    icon: optionalAsset('appletv-icon-1280x768.png'),
    iconSmall: optionalAsset('appletv-icon-400x240.png'),
    iconSmall2x: optionalAsset('appletv-icon-800x480.png'),
    topShelf: optionalAsset('appletv-topshelf-1920x720.png'),
    topShelf2x: optionalAsset('appletv-topshelf-3840x1440.png'),
    topShelfWide: optionalAsset('appletv-topshelfwide-2320x720.png'),
    topShelfWide2x: optionalAsset('appletv-topshelfwide-4640x1440.png'),
  };
  const hasAppleTVImages = Object.values(appleTV).every(Boolean);
  const appleTVImages = {
    ...appleTV,
    ...Object.fromEntries(Object.entries(layers).filter(([, v]) => v)),
  };

  const resolvedVersion = appVersion ?? brand.version ?? PKG.version ?? '1.0.0';
  // Release builds pass VIBE_APP_VERSION; CI test builds pass VIBE_BUILD_NUMBER; local Xcode/Gradle store builds
  // derive the monotonic build code from package.json (e.g. 1.0.0 -> 1000099).
  const resolvedBuildCode =
    versionCodeOf(releaseVersion) ?? (Number(process.env.VIBE_BUILD_NUMBER) || versionCodeOf(brand.version ?? PKG.version));

  return {
    ...config,
    name: appName,
    slug: brand.slug ?? DEFAULTS.slug,
    scheme: schemes,
    version: resolvedVersion,
    orientation: isTV ? 'landscape' : 'default',
    icon,
    userInterfaceStyle: 'automatic',
    backgroundColor: splashBg,
    ios: {
      ...(resolvedBuildCode ? { buildNumber: String(resolvedBuildCode) } : {}),
      bundleIdentifier: bundleId,
      supportsTablet: true,
      // No `requireFullScreen`: it is deprecated on iOS 27 (resizing is the default) and Expo already writes
      // UIRequiresFullScreen=false when it is unset, so iPad multitasking, iPhone Duo and resizable windows all work.
      infoPlist: {
        UIBackgroundModes: ['audio'],
        // Self-hosted servers are frequently plain http on the LAN: allow that (local IPs and .local names) and keep
        // HTTPS for everything else. NSAllowsArbitraryLoads is left out on purpose: iOS ignores it whenever
        // NSAllowsLocalNetworking is present, and App Review asks for a justification when it's there.
        NSAppTransportSecurity: { NSAllowsLocalNetworking: true },
        NSLocalNetworkUsageDescription: `${appName} connects to your media server and to TVs for casting on your local network.`,
        ITSAppUsesNonExemptEncryption: false,
      },
      // The app's privacy manifest (PrivacyInfo.xcprivacy). Required-reason APIs used by React Native and the Expo
      // modules: UserDefaults (settings), file timestamps, free disk space (downloads) and system boot time (timers).
      // No tracking. The Google Cast SDK (iPhone and iPad only; Apple TV builds don't include it) sends Google anonymous
      // usage statistics about Cast device interactions, declared here as product interaction for analytics, not linked
      // to the user (see Google's Cast data disclosure).
      privacyManifests: {
        NSPrivacyAccessedAPITypes: [
          { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryUserDefaults', NSPrivacyAccessedAPITypeReasons: ['CA92.1'] },
          { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryFileTimestamp', NSPrivacyAccessedAPITypeReasons: ['C617.1'] },
          { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryDiskSpace', NSPrivacyAccessedAPITypeReasons: ['E174.1'] },
          { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategorySystemBootTime', NSPrivacyAccessedAPITypeReasons: ['35F9.1'] },
        ],
        NSPrivacyTracking: false,
        NSPrivacyTrackingDomains: [],
        NSPrivacyCollectedDataTypes: isTV
          ? []
          : [
              {
                NSPrivacyCollectedDataType: 'NSPrivacyCollectedDataTypeProductInteraction',
                NSPrivacyCollectedDataTypeLinked: false,
                NSPrivacyCollectedDataTypeTracking: false,
                NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAnalytics'],
              },
            ],
      },
    },
    android: {
      package: androidPackage,
      // CI test builds (no release version) count up with VIBE_BUILD_NUMBER; release and local store builds use the
      // monotonic code from the version (e.g. 1.0.0 → 1000099).
      versionCode: resolvedBuildCode,
      adaptiveIcon: {
        backgroundColor: splashBg,
        foregroundImage: asset('android-icon-foreground.png', './assets/android-icon-foreground.png'),
        backgroundImage: asset('android-icon-background.png', './assets/android-icon-background.png'),
        monochromeImage: asset('android-icon-monochrome.png', './assets/android-icon-monochrome.png'),
      },
      // Predictive back (Android 14+; on by default for targetSdk 36). React Native routes Back through the
      // OnBackPressedDispatcher, so BackHandler / useBackHandler (player, TV, Downloads) keep working with it on.
      predictiveBackGestureEnabled: true,
      // Permissions libraries add that Vibe doesn't use, kept out so the Play Console needs no declarations for them:
      // WRITE_SETTINGS (expo-brightness; the player only dims its own window), microphone and camera (expo-audio and
      // expo-image-picker), photo/video/audio media access (the picker uses the system photo picker), legacy external
      // storage (expo-file-system; Vibe only writes to app-private Paths.document and reads picked files via SAF),
      // Google Play Advertising ID (can arrive transitively via Play Services), overlays and location.
      blockedPermissions: [
        'android.permission.WRITE_SETTINGS',
        'android.permission.RECORD_AUDIO',
        'android.permission.CAMERA',
        'android.permission.SYSTEM_ALERT_WINDOW',
        'android.permission.READ_MEDIA_IMAGES',
        'android.permission.READ_MEDIA_VIDEO',
        'android.permission.READ_MEDIA_AUDIO',
        'android.permission.READ_MEDIA_VISUAL_USER_SELECTED',
        'android.permission.READ_EXTERNAL_STORAGE',
        'android.permission.WRITE_EXTERNAL_STORAGE',
        'android.permission.ACCESS_FINE_LOCATION',
        'android.permission.ACCESS_COARSE_LOCATION',
        'com.google.android.gms.permission.AD_ID',
      ],
      permissions: [
        'android.permission.FOREGROUND_SERVICE', 'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK', 'android.permission.WAKE_LOCK',
        // Android TV home screen "Play Next" row (WatchNext.kt).
        ...(isTV ? ['com.android.providers.tv.permission.WRITE_EPG_DATA'] : []),
      ],
    },
    web: { favicon: './assets/favicon.png' },
    plugins: [
      ['expo-router', { root: './app' }],
      ['expo-video', { supportsBackgroundPlayback: true, supportsPictureInPicture: !isTV }],
      // The app never records or uses the camera, but expo-audio and expo-image-picker contain those APIs, and App Store
      // Connect rejects a build whose binary references them without a purpose string (ITMS-90683). The strings are
      // never shown (the app never asks); on Android the permissions stay out (recordAudioAndroid, blockedPermissions).
      ['expo-audio', { microphonePermission: `${appName} doesn't use the microphone or record audio.`, recordAudioAndroid: false, enableBackgroundPlayback: true }],
      // No Face ID: the app stores its sign-in token in the keychain without biometrics.
      ['expo-secure-store', { faceIDPermission: false }],
      'expo-font',
      // New-episode alerts are local notifications only (src/player/episodeAlerts.ts): no push, so no aps-environment
      // entitlement (App Store Connect otherwise expects push to be configured).
      ['expo-notifications', { enableRemoteNotifications: false }],
      // Profile picture upload (phones only; the pod is skipped on tvOS).
      ['expo-image-picker', { photosPermission: `${appName} uses the photos you choose as profile pictures, or as logos and artwork if you manage the server.`, cameraPermission: `${appName} doesn't use the camera.`, microphonePermission: `${appName} doesn't use the microphone or record audio.` }],
      [
        'expo-splash-screen',
        {
          image: splash,
          imageWidth: 260,
          backgroundColor: splashBgLight,
          dark: { image: splash, backgroundColor: splashBg },
        },
      ],
      [
        'expo-build-properties',
        {
          android: { usesCleartextTraffic: true },
        },
      ],
      // Chromecast (phones only). The Cast SDK has no tvOS build and casting from a TV makes no
      // sense, so TV builds skip the plugin and react-native.config.js unlinks the native module.
      // CC1AD845 = Google's Default Media Receiver. The Cast SDK is pinned: the default '+' picks up 23.x,
      // which is compiled with a newer Kotlin than React Native's toolchain can read.
      ...(isTV ? [] : [['react-native-google-cast', { receiverAppId: 'CC1AD845', expandedController: false, androidPlayServicesCastFrameworkVersion: '22.1.0' }] as [string, Record<string, unknown>]]),
      // CarPlay (audio entitlement + CarPlay scene) and Android Auto (Media3 MediaLibraryService), backed
      // by the local module in modules/mediamax-car. On TV builds the plugin only removes the module
      // from Android autolinking; the iOS pod is iOS-only, so tvOS skips it. See README › CarPlay & Android Auto.
      // Siri media intents are opt-in (`siri` in brand.json or KINORA_SIRI=1): the entitlement needs
      // the Siri capability on the App ID. Simulator CI builds are unsigned, so either way compiles.
      // CarPlay is opt-in (`carplay` in brand.json or KINORA_CARPLAY=1) until Apple grants the entitlement; Android
      // Auto is left out of store builds unless asked for (`androidAuto` / KINORA_ANDROID_AUTO=1).
      [
        './plugins/withMediaMaxCar',
        {
          isTV,
          siri: !isTV && (brand.siri === true || env('SIRI') === '1'),
          // KINORA_CARPLAY=1 / =0 wins; else the brand's own setting, and for the stock app branding/defaults.json (the
          // entitlement is granted per bundle id, so a white-label brand never inherits it).
          carplay: !isTV && (env('CARPLAY') !== undefined ? env('CARPLAY') === '1' : brandDir ? brand.carplay === true : DEFAULTS.carplay === true),
          androidAuto: !isTV && (env('ANDROID_AUTO') !== undefined ? env('ANDROID_AUTO') === '1' : brand.androidAuto ?? !storeBuild),
        },
      ],
      // Android TV icon: our own plugin (drawable-nodpi), not config-tv's androidTVIcon (see plugins/withTVIcon.js).
      ['./plugins/withTVIcon', { isTV, icon: tvIcon }],
      // Default Android ABIs without 32-bit x86 (libmpv's prebuilt .so files are ~50 MB per ABI); see the plugin.
      './plugins/withMediaMaxPlayer',
      // Foldables: MainActivity handles screen size changes itself, so folding doesn't recreate it (density is left to a recreate).
      './plugins/withFoldables',
      // iOS / tvOS: no libdav1d in expo-image (the system decodes AVIF); see the plugin.
      './plugins/withNoDav1d',
      [
        '@react-native-tvos/config-tv',
        {
          isTV,
          tvosDeploymentTarget: '16.4',
          // Android TV builds require the leanback feature, so Google Play offers them on TVs only; Fire TV builds keep
          // it optional (android:required="false").
          androidTVRequired: isTV && !isFireTV,
          ...(tvBanner ? { androidTVBanner: tvBanner } : {}),
          ...(hasAppleTVImages ? { appleTVImages } : {}),
        },
      ],
    ],
    experiments: { typedRoutes: false, tsconfigPaths: true },
    extra: {
      isTVBuild: isTV,
      brand: brandName ?? null,
      defaultServerUrl: brand.serverUrl ?? env('SERVER_URL') ?? null,
      lockServer: brand.lockServer ?? env('LOCK_SERVER') === '1',
      fallbackPrimaryColor: brand.primaryColor ?? '#D23A72',
      privacyUrl: brand.privacyUrl ?? (brandName ? null : DEFAULTS.privacyUrl),
      supportUrl: brand.supportUrl ?? (brandName ? null : DEFAULTS.supportUrl),
      creditsUrl: brand.creditsUrl ?? (brandName ? null : DEFAULTS.creditsUrl),
    },
  };
};
