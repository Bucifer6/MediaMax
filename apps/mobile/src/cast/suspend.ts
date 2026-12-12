/**
 * Cast session suspends (used by CastProvider in ./index.tsx; tests: tests/cast-suspend.test.mjs).
 *
 * iOS suspends the Cast session whenever the app leaves the foreground (the Cast SDK's suspendSessionsWhenBackgrounded,
 * on by default) and resumes it on return, while the receiver keeps playing. Taken as a disconnect, locking the phone
 * pulled the film or song back to the phone and stopped the TV's stream. A suspend in the foreground (the network
 * dropped) or on Android is still a disconnect: Android reports no failed resume, so a kept session could stay stuck.
 */
export function keepThroughSuspend(os: string, appState: string | null | undefined): boolean {
  return os === 'ios' && appState !== 'active';
}

/** The session to keep when one is resumed: the same session object when it is the same session (nothing to reload). */
export function resumedSession<S extends { id?: string }>(prev: S | null, next: S): S {
  return prev && prev.id != null && prev.id === next.id ? prev : next;
}
