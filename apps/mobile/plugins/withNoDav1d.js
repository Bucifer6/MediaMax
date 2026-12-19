// @ts-check
/**
 * iPhone, iPad and Apple TV: build expo-image without libdav1d, its bundled AV1 decoder for AVIF pictures.
 *
 * The app targets iOS / tvOS 16.4+, where the system's own image decoder (ImageIO) opens AVIF, so dav1d only adds
 * build time and app size. It is also fetched from GitHub during `pod install`, and when that download fails the
 * whole iOS / tvOS build fails. expo-image reads this key from ios/Podfile.properties.json (ExpoImage.podspec).
 * Android is unaffected.
 */
const { withPodfileProperties } = require('expo/config-plugins');

const KEY = 'expo-image.disable-libdav1d';

/** @type {import('expo/config-plugins').ConfigPlugin} */
const withNoDav1d = (config) =>
  withPodfileProperties(config, (c) => {
    c.modResults[KEY] = 'true';
    return c;
  });

module.exports = withNoDav1d;
module.exports.KEY = KEY;
