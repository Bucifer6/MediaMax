/**
 * Building blocks of the admin screens: a scrolling page with pull-to-refresh, cards and badges, dense list-style
 * form fields (text, number, switch, choice) that sit inside a SettingSection, a sticky save bar, a row's action menu,
 * the unsaved-changes guard, and the confirm / error / notice helpers.
 */
import { useIsFocused, usePreventRemove } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Alert, Platform, RefreshControl, TextInput, ToastAndroid, View, type HostInstance, type KeyboardTypeOptions, type StyleProp, type ViewStyle } from 'react-native';
import { showToast } from '@/components/Toast';
import { KeyboardAwareScrollView } from '@/components/KeyboardAware';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '@/components/Button';
import { Focusable } from '@/components/Focusable';
import { Icon, type IconName } from '@/components/Icon';
import { OptionSheet } from '@/components/OptionSheet';
import { Screen, ScreenHeader } from '@/components/Screen';
import { useBottomCover, useStackBottomSpace } from '@/components/StackSpace';
import { EmptyState, ErrorState, Loading } from '@/components/States';
import { T } from '@/components/Text';
import { useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';
import { clearPinnedFooter, setPinnedFooter } from '@/utils/footerSpace';
import { parseNumberInput, type NumberRules } from './form';

/* ------------------------------------------------------------------ */
/* Notices                                                             */
/* ------------------------------------------------------------------ */

/** Ask before a destructive or far-reaching action; resolves true when confirmed. */
export function confirmAction(title: string, message: string | undefined, confirmLabel: string, destructive = true): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(title, message, [
      { text: tr('player.cancel'), style: 'cancel', onPress: () => resolve(false) },
      { text: confirmLabel, style: destructive ? 'destructive' : 'default', onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) });
  });
}

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : typeof e === 'string' ? e : String(e);
}

/** A failed action. */
export function showError(e: unknown, title = tr('web.subtitleSearch.somethingWentWrong')) {
  Alert.alert(title, errorText(e));
}

/** A short confirmation that something worked: a toast (Android's own; on iPhone and iPad src/components/Toast.tsx), an alert on Apple TV. */
export function notify(message: string) {
  // (Two seconds are too short for more than a few words.)
  if (Platform.OS === 'android') ToastAndroid.show(message, message.length > 50 ? ToastAndroid.LONG : ToastAndroid.SHORT);
  else if (Platform.isTV || !showToast(message)) Alert.alert(message);
}

/**
 * Puts a screen reader on this text: what it was on has gone with an answer, and it would go on anywhere. Say what has happened after this, for what is being
 * said stops. Whoever writes somewhere by now stays there.
 */
export function readFrom(text: React.RefObject<HostInstance | null>) {
  if (text.current && !TextInput.State.currentlyFocusedInput()) AccessibilityInfo.sendAccessibilityEvent(text.current, 'focus');
}

export interface MenuAction {
  label: string;
  icon?: IconName;
  destructive?: boolean;
  onPress: () => void;
}

/**
 * A row's "more" menu as a sheet: an Alert shows only its first three buttons on Android. The chosen action runs once
 * the sheet has gone, so it can ask for confirmation or open another sheet (iOS shows no second one before then).
 * Render `sheet` once in the screen and call `open` from the row's button.
 */
export function useActionMenu() {
  // Kept while the sheet slides away, so it doesn't empty on the way out.
  const [menu, setMenu] = useState<{ title: string; actions: MenuAction[] } | null>(null);
  const [visible, setVisible] = useState(false);
  const next = useRef<(() => void) | null>(null);
  const run = () => {
    const f = next.current;
    next.current = null;
    f?.();
  };
  const sheet = (
    <OptionSheet
      visible={visible}
      title={menu?.title}
      options={(menu?.actions ?? []).map((a, i) => ({ key: i, label: a.label, icon: a.icon, destructive: a.destructive }))}
      onSelect={(i) => {
        next.current = menu?.actions[i]?.onPress ?? null;
        setVisible(false);
        if (Platform.OS !== 'ios') run();
      }}
      onClose={() => setVisible(false)}
      onDismiss={run}
    />
  );
  const open = (title: string, actions: MenuAction[]) => {
    setMenu({ title, actions });
    setVisible(true);
  };
  return { open, sheet };
}

