/**
 * True in App Store, Google Play and Amazon Appstore builds: every EAS store profile sets EXPO_PUBLIC_VIBE_STORE=1
 * (eas.json), and Expo inlines it at build time. Sideloaded Android builds (GitHub releases) leave it unset.
 *
 * Store builds (App Store, Google Play, Amazon) leave out adding IPTV provider accounts, source plugins and external
 * sources, and the in-app APK updater (stores update apps themselves). Sideloaded Android builds and the web app
 * include them.
 */
export const STORE_BUILD = process.env.EXPO_PUBLIC_VIBE_STORE === '1';
