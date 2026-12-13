import { Platform } from 'react-native';

/** A monospaced font for codes, keys and secrets: iOS has no family called "monospace" and would fall back to the proportional system font. */
export const MONO = Platform.select({ ios: 'Menlo', default: 'monospace' });
