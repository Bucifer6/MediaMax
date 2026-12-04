/** Restart the server and wait for it to come back (Backups after a restore; Updates after Update now). */
import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { API_PREFIX, ApiError } from '@/api/client';
import { useAdminApi } from '@/api/admin';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { T } from '@/components/Text';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';
import { notify, showError } from './ui';

type Phase = 'idle' | 'waiting' | 'stuck' | 'back';

/**
 * While `active`, poll GET /system/info until the server went away and came back (or answers with `version`).
 * Calls onBack once it is back. `timeoutMs` turns the phase to 'stuck'.
 */
export function useServerComeback(active: boolean, opts: { version?: string | null; timeoutMs?: number; onBack?: () => void } = {}): [Phase, () => void] {
  const admin = useAdminApi();
  const base = admin.client.baseUrl;
  const [phase, setPhase] = useState<Phase>('idle');
  const [round, setRound] = useState(0);
  const { version, timeoutMs = 120000 } = opts;
  useEffect(() => {
    if (!active) {
      setPhase('idle');
      return;
    }
    setPhase('waiting');
    let stopped = false;
    let sawDown = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const started = Date.now();
    const tick = async () => {
      if (stopped) return;
      let info: { version?: string } | null = null;
      try {
        const ctl = new AbortController();
        const t = setTimeout(() => ctl.abort(), 4000);
        const r = await fetch(`${base}${API_PREFIX}/system/info`, { headers: { Accept: 'application/json' }, signal: ctl.signal });
        clearTimeout(t);
        info = r.ok ? ((await r.json()) as { version?: string }) : null;
      } catch {
        info = null;
      }
      if (stopped) return;
      if (!info) sawDown = true;
      const elapsed = Date.now() - started;
      const back = info && (version ? info.version === version : sawDown || elapsed > 15000);
      if (back) {
        setPhase('back');
        opts.onBack?.();
        return;
      }
      if (elapsed > timeoutMs) {
        setPhase('stuck');
        return;
      }
      timer = setTimeout(() => void tick(), 2000);
    };
    timer = setTimeout(() => void tick(), 2000);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, base, version, timeoutMs, round]);
  return [phase, () => setRound((r) => r + 1)];
}

/** Banner shown when a restore needs a restart: Restart now, then wait for the server. */
export function RestartBanner({ message, onBack }: { message: string; onBack?: () => void }) {
  const t = useTheme();
  const admin = useAdminApi();
  const [restarting, setRestarting] = useState(false);
  const [phase, retry] = useServerComeback(restarting, {
    onBack: () => {
      notify(tr('app.admin.serverBackOnline'));
      onBack?.();
    },
  });
  const restart = async () => {
    setRestarting(true);
    try {
      await admin.restart();
    } catch (e) {
      // The server may drop the connection as it exits; only a real error answer stops us.
      if (e instanceof ApiError && e.status !== 0 && e.status < 500) {
        showError(e);
        setRestarting(false);
      }
    }
  };
  if (phase === 'back') return null;
  const tone = phase === 'stuck' ? t.colors.warning : t.colors.primary;
  return (
    <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', gap: t.space.sm, alignItems: 'center', padding: t.space.md, borderRadius: t.radius, backgroundColor: t.alpha(tone, 0.12) }}>
      {phase === 'waiting' ? <ActivityIndicator color={tone} /> : <Icon name={phase === 'stuck' ? 'alert-circle-outline' : 'refresh'} color={tone} />}
      <View style={{ flex: 1, gap: 2 }}>
        <T weight="700">{phase === 'idle' ? tr('admin.backups.restartRequired') : phase === 'waiting' ? tr('admin.backups.restarting') : tr('admin.backups.theServerHasntCome')}</T>
        <T variant="small" tone="muted">
          {phase === 'idle' ? message : phase === 'waiting' ? tr('app.admin.waitingForServer') : tr('admin.backups.vibeRestartsItselfOnly')}
        </T>
      </View>
      {phase === 'idle' ? <Button icon="refresh" label={tr('admin.backups.restartNow')} size="sm" onPress={() => void restart()} /> : null}
      {phase === 'stuck' ? <Button label={tr('app.admin.checkAgain')} size="sm" variant="secondary" onPress={retry} /> : null}
    </View>
  );
}
