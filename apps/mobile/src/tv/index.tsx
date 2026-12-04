/**
 * TV helpers. The phone build compiles against stock react-native, the TV
 * build swaps in react-native-tvos (see README). TV-only APIs are therefore
 * looked up at runtime so this file type-checks and runs on both.
 */
import React, { useEffect, useRef, useState } from 'react';
import * as RN from 'react-native';
import { BackHandler, Platform, type ViewProps } from 'react-native';

export interface TVRemoteEvent {
  eventType:
    | 'up' | 'down' | 'left' | 'right' | 'select' | 'playPause' | 'menu'
    | 'longUp' | 'longDown' | 'longLeft' | 'longRight' | 'longSelect'
    | 'fastForward' | 'rewind' | 'pageUp' | 'pageDown' | 'channelUp' | 'channelDown'
    | 'swipeUp' | 'swipeDown' | 'swipeLeft' | 'swipeRight' | 'focus' | 'blur' | string;
  eventKeyAction?: number;
  tag?: number;
}

type TVModule = {
  useTVEventHandler?: (handler: (evt: TVRemoteEvent) => void) => void;
  TVEventControl?: {
    enableTVMenuKey?: () => void;
    disableTVMenuKey?: () => void;
    enableTVPanGesture?: () => void;
    disableTVPanGesture?: () => void;
  };
  TVFocusGuideView?: React.ComponentType<ViewProps & { autoFocus?: boolean; trapFocusUp?: boolean; trapFocusDown?: boolean; trapFocusLeft?: boolean; trapFocusRight?: boolean; destinations?: unknown[] }>;
};

const tv = RN as unknown as TVModule;
const noopHook = (_: (evt: TVRemoteEvent) => void) => undefined;

export const isTV = Platform.isTV;

/** Subscribe to remote-control events (D-pad, play/pause, swipes). No-op off TV. */
export const useTVEventHandlerSafe: (handler: (evt: TVRemoteEvent) => void) => void =
  isTV && typeof tv.useTVEventHandler === 'function' ? tv.useTVEventHandler : noopHook;

export function useTVRemote(handler: (evt: TVRemoteEvent) => void, enabled = true) {
  const ref = useRef(handler);
  ref.current = handler;
  useTVEventHandlerSafe((evt) => {
    if (!enabled || !evt) return;
    // Android TV fires both key-down (0) and key-up (1); act on key-up only.
    if (evt.eventKeyAction === 0) return;
    ref.current(evt);
  });
}

/*
 * tvOS: the Menu button exits the app unless the "menu key" is enabled. We
 * enable it whenever there is somewhere to go back to (root layout passes
 * canGoBack) or a screen is holding it (useBackHandler), so Menu behaves like
 * Back inside the app and like Home at the top level.
 */
let menuHolders = 0;
const holderListeners = new Set<() => void>();
function setHolders(delta: number) {
  menuHolders += delta;
  holderListeners.forEach((l) => l());
}

export function useTVMenuKeyManager(canGoBack: boolean) {
  const [holders, setH] = useState(menuHolders);
  useEffect(() => {
    const l = () => setH(menuHolders);
    holderListeners.add(l);
    return () => {
      holderListeners.delete(l);
    };
  }, []);
  const enabled = canGoBack || holders > 0;
  useEffect(() => {
    if (!isTV || Platform.OS !== 'ios') return;
    if (enabled) tv.TVEventControl?.enableTVMenuKey?.();
    else tv.TVEventControl?.disableTVMenuKey?.();
  }, [enabled]);
}

/** Hardware back (Android, Android TV) and tvOS Menu. Return true to consume. */
export function useBackHandler(handler: () => boolean, enabled = true) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    if (!enabled) return;
    setHolders(1);
    const sub = BackHandler.addEventListener('hardwareBackPress', () => ref.current());
    return () => {
      setHolders(-1);
      sub.remove();
    };
  }, [enabled]);
}

/**
 * A row (chips, seasons) that focus can always enter from above or below. Android's focus search goes straight up or
 * down, so from a button on the right (a channel's favourite star) it skipped a row of chips on the left and landed
 * on the header. On TV a full-width TVFocusGuideView catches focus entering its area and hands it to the row (the
 * last focused item, else the first); elsewhere it is a plain View.
 */
export function FocusGuide({ children, style }: { children: React.ReactNode; style?: ViewProps['style'] }) {
  const Guide = isTV ? tv.TVFocusGuideView : undefined;
  if (Guide) return <Guide autoFocus style={style}>{children}</Guide>;
  return <RN.View style={style}>{children}</RN.View>;
}

/**
 * Keeps D-pad focus inside (overlays drawn over a screen, like the ambient slideshow): arrows can't move focus to the
 * screen underneath. A plain View off TV.
 */
export function FocusTrap({ children, style }: { children: React.ReactNode; style?: ViewProps['style'] }) {
  const Guide = isTV ? tv.TVFocusGuideView : undefined;
  if (Guide) return <Guide autoFocus trapFocusUp trapFocusDown trapFocusLeft trapFocusRight style={style}>{children}</Guide>;
  return <RN.View style={style}>{children}</RN.View>;
}
