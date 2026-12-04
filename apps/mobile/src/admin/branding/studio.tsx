/** Shared state and pieces of the branding studio screens. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import type { Branding, Theme } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { useQuery } from '@/api/useQuery';
import { T } from '@/components/Text';
import { isDirty } from '@/admin/form';
import { contrast, contrastGrade, isDrawableColor } from '@/admin/brandingColors';
import { Badge, notify, showError, TextField } from '@/admin/ui';
import { useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';

/** The server's branding plus `publish(b)`: keep the answer of a branding call and re-theme this app with it. */
export function useBranding() {
  const admin = useAdminApi();
  const { refreshBranding } = useSession();
  const q = useQuery('admin:branding', () => admin.branding(), { staleMs: 0 });
  const { setData } = q;
  const publish = useCallback(
    (b: Branding) => {
      setData(() => b);
      void refreshBranding();
    },
    [setData, refreshBranding],
  );
  return { q, admin, publish };
}

function pick<K extends keyof Branding>(b: Branding, keys: readonly K[]): Pick<Branding, K> {
  const out = {} as Pick<Branding, K>;
  for (const k of keys) out[k] = b[k];
  return out;
}

/** Edit some top-level branding fields with a save bar; saving sends just those fields. */
export function useBrandingSlice<K extends keyof Branding>(keys: readonly K[]) {
  const { q, admin, publish } = useBranding();
  const keysRef = useRef(keys);
  const [orig, setOrig] = useState<Pick<Branding, K> | null>(null);
  const [draft, setDraft] = useState<Pick<Branding, K> | null>(null);
  const [saving, setSaving] = useState(false);
  const dirty = isDirty(orig, draft);
  useEffect(() => {
    // First load, and later server copies (pull to refresh, other admins) while nothing is edited.
    if (q.data && (!orig || !dirty)) {
      const p = pick(q.data, keysRef.current);
      setOrig(p);
      setDraft(p);
    }
  }, [q.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async (transform?: (d: Pick<Branding, K>) => Partial<Branding>) => {
    if (!draft) return;
    setSaving(true);
    try {
      const b = await admin.updateBranding(transform ? transform(draft) : draft);
      const p = pick(b, keysRef.current);
      setOrig(p);
      setDraft(p);
      publish(b);
      notify(tr('admin.branding.brandingPublishedToEvery'));
    } catch (e) {
      showError(e);
    } finally {
      setSaving(false);
    }
  };
  const set = <F extends K>(k: F, v: Branding[F]) => setDraft((d) => (d ? { ...d, [k]: v } : d));
  return { q, admin, publish, draft, set, setDraft, dirty, saving, save, discard: () => setDraft(orig) };
}

/** A small colour chip (a checkerboard-free square; undrawable values show a dashed outline). */
export function Swatch({ color, size = 22 }: { color: string; size?: number }) {
  const t = useTheme();
  const ok = isDrawableColor(color);
  return <View style={{ width: size, height: size, borderRadius: 6, backgroundColor: ok ? color : 'transparent', borderWidth: 1, borderColor: t.colors.border, borderStyle: ok ? 'solid' : 'dashed' }} />;
}

/** The four colours a theme is recognised by. */
export function ThemeSwatches({ theme, size = 18 }: { theme: Theme; size?: number }) {
  return (
    <View style={{ flexDirection: 'row', gap: 3 }}>
      {[theme.colors.background, theme.colors.surface, theme.colors.primary, theme.colors.accent].map((c, i) => (
        <Swatch key={i} color={c} size={size} />
      ))}
    </View>
  );
}

/** A CSS colour as text with a live swatch. */
export function ColorField({ label, value, onChange, editable = true }: { label: string; value: string; onChange: (v: string) => void; editable?: boolean }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: t.space.md }}>
      <Swatch color={value} size={28} />
      <View style={{ flex: 1 }}>
        <TextField label={label} value={value} onChange={onChange} mono editable={editable} error={value.trim() && !isDrawableColor(value) ? tr('app.admin.notAColour') : undefined} placeholder="#rrggbb" />
      </View>
    </View>
  );
}

/** "Text 12.3:1 AA" for a colour pair; nothing when either colour is not hex. */
export function ContrastBadge({ fg, bg, label }: { fg: string; bg: string; label: string }) {
  const r = contrast(fg, bg);
  if (r == null) return null;
  const g = contrastGrade(r);
  return <Badge tone={g === 'aa' ? 'success' : g === 'aaLarge' ? 'warning' : 'danger'} label={`${label} ${r.toFixed(1)}:1 ${g === 'aa' ? 'AA' : g === 'aaLarge' ? tr('admin.branding.aaLarge') : tr('admin.branding.fail')}`} />;
}

/** A muted explanatory paragraph. */
export function Hint({ children }: { children: React.ReactNode }) {
  return (
    <T variant="small" tone="muted" style={{ fontWeight: '400' }}>
      {children}
    </T>
  );
}
