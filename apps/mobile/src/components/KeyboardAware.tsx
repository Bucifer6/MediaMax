/**
 * Keyboard handling that works on Android 15+ (edge-to-edge is enforced there, so the window no longer resizes for
 * the keyboard and React Native's KeyboardAvoidingView without a behaviour did nothing) and stays as before on iOS.
 * Backed by react-native-keyboard-controller (Expo's recommended library); its KeyboardProvider wraps the app in
 * app/_layout.tsx.
 *
 * TV builds don't link the native module (react-native.config.js: there is no tvOS pod, and TV text entry uses the
 * system's full-screen keyboard), so there these fall back to plain React Native components.
 */
import React from 'react';
import { KeyboardAvoidingView as RNKeyboardAvoidingView, Platform, ScrollView, type KeyboardAvoidingViewProps, type ScrollViewProps } from 'react-native';
import type * as KC from 'react-native-keyboard-controller';

type KCModule = typeof KC;

const kc: KCModule | null = (() => {
  if (Platform.isTV) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('react-native-keyboard-controller') as KCModule;
  } catch {
    return null;
  }
})();

export function KeyboardProvider({ children }: { children: React.ReactNode }) {
  if (!kc) return <>{children}</>;
  return <kc.KeyboardProvider>{children}</kc.KeyboardProvider>;
}

/**
 * A ScrollView that keeps the focused text field above the keyboard (forms: connect, sign in, pairing). The space
 * for the keyboard is added as a content inset, so centred forms don't jump while the keyboard animates.
 */
export function KeyboardAwareScrollView({ bottomOffset = 24, ...props }: ScrollViewProps & { bottomOffset?: number; children?: React.ReactNode }) {
  if (!kc) return <ScrollView keyboardShouldPersistTaps="handled" {...props} />;
  return <kc.KeyboardAwareScrollView keyboardShouldPersistTaps="handled" bottomOffset={bottomOffset} {...props} />;
}

/** Lifts its content (a bottom sheet) above the keyboard on both platforms. */
export function KeyboardAvoidingView(props: KeyboardAvoidingViewProps & { children?: React.ReactNode }) {
  if (!kc) return <RNKeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} {...props} />;
  return <kc.KeyboardAvoidingView behavior="padding" {...props} />;
}
