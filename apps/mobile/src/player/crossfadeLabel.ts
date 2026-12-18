/**
 * The Crossfade row and sheet in Settings → Playback: "Off" or "N s". Pure (no React Native imports), unit-tested in
 * Node (tests/radio-plain.test.mjs, tests/fade-choice.test.mjs). Settings passes the fade the phone plays
 * (crossfade.ts effectiveFadeSec): the server's 0 reads as 5 s until a value is picked on this phone.
 */
import { t as tx } from '@/i18n';

export const crossfadeLabel = (n: number) => (n ? tx('settings.crossfadeSec', { n }) : tx('settings.crossfadeOff'));