/* ------------------------------------------------------------------ */
/* Unsaved changes                                                     */
/* ------------------------------------------------------------------ */

// A tab press closes the whole admin stack, which can hold more than one form with changes: one question for all.
let discardPrompt: { action: object; answer: Promise<boolean> } | null = null;

/**
 * Asks before a form with unsaved changes is left by any way out of its screen: Back, the swipe, Android's Back, or a
 * tab in the bottom bar. Pass false while a save is in flight, so the save's own navigation goes through. Returns a
 * function that lets the screen go without asking (after a delete, say): call it just before navigating. Off once the
 * session has ended: the sign-in screen replaces the app then, and nothing left here could be saved.
 */
export function useDiscardGuard(dirty: boolean): () => void {
  // Kept in step with the hook once the form is let go (it warns when they disagree).
  const [released, setReleased] = useState(false);
  const signedIn = useSession().status === 'signed-in';
  const signedInRef = useRef(signedIn);
  signedInRef.current = signedIn;
  const allow = usePreventRemove(dirty && !released && signedIn, ({ data, repeat }) => {
    // The sign-out redirect can arrive before the switch-off above reaches the router: let it through, unasked.
    if (!signedInRef.current) {
      setReleased(true);
      repeat();
      return;
    }
    const shared = discardPrompt?.action === data.action ? discardPrompt : null;
    const prompt = shared ?? (discardPrompt = { action: data.action, answer: confirmAction(tr('app.admin.discardChangesTitle'), tr('app.admin.discardChangesMessage'), tr('app.admin.discardChangesConfirm')) });
    void prompt.answer.then((ok) => {
      if (!ok) return;
      setReleased(true);
      // Only the form that asked carries on with the action; the others stand aside, so it runs once.
      if (shared) allow();
      else repeat();
    });
  });
  return useCallback(() => {
    setReleased(true);
    allow();
  }, [allow]);
}

/** Run an action with a busy flag, reporting failures; resolves to the action's result or undefined. */
export async function attempt<T>(fn: () => Promise<T>, setBusy?: (b: boolean) => void): Promise<T | undefined> {
  setBusy?.(true);
  try {
    return await fn();
  } catch (e) {
    showError(e);
    return undefined;
  } finally {
    setBusy?.(false);
  }
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export function AdminPage({
  title,
  titleRef,
  subtitle,
  right,
  children,
  refreshing,
  onRefresh,
  footer,
  loading,
  error,
  onRetry,
  scroll = true,
}: {
  title: string;
  /** For a page that puts a screen reader on its title (readFrom). */
  titleRef?: React.Ref<HostInstance>;
  subtitle?: string;
  right?: React.ReactNode;
  children?: React.ReactNode;
  refreshing?: boolean;
  onRefresh?: () => void;
  /** Pinned under the content (a save bar). */
  footer?: React.ReactNode;
  /** No data yet: a spinner instead of the content. */
  loading?: boolean;
  /** Loading failed (and there is no data). */
  error?: Error | string | null;
  onRetry?: () => void;
  scroll?: boolean;
}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const bottom = useStackBottomSpace(t.space.xxl);
  // A pinned footer sits above the app's bottom bar (tab bar and now-playing bar), or above the home indicator.
  const cover = useBottomCover();
  const body = loading ? (
    <Loading />
  ) : error ? (
    <ErrorState error={error} onRetry={onRetry} />
  ) : scroll ? (
    // Keeps the field being typed in above the keyboard (forms low on the page were hidden behind it).
    <KeyboardAwareScrollView
      contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: footer ? t.space.lg : bottom, gap: t.space.sm, width: '100%', maxWidth: 900, alignSelf: 'center' }}
      refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={t.colors.primary} colors={[t.colors.primary]} /> : undefined}
    >
      {children}
    </KeyboardAwareScrollView>
  ) : (
    <View style={{ flex: 1 }}>{children}</View>
  );
  return (
    <Screen>
      <ScreenHeader title={title} titleRef={titleRef} subtitle={subtitle} right={right} />
      <View style={{ flex: 1 }}>{body}</View>
      {footer && !loading && !error ? <PinnedFooter style={{ paddingBottom: cover > 0 ? cover : insets.bottom, backgroundColor: t.colors.background }}>{footer}</PinnedFooter> : null}
    </Screen>
  );
}

