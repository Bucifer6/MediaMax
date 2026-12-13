/**
 * Error boundary screen. The root one (exported as `ErrorBoundary` from app/_layout.tsx) replaces the whole app, so it
 * must not depend on the session, theme or any provider: plain React Native views, neutral dark colours. It can't
 * navigate (the Stack is gone with the crash), so it offers Try again and Restart. Full-screen routes have their own
 * boundary (ScreenErrorBoundary.tsx), drawn inside the Stack, which adds Close (`onLeave`): iOS full-screen modals can't
 * be swiped away, so without it a crash there left only Try again, which crashes again.
 */
import { reloadAppAsync } from 'expo';
import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { t as tr } from '@/i18n';

export function CrashScreen({ error, retry, onLeave }: { error: Error; retry: () => Promise<void>; /** Leave the crashed screen (route boundaries). */ onLeave?: () => void }) {
  const [focused, setFocused] = useState<'leave' | 'retry' | 'restart' | null>(null);
  const restart = () => {
    // A full JS reload starts the app from scratch (session boot included); fall back to re-rendering the tree.
    reloadAppAsync('error boundary').catch(() => void retry());
  };
  const tv = Platform.isTV;
  return (
    <View style={styles.root} accessibilityRole="alert">
      <Text style={[styles.title, tv && styles.titleTV]}>{tr('app.crash.title')}</Text>
      <Text style={[styles.body, tv && styles.bodyTV]}>{tr('app.crash.body')}</Text>
      <View style={styles.row}>
        {onLeave ? (
          // First and focused on TV: Try again re-renders the same screen, which usually crashes again.
          <Pressable
            onPress={onLeave}
            onFocus={() => setFocused('leave')}
            onBlur={() => setFocused(null)}
            hasTVPreferredFocus
            accessibilityRole="button"
            style={({ pressed }) => [styles.button, (pressed || focused === 'leave') && styles.focused]}
          >
            <Text style={styles.buttonText}>{tr('player.close')}</Text>
          </Pressable>
        ) : null}
        <Pressable
          onPress={() => void retry()}
          onFocus={() => setFocused('retry')}
          onBlur={() => setFocused(null)}
          hasTVPreferredFocus={!onLeave}
          accessibilityRole="button"
          style={({ pressed }) => [styles.button, styles.primary, (pressed || focused === 'retry') && styles.focused]}
        >
          <Text style={[styles.buttonText, styles.primaryText]}>{tr('app.crash.tryAgain')}</Text>
        </Pressable>
        <Pressable
          onPress={restart}
          onFocus={() => setFocused('restart')}
          onBlur={() => setFocused(null)}
          accessibilityRole="button"
          style={({ pressed }) => [styles.button, (pressed || focused === 'restart') && styles.focused]}
        >
          <Text style={styles.buttonText}>{tr('app.crash.restart')}</Text>
        </Pressable>
      </View>
      {__DEV__ ? (
        <Text style={styles.detail} numberOfLines={6}>
          {error?.message}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0b0b10', alignItems: 'center', justifyContent: 'center', padding: 32, gap: 16 },
  title: { color: '#fff', fontSize: 22, fontWeight: '800', textAlign: 'center' },
  titleTV: { fontSize: 40 },
  body: { color: 'rgba(255,255,255,0.75)', fontSize: 15, textAlign: 'center', maxWidth: 520 },
  bodyTV: { fontSize: 26, maxWidth: 900 },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 12, marginTop: 8 },
  button: { paddingHorizontal: 22, paddingVertical: 12, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.12)', borderWidth: 2, borderColor: 'transparent' },
  primary: { backgroundColor: '#fff' },
  focused: { borderColor: '#7aa7ff', transform: [{ scale: 1.05 }] },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  primaryText: { color: '#000' },
  detail: { color: 'rgba(255,255,255,0.45)', fontSize: 12, textAlign: 'center', marginTop: 16, maxWidth: 520 },
});
