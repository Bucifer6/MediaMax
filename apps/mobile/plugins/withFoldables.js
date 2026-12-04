// @ts-check
/**
 * Foldables and resizable windows (Galaxy Z Fold / Flip, tablets in split screen, Chromebooks).
 *
 * Folding or unfolding moves the activity to another display: a configuration change in screenSize,
 * smallestScreenSize, screenLayout, orientation and often density (the cover and main screens differ in DPI).
 * Any of those not listed in MainActivity's android:configChanges makes Android destroy and recreate the activity,
 * which remounts the React root (playback restarts, navigation resets). React Native re-lays out from
 * useWindowDimensions instead, so we handle them all ourselves. Expo's template lists most but not `density`;
 * this plugin merges the full set into whatever the template has, and keeps the activity explicitly resizable.
 */
const { withAndroidManifest } = require('expo/config-plugins');

/** configChanges the main activity must handle itself so folding doesn't recreate it. */
const REQUIRED = ['orientation', 'screenSize', 'smallestScreenSize', 'screenLayout', 'density', 'keyboard', 'keyboardHidden', 'uiMode'];

/** Merge `required` into a configChanges attribute value (order kept, no duplicates). */
function mergeConfigChanges(existing, required = REQUIRED) {
  const have = String(existing || '').split('|').map((s) => s.trim()).filter(Boolean);
  for (const r of required) if (!have.includes(r)) have.push(r);
  return have.join('|');
}

/** @type {import('expo/config-plugins').ConfigPlugin} */
function withFoldables(config) {
  return withAndroidManifest(config, (cfg) => {
    const app = cfg.modResults.manifest.application?.[0];
    if (!app) return cfg;
    app.$['android:resizeableActivity'] = 'true';
    const main = (app.activity ?? []).find((a) => /(^|\.)MainActivity$/.test(a.$['android:name'] ?? ''));
    if (main) {
      main.$['android:configChanges'] = mergeConfigChanges(main.$['android:configChanges']);
      main.$['android:resizeableActivity'] = 'true';
    }
    return cfg;
  });
}

module.exports = withFoldables;
module.exports.mergeConfigChanges = mergeConfigChanges;
module.exports.REQUIRED = REQUIRED;