/** AdminPage's footer. Its height is reported while the screen is in front, so a toast sits above it rather than on Save. */
function PinnedFooter({ style, children }: { style: StyleProp<ViewStyle>; children: React.ReactNode }) {
  const focused = useIsFocused();
  const [owner] = useState(() => ({}));
  const height = useRef(0);
  useEffect(() => {
    if (!focused) return;
    setPinnedFooter(owner, height.current);
    return () => clearPinnedFooter(owner);
  }, [focused, owner]);
  return (
    <View
      style={style}
      onLayout={(e) => {
        height.current = e.nativeEvent.layout.height;
        if (focused) setPinnedFooter(owner, height.current);
      }}
    >
      {children}
    </View>
  );
}

/** Loading / error / empty handling around a query's data. */
export function Body<T>({ q, empty, children }: { q: { data: T | undefined; loading: boolean; error: Error | null; refresh: () => Promise<void> }; empty?: { when: (d: T) => boolean; title: string; message?: string; icon?: IconName }; children: (data: T) => React.ReactNode }) {
  if (q.data === undefined) {
    if (q.error) return <ErrorState error={q.error} onRetry={() => void q.refresh()} />;
    return <Loading style={{ paddingVertical: 80 }} />;
  }
  if (empty && empty.when(q.data)) return <EmptyState icon={empty.icon} title={empty.title} message={empty.message} />;
  return <>{children(q.data)}</>;
}

/** Section heading inside a page (outside cards). `ref`: for a section that puts a screen reader on it (readFrom). */
export function Heading({ children, right, ref }: { children: React.ReactNode; right?: React.ReactNode; ref?: React.Ref<HostInstance> }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: t.space.md, gap: t.space.sm }}>
      <T ref={ref} variant="caption" tone="muted" accessibilityRole="header" style={{ flex: 1, textTransform: 'uppercase', paddingHorizontal: t.space.sm }}>
        {children}
      </T>
      {right}
    </View>
  );
}

export function Card({ children, style, onPress, accessibilityLabel }: { children: React.ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void; accessibilityLabel?: string }) {
  const t = useTheme();
  const s: StyleProp<ViewStyle> = [{ padding: t.space.md, borderRadius: t.radius, backgroundColor: t.colors.surface, gap: t.space.sm }, style];
  if (onPress)
    return (
      <Focusable onPress={onPress} accessibilityRole="button" accessibilityLabel={accessibilityLabel} style={s}>
        {children}
      </Focusable>
    );
  return <View style={s}>{children}</View>;
}

export type Tone = 'muted' | 'primary' | 'success' | 'warning' | 'danger';

export function Badge({ label, tone = 'muted', icon }: { label: string; tone?: Tone; icon?: IconName }) {
  const t = useTheme();
  const c = tone === 'muted' ? t.colors.textMuted : tone === 'primary' ? t.colors.primary : t.colors[tone];
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999, backgroundColor: t.alpha(c, 0.14), alignSelf: 'flex-start' }}>
      {icon ? <Icon name={icon} size={11} color={c} /> : null}
      <T variant="caption" color={c} numberOfLines={1}>
        {label}
      </T>
    </View>
  );
}

export function Badges({ children }: { children: React.ReactNode }) {
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>{children}</View>;
}

/** Muted explanatory paragraph. */
export function Note({ children, tone, style }: { children: React.ReactNode; tone?: 'muted' | 'danger' | 'warning' | 'success'; style?: StyleProp<ViewStyle> }) {
  const t = useTheme();
  return (
    <View style={[{ paddingHorizontal: t.space.sm }, style]}>
      <T variant="small" tone={tone ?? 'muted'}>
        {children}
      </T>
    </View>
  );
}

/** A label / value line inside a card. */
export function KeyValue({ label, value, mono }: { label: string; value: React.ReactNode; mono?: boolean }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: t.space.sm, alignItems: 'flex-start' }}>
      <T variant="small" tone="muted" style={{ width: '38%' }}>
        {label}
      </T>
      <T variant="small" selectable style={{ flex: 1, fontFamily: mono ? Platform.select({ ios: 'Menlo', default: 'monospace' }) : undefined }}>
        {value}
      </T>
    </View>
  );
}

