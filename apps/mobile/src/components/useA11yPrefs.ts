/** System accessibility preferences, kept live (the user can flip them while the app is open). */
import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

function useA11yFlag(read: () => Promise<boolean>, event: 'reduceMotionChanged' | 'screenReaderChanged'): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let alive = true;
    read()
      .then((v) => alive && setOn(v))
      .catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener(event, (v: boolean) => setOn(v));
    return () => {
      alive = false;
      sub.remove();
    };
  }, [read, event]);
  return on;
}

/** iOS Reduce Motion / Android "Remove animations". */
export function useReduceMotion(): boolean {
  return useA11yFlag(AccessibilityInfo.isReduceMotionEnabled, 'reduceMotionChanged');
}

/** VoiceOver / TalkBack running. */
export function useScreenReader(): boolean {
  return useA11yFlag(AccessibilityInfo.isScreenReaderEnabled, 'screenReaderChanged');
}
