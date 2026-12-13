import { router } from 'expo-router';
import { leaveVia } from './leavePlan';

/**
 * Close the current screen: back when there is a screen behind it, else to `fallback` (home). Use it instead of a bare
 * `router.back()` in full-screen screens, which can be the first screen (a cold-start deep link).
 */
export function leave(fallback = '/') {
  leaveVia(router, fallback);
}