/** A row of buttons that wraps. */
export function Actions({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const t = useTheme();
  return <View style={[{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm, alignItems: 'center' }, style]}>{children}</View>;
}

/**
 * Sticky bottom bar with Save (and Discard) while a form has changes. Leaving the screen with changes asks first
 * (useDiscardGuard); pass `guard={false}` while the screen runs an action that leaves by itself (a delete).
 */
export function SaveBar({ dirty, saving, onSave, onDiscard, label, guard = true }: { dirty: boolean; saving?: boolean; onSave: () => void; onDiscard?: () => void; label?: string; guard?: boolean }) {
  const t = useTheme();
  useDiscardGuard(dirty && !saving && guard);
  // AdminPage puts its footer above the app's bottom bar or the home indicator.
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm, paddingHorizontal: t.space.gutter, paddingTop: t.space.sm, paddingBottom: t.space.sm, borderTopWidth: 0.5, borderTopColor: t.colors.border, backgroundColor: t.colors.background }}>
      <T variant="small" tone="muted" style={{ flex: 1 }} numberOfLines={1}>
        {dirty ? tr('app.admin.unsavedChanges') : tr('app.admin.allChangesSaved')}
      </T>
      {onDiscard && dirty ? <Button label={tr('app.admin.discard')} variant="ghost" size="sm" onPress={onDiscard} disabled={saving} /> : null}
      <Button label={label ?? tr('settings.audio.save')} size="sm" onPress={onSave} loading={saving} disabled={!dirty} />
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Fields (rows inside a SettingSection)                               */
/* ------------------------------------------------------------------ */

function FieldShell({ label, hint, children, error }: { label: string; hint?: string; children: React.ReactNode; error?: string }) {
  const t = useTheme();
  return (
    <View style={{ paddingHorizontal: t.space.md, paddingVertical: 10, gap: 4, borderBottomWidth: 0.5, borderBottomColor: t.colors.border }}>
      <T variant="small" weight="600">
        {label}
      </T>
      {children}
      {error ? (
        <T variant="caption" tone="danger">
          {error}
        </T>
      ) : hint ? (
        <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
          {hint}
        </T>
      ) : null}
    </View>
  );
}

function FieldInput(props: React.ComponentProps<typeof TextInput> & { mono?: boolean }) {
  const t = useTheme();
  const [focused, setFocused] = useState(false);
  const { mono, style, ...rest } = props;
  return (
    <TextInput
      placeholderTextColor={t.colors.textMuted}
      selectionColor={t.colors.primary}
      autoCapitalize="none"
      autoCorrect={false}
      {...rest}
      onFocus={(e) => {
        setFocused(true);
        rest.onFocus?.(e);
      }}
      onBlur={(e) => {
        setFocused(false);
        rest.onBlur?.(e);
      }}
      style={[
        {
          color: t.colors.text,
          fontSize: t.text.body,
          fontFamily: mono ? Platform.select({ ios: 'Menlo', default: 'monospace' }) : t.font,
          paddingVertical: 8,
          paddingHorizontal: 10,
          borderRadius: t.radius * 0.7,
          borderWidth: focused ? 2 : 1,
          borderColor: focused ? t.colors.primary : t.ink.border,
          backgroundColor: t.alpha(t.colors.text, t.dark ? 0.06 : 0.04),
          minHeight: 40,
          textAlignVertical: rest.multiline ? 'top' : 'center',
        },
        style,
      ]}
    />
  );
}

