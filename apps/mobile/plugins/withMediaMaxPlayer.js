// @ts-check
/**
 * Android ABIs for builds that don't pass -PreactNativeArchitectures (local `gradlew assembleRelease`).
 *
 * The Vibe player's libmpv AAR (modules/mediamax-player) ships prebuilt .so files for every ABI, ~50 MB each, and
 * prebuilt AARs are only filtered by the app's ndk.abiFilters, which React Native's Gradle plugin fills from
 * `reactNativeArchitectures`. Expo's template lists all four ABIs there, so a local universal APK also carried 32-bit
 * x86 (emulators only, long obsolete). This drops x86 from the default; CI passes -PreactNativeArchitectures
 * explicitly (arm64-v8a, armeabi-v7a, x86_64), which still wins. Used from app.config.ts as './plugins/withMediaMaxPlayer'.
 */
const { withGradleProperties } = require('expo/config-plugins');

const KEY = 'reactNativeArchitectures';
const ABIS = 'armeabi-v7a,arm64-v8a,x86_64';

/** @type {import('expo/config-plugins').ConfigPlugin} */
module.exports = function withMediaMaxPlayer(config) {
  return withGradleProperties(config, (cfg) => {
    const props = cfg.modResults.filter((p) => !(p.type === 'property' && p.key === KEY));
    props.push({ type: 'property', key: KEY, value: ABIS });
    cfg.modResults = props;
    return cfg;
  });
};
