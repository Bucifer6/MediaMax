/**
 * Pure layout and gesture maths for the phone video player (src/player/VideoPlayerScreen.tsx, PlayerGestures.tsx):
 * per-side safe-area padding, double-tap seek zones, system-gesture exclusion for swipes, the skip button's place
 * above the measured controls bar, where a rotation lock can work, and the fold (hinge) layout split.
 * No React Native imports, so the plain-Node tests (tests/player-layout.test.mjs) can load it.
 */
import { latestFold, type FoldFeature } from '../../modules/mediamax-media/fold';

export interface Insets {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface Size {
  width: number;
  height: number;
}

// ----- 1. safe-area padding -----

/**
 * Horizontal padding for player chrome: each side gets its own inset (Dynamic Island / cutout on one side, the
 * iPhone Duo's system bar on the other) with a minimum, instead of the larger inset on both sides.
 */
export function sidePadding(insets: Pick<Insets, 'left' | 'right'>, min: number): { paddingLeft: number; paddingRight: number } {
  return { paddingLeft: Math.max(insets.left, min), paddingRight: Math.max(insets.right, min) };
}

// ----- 3. double-tap to seek -----

/** Two taps closer together than this are a double tap. Short, so a single tap never waits for it. */
export const DOUBLE_TAP_MS = 300;
/** The second tap must land this close to the first (pt). */
export const DOUBLE_TAP_SLOP = 80;
/** How far a double tap seeks. */
export const DOUBLE_TAP_SEEK_MS = 10_000;

export type TapZone = 'back' | 'centre' | 'forward';

/** Left third seeks back, right third forward, the middle only toggles the controls. */
export function tapZone(x: number, width: number): TapZone {
  if (!(width > 0)) return 'centre';
  if (x < width / 3) return 'back';
  if (x > (width * 2) / 3) return 'forward';
  return 'centre';
}

export interface Tap {
  /** ms timestamp */
  t: number;
  x: number;
  y: number;
}

export interface TapMemory extends Tap {
  zone: TapZone;
  /** This tap already seeked (part of a double / triple tap run). */
  seeking: boolean;
}

/**
 * What a tap does, given the previous one:
 * - `toggle`: show / hide the controls straight away (single tap; never delayed);
 * - `seekUndo`: the second tap of a double tap: undo the first tap's toggle, then seek;
 * - `seek`: a further tap in a run (triple tap…): seek again, the controls stay as they are.
 */
export function classifyTap(prev: TapMemory | null, tap: Tap, width: number, canSeek: boolean): { action: 'toggle' | 'seek' | 'seekUndo'; zone: TapZone } {
  const zone = tapZone(tap.x, width);
  if (!canSeek || zone === 'centre' || !prev || prev.zone !== zone) return { action: 'toggle', zone };
  const quick = tap.t - prev.t >= 0 && tap.t - prev.t <= DOUBLE_TAP_MS;
  const near = Math.hypot(tap.x - prev.x, tap.y - prev.y) <= DOUBLE_TAP_SLOP;
  // A run keeps going while the taps stay in the same third, even if they drift a little further apart.
  if (quick && (near || prev.seeking)) return { action: prev.seeking ? 'seek' : 'seekUndo', zone };
  return { action: 'toggle', zone };
}

/**
 * After a tap in a side third the next tap may be the second of a double tap, but the first one may just have shown
 * the controls, whose centre transport / top bar now sit under the finger. For this long (ms) the controls let
 * touches through to the tap layer, so the double tap seeks (with its ripple) and undoes the toggle instead of
 * pressing a button. 0 = nothing to guard (centre taps, streams that can't seek).
 */
export function tapGuardMs(zone: TapZone, canSeek: boolean): number {
  return canSeek && zone !== 'centre' ? DOUBLE_TAP_MS : 0;
}

// ----- 4. system-gesture zones -----

/** Extra margin beyond the safe-area inset where the notification shade / Control Centre / home indicator live. */
export const SYSTEM_EDGE_MARGIN = 28;

/** A swipe starting here belongs to the system (status bar pull-down, home indicator), not to brightness / volume. */
export function inSystemGestureZone(y: number, height: number, insets: Pick<Insets, 'top' | 'bottom'>, margin = SYSTEM_EDGE_MARGIN): boolean {
  if (!(height > 0)) return false;
  return y < insets.top + margin || y > height - insets.bottom - margin;
}

// ----- 5. skip intro / credits button -----

/** Space between the top of the controls bar's content and the skip button. */
export const SKIP_GAP = 12;
/** Before the controls bar has been measured (first frame): the old fixed offset. */
export const SKIP_FALLBACK_BOTTOM = 140;

/**
 * Bottom offset of the skip intro / credits button.
 * `barHeight`: the measured height of the bottom controls bar, including its `barFade` transparent top padding
 * (the fade above the scrubber) and its bottom inset padding.
 */
export function skipButtonBottom({ controls, barHeight, barFade, insetBottom }: { controls: boolean; barHeight: number; barFade: number; insetBottom: number }): number {
  const clear = Math.max(insetBottom, 16) + 24;
  if (!controls) return clear;
  if (!(barHeight > 0)) return Math.max(SKIP_FALLBACK_BOTTOM, clear);
  return Math.max(Math.round(barHeight - barFade + SKIP_GAP), clear);
}

// ----- 6. rotation lock -----

/** Android ignores orientation locks on displays this wide or wider (smallest width, dp); iPhone Duo inner is ≈626–669. */
export const ROTATION_LOCK_MAX_SW = 600;

/**
 * Whether a rotation lock can take effect. iPad (multitasking), the iPhone Duo's inner screen (regular width) and
 * Android windows / displays with a smallest width of 600 dp or more ignore orientation locks, so the button is
 * hidden there instead of toggling while nothing happens. Never on TV or web.
 */
export function rotationLockAvailable({ os, isTV, isPad, window, screen }: { os: string; isTV: boolean; isPad: boolean; window: Size; screen: Size }): boolean {
  if (isTV || isPad) return false;
  if (os !== 'ios' && os !== 'android') return false;
  const sw = Math.min(screen.width, screen.height);
  const ww = Math.min(window.width, window.height);
  return sw > 0 && sw < ROTATION_LOCK_MAX_SW && ww < ROTATION_LOCK_MAX_SW;
}

// ----- 2. fold / hinge layout -----

export type HingeStatus = 'closed' | 'partiallyOpen' | 'fullyOpen' | 'unknown';

export type FoldLayout =
  | { kind: 'flat' }
  /** Half-open with a horizontal hinge: video above `hingeY`, controls below it. */
  | { kind: 'tabletop'; hingeY: number }
  /** Half-open with a vertical hinge at `hingeX`: keep buttons and subtitles off it. */
  | { kind: 'book'; hingeX: number };

/** The iPhone Duo's inner (folding) display is ≈626–669 pt on its short side; its outer display is 466. */
export const IOS_INNER_DISPLAY_MIN = 600;

/** Keep interactive elements and text at least this far (pt) from the hinge line. */
export const HINGE_CLEAR = 24;

/**
 * Without the fold's orientation (iOS, whose UIHinge gives none, and Android builds without MediaMaxMedia's `getFold`):
 * below this aspect ratio (long / short side) the inner display is taken for the near-square, portrait-native kind
 * (Galaxy Z Fold6 1.16, Fold7 1.11, Pixel 9 Pro Fold 1.04) whose hinge splits the SHORT side; above it (iPhone Duo
 * 1.42, Fold8 1.32, Pixel Fold 1.2, every Flip) the hinge splits the LONG side. The Galaxy Z Fold3 (1.25) and Fold4 / 5
 * (1.2) split the short side too but can't be told from the Pixel Fold this way: on Android the fold's orientation
 * from WindowManager decides instead.
 */
export const SQUARE_FOLD_ASPECT = 1.18;

/**
 * Where the hinge is in this window, from expo-hinge's status and, on Android, the fold Jetpack WindowManager reports
 * (`fold`; by default the latest one, modules/mediamax-media/fold.ts): which way it runs and where. Without it, from
 * the window's aspect (SQUARE_FOLD_ASPECT), with the hinge through the middle of the display, which holds for every
 * current foldable. Only answers while the window fills the display (no Split View / pop-up window, where the hinge
 * could be anywhere). A no-op (`flat`) on TV, without a hinge, and unless the device is half open.
 *
 * On iOS a half-open hinge with the app on a phone-sized display means the iPhone Duo's OUTER display is in use (tent
 * pose: standing on its fold, outer display in landscape). That display has no crease, so nothing moves. (Android
 * reports no hinge state off the folding display, and a Flip's folding display is itself phone-sized.)
 */
export function foldLayout({ status, isTV, window, screen, os, fold }: { status: HingeStatus | null | undefined; isTV: boolean; window: Size; screen: Size; os?: string; fold?: FoldFeature | null }): FoldLayout {
  if (isTV || status !== 'partiallyOpen') return { kind: 'flat' };
  const { width, height } = window;
  if (!(width > 0 && height > 0)) return { kind: 'flat' };
  const sLong = Math.max(screen.width, screen.height);
  const sShort = Math.min(screen.width, screen.height);
  if (os === 'ios' && sShort < IOS_INNER_DISPLAY_MIN) return { kind: 'flat' };
  if (!(sShort > 0) || Math.max(width, height) < sLong * 0.9 || Math.min(width, height) < sShort * 0.9) return { kind: 'flat' };
  const known = os === 'ios' ? null : fold === undefined ? latestFold() : fold;
  if (known) {
    // Reported before a quarter turn (WindowManager reports the turned window a moment later): the fold now runs the
    // other way, taken through the middle until then.
    const turned = known.portrait !== (height > width);
    const at = !turned && known.at > 0 && known.at < 1 ? known.at : 0.5;
    return (known.orientation === 'horizontal') !== turned ? { kind: 'tabletop', hingeY: Math.round(height * at) } : { kind: 'book', hingeX: Math.round(width * at) };
  }
  const aspect = Math.max(width, height) / Math.min(width, height);
  const splitsLong = aspect >= SQUARE_FOLD_ASPECT;
  const horizontalHinge = splitsLong ? height > width : height <= width;
  return horizontalHinge ? { kind: 'tabletop', hingeY: Math.round(height / 2) } : { kind: 'book', hingeX: Math.round(width / 2) };
}

/** Tabletop split: the picture fills the top half, the controls the bottom half, both clear of the hinge. */
export function tabletopRegions(height: number, hingeY: number, clear = HINGE_CLEAR): { videoHeight: number; controlsTop: number } {
  return { videoHeight: Math.max(0, hingeY - clear / 2), controlsTop: Math.min(height, hingeY + clear) };
}

/** Book pose: subtitles go in the start half, ending `clear` before the hinge. */
export function bookSubtitleBox(width: number, hingeX: number, clear = HINGE_CLEAR): { left: number; right: number } {
  return { left: Math.round(width * 0.04), right: Math.max(0, Math.round(width - hingeX + clear)) };
}