export function TextField({
  label,
  value,
  onChange,
  hint,
  placeholder,
  secure,
  mono,
  multiline,
  keyboardType,
  autoCapitalize,
  error,
  editable = true,
  maxLength,
}: {
  label: string;
  value: string | null | undefined;
  onChange: (v: string) => void;
  hint?: string;
  placeholder?: string;
  secure?: boolean;
  mono?: boolean;
  multiline?: boolean;
  keyboardType?: KeyboardTypeOptions;
  autoCapitalize?: 'none' | 'sentences' | 'words';
  error?: string;
  editable?: boolean;
  maxLength?: number;
}) {
  const [reveal, setReveal] = useState(false);
  const t = useTheme();
  return (
    <FieldShell label={label} hint={hint} error={error}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <View style={{ flex: 1 }}>
          <FieldInput
            accessibilityLabel={label}
            value={value ?? ''}
            onChangeText={onChange}
            placeholder={placeholder}
            secureTextEntry={secure && !reveal}
            mono={mono}
            multiline={multiline}
            numberOfLines={multiline ? 4 : 1}
            keyboardType={keyboardType}
            autoCapitalize={autoCapitalize ?? 'none'}
            editable={editable}
            maxLength={maxLength}
            style={multiline ? { minHeight: 88 } : undefined}
          />
        </View>
        {secure ? (
          <Focusable onPress={() => setReveal((r) => !r)} accessibilityRole="button" accessibilityLabel={reveal ? tr('app.admin.hide') : tr('app.admin.show')} style={{ padding: 6 }}>
            <Icon name={reveal ? 'eye-off-outline' : 'eye-outline'} size={20} color={t.colors.textMuted} />
          </Focusable>
        ) : null}
      </View>
    </FieldShell>
  );
}

/** Number field: keeps the typed text while editing, reports a parsed value (null for an empty nullable field). */
export function NumberField({ label, value, onChange, hint, placeholder, rules }: { label: string; value: number | null | undefined; onChange: (v: number | null) => void; hint?: string; placeholder?: string; rules?: NumberRules }) {
  const [text, setText] = useState(value == null ? '' : String(value));
  useEffect(() => {
    // Follow outside changes (a reset, a detection result) unless the text already means that value.
    setText((cur) => (parseNumberInput(cur, rules) === (value ?? (rules?.nullable ? null : undefined)) ? cur : value == null ? '' : String(value)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <FieldShell label={label} hint={hint}>
      <FieldInput
        accessibilityLabel={label}
        value={text}
        placeholder={placeholder}
        keyboardType={rules?.integer === false ? 'decimal-pad' : 'number-pad'}
        onChangeText={(s) => {
          setText(s);
          const v = parseNumberInput(s, rules);
          if (v !== undefined) onChange(v);
        }}
        onBlur={() => {
          const v = parseNumberInput(text, rules);
          setText(v == null ? '' : String(v));
        }}
      />
    </FieldShell>
  );
}

/** On/off row with an optional explanation under the label. */
export function SwitchField({ label, value, onChange, hint, disabled, icon }: { label: string; value: boolean; onChange: (v: boolean) => void; hint?: string; disabled?: boolean; icon?: IconName }) {
  const t = useTheme();
  return (
    <Focusable
      onPress={disabled ? undefined : () => onChange(!value)}
      disabled={disabled}
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled: !!disabled }}
      accessibilityLabel={label}
      accessibilityHint={hint}
      style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md, paddingHorizontal: t.space.md, paddingVertical: 11, borderBottomWidth: 0.5, borderBottomColor: t.colors.border, opacity: disabled ? 0.5 : 1 }}
    >
      {icon ? <Icon name={icon} size={20} color={t.colors.primary} /> : null}
      <View style={{ flex: 1, gap: 2 }}>
        <T weight="600" numberOfLines={3}>
          {label}
        </T>
        {hint ? (
          <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
            {hint}
          </T>
        ) : null}
      </View>
      <Icon name={value ? 'toggle' : 'toggle-outline'} size={34} color={value ? t.colors.primary : t.colors.textMuted} />
    </Focusable>
  );
}

export interface Choice<V> {
  value: V;
  label: string;
  description?: string;
}

