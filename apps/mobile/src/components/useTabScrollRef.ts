import { useScrollToTop } from 'expo-router';
import { useRef } from 'react';

/**
 * A ref for a tab screen's main scroll view or list: pressing the tab that is already open scrolls it back to the
 * top (the tab bar emits 'tabPress'; see src/components/NavBar.tsx), as on iOS and Android.
 */
export function useTabScrollRef<T>() {
  const ref = useRef<T>(null);
  useScrollToTop(ref as Parameters<typeof useScrollToTop>[0]);
  return ref;
}
