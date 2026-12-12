/**
 * TV: "Use your phone as remote". Shows a QR code and a 6-character code (POST /pair/start, renewed when it runs
 * out); the phone opens it, signs in and becomes a touch-pad remote and second screen. Lists the paired phones
 * with Unpair. Guests (other accounts) are approved in a dialog wherever the TV is (state/session.tsx).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, View } from 'react-native';
import type { PairStartResponse, Pairing } from '@/api/types';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { QrCode } from '@/components/QrCode';
import { Screen, ScreenHeader } from '@/components/Screen';
import { T } from '@/components/Text';
import { useApi, useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { on } from '@/utils/events';
import { CODE_RETRY_MS, codeDeadline } from '@/utils/codeDeadline';
import { t as tr } from '@/i18n';
import { useStackBottomSpace } from '@/components/StackSpace';

const fmtCode = (c: string) => `${c.slice(0, 3)} ${c.slice(3)}`;

export default function PairPhoneScreen() {
  const t = useTheme();
  const bottomSpace = useStackBottomSpace(t.space.xxl * 2);
  const api = useApi();
  const { server } = useSession();
  const [start, setStart] = useState<(PairStartResponse & { until: number }) | null>(null);
  const [left, setLeft] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [pairings, setPairings] = useState<Pairing[]>([]);
  // One request for a code at a time, and a pause after one fails (server unreachable, too many codes): the countdown
  // below asks every second once the code has run out.
  const asking = useRef(false);
  const retryAt = useRef(0);

  const fresh = useCallback(async () => {
    if (asking.current) return;
    asking.current = true;
    setError(null);
    try {
      const res = await api.pairStart();
      // Counted from when the answer arrived, not by the TV's clock alone (codeDeadline).
      setStart({ ...res, until: codeDeadline(res.expiresAt, Date.now()) });
    } catch (e) {
      retryAt.current = Date.now() + CODE_RETRY_MS;
      setError(e instanceof Error ? e.message : tr('web.pairDialog.couldNotCreateA'));
    } finally {
      asking.current = false;
    }
  }, [api]);
  const loadPairings = useCallback(() => {
    api.pairings().then((p) => setPairings(p.filter((x) => x.role === 'tv')), () => undefined);
  }, [api]);

  useEffect(() => {
    void fresh();
    loadPairings();
  }, [fresh, loadPairings]);

  // Countdown; a new code when it runs out. Paired phones refresh every few seconds (a phone using the code).
  useEffect(() => {
    if (!start) return;
    const tick = () => {
      const s = Math.max(0, Math.round((start.until - Date.now()) / 1000));
      setLeft(s);
      if (s <= 0 && Date.now() >= retryAt.current) void fresh();
    };
    tick();
    const timer = setInterval(tick, 1000);
    const poll = setInterval(loadPairings, 4000);
    return () => {
      clearInterval(timer);
      clearInterval(poll);
    };
  }, [start, fresh, loadPairings]);
  // A phone just paired: the code is used up, show a new one for the next phone.
  useEffect(() => on('pairUpdated', () => {
    loadPairings();
    void fresh();
  }), [loadPairings, fresh]);

  const origin = (server?.url ?? '').replace(/\/+$/, '');
  const url = start ? `${origin}${start.path}` : '';
  const host = origin.replace(/^https?:\/\//, '');
  const qr = t.isTV ? t.s(300) : 240;

  return (
    <Screen>
      <ScreenHeader title={tr('player.phoneRemote')} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottomSpace, alignItems: 'center' }}>
        <View style={{ flexDirection: t.isTV ? 'row' : 'column', gap: t.space.xxl, alignItems: 'center', maxWidth: t.isTV ? t.s(1100) : 560, width: '100%' }}>
          <View style={{ padding: t.space.sm, backgroundColor: '#fff', borderRadius: t.radius }}>
            {start ? <QrCode value={url} size={qr} /> : <View style={{ width: qr, height: qr, alignItems: 'center', justifyContent: 'center' }}><Icon name={error ? 'alert-circle-outline' : 'qr-code-outline'} size={48} color="#000" /></View>}
          </View>
          <View style={{ flex: t.isTV ? 1 : undefined, gap: t.space.md }}>
            <T>{tr('app.pairphone.1PointYourPhones')}</T>
            <T>{tr('app.pairphone.2OpenTheLink')}</T>
            <T>{tr('app.pairphone.3YourPhoneBecomes')}</T>
            <T tone="muted">{tr('app.pairphone.orOpenAndType', { url: `${host}/pair` })}</T>
            <T variant="title" weight="800" style={{ letterSpacing: 6 }}>{start ? fmtCode(start.code) : '••• •••'}</T>
            {start ? <T variant="small" tone="muted">{tr('app.pairPhone.newCodeIn', { time: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` })}</T> : null}
            {error ? <T tone="danger">{error}</T> : null}
            <T variant="small" tone="muted">{tr('app.pairphone.someoneSignedInWith')}</T>
          </View>
        </View>
        {pairings.length ? (
          <View style={{ width: '100%', maxWidth: t.isTV ? t.s(1100) : 560, marginTop: t.space.xl, gap: t.space.sm }}>
            <T variant="heading">{tr('web.pairDialog.pairedPhones')}</T>
            {pairings.map((p) => (
              <View key={p.id} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md, padding: t.space.sm, borderRadius: t.radius, backgroundColor: t.colors.surface }}>
                <Icon name="phone-portrait-outline" />
                <View style={{ flex: 1 }}>
                  <T weight="700">{p.controllerDeviceName}</T>
                  <T variant="small" tone="muted">{p.crossUser ? tr('web.pairDialog.guest', { otherUserName: p.otherUserName }) : tr('web.setPassword.yourAccount')}{p.online ? ` ${tr('web.pairDialog.connected')}` : ''}</T>
                </View>
                <Button label={tr('web.phoneRemote.unpair')} icon="close" variant="ghost" size="sm" onPress={() => void api.unpair(p.id).then(loadPairings, () => undefined)} />
              </View>
            ))}
          </View>
        ) : null}
      </ScrollView>
    </Screen>
  );
}