/** A choice from a list (opens a picker sheet). `belongsTo`: whose setting it is, for a screen reader where the same field is there more than once. */
export function SelectField<V extends string | number | null>({ label, value, options, onChange, hint, icon, disabled, belongsTo }: { label: string; value: V; options: Choice<V>[]; onChange: (v: V) => void; hint?: string; icon?: IconName; disabled?: boolean; belongsTo?: string }) {
  const t = useTheme();
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.value === value);
  const keyOf = (v: V) => (v === null ? '\u0000' : String(v));
  return (
    <>
      <Focusable
        onPress={disabled ? undefined : () => setOpen(true)}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={`${label}, ${current?.label ?? ''}`}
        accessibilityHint={[belongsTo, hint].filter(Boolean).join('. ') || undefined}
        style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md, paddingHorizontal: t.space.md, paddingVertical: 11, borderBottomWidth: 0.5, borderBottomColor: t.colors.border, opacity: disabled ? 0.5 : 1 }}
      >
        {icon ? <Icon name={icon} size={20} color={t.colors.primary} /> : null}
        <View style={{ flex: 1, gap: 2 }}>
          <T weight="600" numberOfLines={2}>
            {label}
          </T>
          {hint ? (
            <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
              {hint}
            </T>
          ) : null}
        </View>
        <T variant="small" tone="muted" numberOfLines={2} style={{ maxWidth: '45%', textAlign: 'right' }}>
          {current?.label ?? (value == null ? '—' : String(value))}
        </T>
        <Icon name="chevron-down" size={16} color={t.colors.textMuted} />
      </Focusable>
      <OptionSheet
        visible={open}
        title={label}
        options={options.map((o) => ({ key: keyOf(o.value), label: o.label, description: o.description, selected: o.value === value }))}
        onSelect={(k) => {
          setOpen(false);
          const o = options.find((x) => keyOf(x.value) === k);
          if (o) onChange(o.value);
        }}
        onClose={() => setOpen(false)}
      />
    </>
  );
}

function ChipToggle({ label: l, on, onPress, disabled }: { label: string; on: boolean; onPress: () => void; disabled?: boolean }) {
  const t = useTheme();
  return (
    <Focusable
      onPress={disabled ? undefined : onPress}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on, disabled: !!disabled }}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: on ? t.colors.primary : t.ink.border, backgroundColor: on ? t.alpha(t.colors.primary, 0.15) : 'transparent', opacity: disabled ? 0.6 : 1 }}
    >
      {on ? <Icon name="checkmark" size={14} color={t.colors.primary} /> : null}
      <T variant="small" weight="600">
        {l}
      </T>
    </Focusable>
  );
}

/** Several on/off choices as chips (libraries, events). */
export function MultiSelectField({ label, options, selected, onChange, hint, allLabel }: { label: string; options: Choice<string>[]; selected: string[] | null; onChange: (v: string[] | null) => void; hint?: string; /** When set, null means "all" (shown as this chip). */ allLabel?: string }) {
  const isAll = selected === null;
  const toggle = (v: string) => {
    const cur = selected ?? options.map((o) => o.value);
    const next = cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v];
    onChange(allLabel && options.every((o) => next.includes(o.value)) ? null : next);
  };
  return (
    <FieldShell label={label} hint={hint}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingTop: 4 }}>
        {allLabel ? <ChipToggle label={allLabel} on={isAll} onPress={() => onChange(isAll ? [] : null)} /> : null}
        {options.map((o) => (
          <ChipToggle key={o.value} label={o.label} on={isAll || (selected ?? []).includes(o.value)} disabled={isAll && !!allLabel} onPress={() => toggle(o.value)} />
        ))}
        {!options.length ? <T variant="small" tone="muted">—</T> : null}
      </View>
    </FieldShell>
  );
}

/** A tappable row inside a section (navigation or an action), with an optional detail line. */
export function ActionRow({ icon, label, detail, onPress, destructive, busy, right, chevron = true }: { icon?: IconName; label: string; detail?: string; onPress?: () => void; destructive?: boolean; busy?: boolean; right?: React.ReactNode; chevron?: boolean }) {
  const t = useTheme();
  return (
    <Focusable
      onPress={busy ? undefined : onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={detail ? `${label}, ${detail}` : label}
      style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md, paddingHorizontal: t.space.md, paddingVertical: 12, borderBottomWidth: 0.5, borderBottomColor: t.colors.border }}
    >
      {icon ? <Icon name={icon} size={20} color={destructive ? t.colors.danger : t.colors.primary} /> : null}
      <View style={{ flex: 1, gap: 2 }}>
        <T weight="600" tone={destructive ? 'danger' : 'default'} numberOfLines={2}>
          {label}
        </T>
        {detail ? (
          <T variant="caption" tone="muted" numberOfLines={3} style={{ fontWeight: '400' }}>
            {detail}
          </T>
        ) : null}
      </View>
      {busy ? <ActivityIndicator color={t.colors.primary} /> : right ?? (onPress && chevron ? <Icon name="chevron-forward" size={18} color={t.colors.textMuted} /> : null)}
    </Focusable>
  );
}
