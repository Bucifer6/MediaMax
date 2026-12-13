/**
 * Leaving a screen (pure part of src/utils/leave.ts, no expo-router import so the plain-Node tests can load it): back
 * when there is a screen to go back to, else replace this one with `fallback`. A screen opened first (a cold-start deep
 * link: Android TV Play Next, a notification) has nothing behind it, and a bare `router.back()` then does nothing.
 */
export interface LeaveNavigator {
  canGoBack(): boolean;
  back(): void;
  replace(href: never): void;
}

export function leaveVia(nav: LeaveNavigator, fallback = '/'): void {
  if (nav.canGoBack()) nav.back();
  else nav.replace(fallback as never);
}
