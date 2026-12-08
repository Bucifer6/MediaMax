/**
 * True in App Store, Google Play and Amazon Appstore builds, and in every build that doesn't say otherwise. Only the
 * sideloaded Android builds (the GitHub workflows: release APKs and test builds) set EXPO_PUBLIC_VIBE_SIDELOAD=1, for
 * the whole job. Metro inlines the value when it bundles the JavaScript, which happens inside the Xcode / Gradle
 * build, not at prebuild: an archive made from Xcode or Android Studio, without the variable, is therefore a store
 * build. EXPO_PUBLIC_VIBE_STORE=1 still forces one. For a development build with the sideload features, run with
 * EXPO_PUBLIC_VIBE_SIDELOAD=1.
 *
 * Store builds (App Store, Google Play, Amazon) leave out adding IPTV provider accounts, source plugins and external
 * sources, and the in-app APK updater (stores update apps themselves). Sideloaded Android builds and the web app
 * include them.
 */
export const STORE_BUILD = process.env.EXPO_PUBLIC_VIBE_STORE === '1' || process.env.EXPO_PUBLIC_VIBE_SIDELOAD !== '1';
