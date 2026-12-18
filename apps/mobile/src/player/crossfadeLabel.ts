/**
 * The Crossfade row and sheet in Settings → Playback: "Off" or "N s". Pure (no React Native imports), unit-tested in
 * Node (tests/radio-plain.test.mjs). An unset preference reads as the default fade, as playback does.
 */
import { t as tx } from '@/i18n';
import { fadeSecOf } from './crossfade';

export const crossfadeLabel = (n: number) => (n ? tx('settings.crossfadeSec', { n }) : tx('settings.crossfadeOff'));

/** The label for the stored preference (unset: the default fade; a stored 0: Off). */
export const crossfadeLabelOf = (pref: number | undefined) => crossfadeLabel(fadeSecOf(pref));
