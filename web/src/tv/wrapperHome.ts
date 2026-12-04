/**
 * The Samsung/LG/Hisense TV wrapper apps (tv/shared/index.html) open the server's web app with `wrapper=1`, after
 * their own start page in the same tab's history (and marked so that coming back to it shows the address form
 * instead of reconnecting). Settings → TV → Switch server goes back through history to that start page. A web page
 * can't navigate to the wrapper's packaged file: URL directly, so history is the reliable way back.
 */
const KEY = 'vibe.tvWrapperDepth';

/** At launch: note where in this tab's history the wrapper's start page is, and drop the parameter. */
export function captureWrapperHome(loc: Location = window.location) {
  const params = new URLSearchParams(loc.search);
  if (params.get('wrapper') !== '1') return;
  try {
    // The start page is the entry just before this one.
    sessionStorage.setItem(KEY, String(history.length - 2));
  } catch {
    /* storage unavailable */
  }
  params.delete('wrapper');
  const q = params.toString();
  try {
    history.replaceState(history.state, '', loc.pathname + (q ? `?${q}` : '') + loc.hash);
  } catch {
    /* ignore */
  }
}

/** How many history steps back the wrapper's start page is, or null outside the wrapper apps. */
export function wrapperStepsBack(): number | null {
  let start: number;
  try {
    const raw = sessionStorage.getItem(KEY);
    if (raw == null) return null;
    start = Number(raw);
  } catch {
    return null;
  }
  if (!Number.isInteger(start) || start < 0) return null;
  // In-app navigation pushes entries (and drops forward ones), so the current entry is the last.
  const steps = history.length - 1 - start;
  return steps > 0 ? steps : null;
}

export function switchTvWrapperServer(): boolean {
  const steps = wrapperStepsBack();
  if (steps == null) return false;
  history.go(-steps);
  return true;
}
