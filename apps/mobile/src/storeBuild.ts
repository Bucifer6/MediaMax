/**
 * True in App Store, Google Play and Amazon Appstore builds: every EAS store profile sets EXPO_PUBLIC_VIBE_STORE=1
 * (eas.json), and Expo inlines it at build time. Sideloaded builds (GitHub releases, AltStore) leave it unset.
 *
 * Store builds:
 *  - never offer the in-app APK update (stores update apps themselves; Play forbids self-updating);
 *  - leave out "More sources" (streams from the server's source plugins) and its settings: the plugins' examples
 *    include add-on catalogues and debrid services, which store review reads as a piracy tool;
 *  - don't offer IPTV provider accounts or playlists when adding a Live TV source in Admin (tuners and receivers
 *    stay). Existing sources keep working, and the web app still manages them.
 * Everything stays available in the web app and in sideloaded builds.
 */
export const STORE_BUILD = process.env.EXPO_PUBLIC_VIBE_STORE === '1';
