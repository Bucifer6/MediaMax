/** Movie Match: start a session (phone or TV) or join one with the code shown on the host's screen. */
import { useState } from 'react';
import { Alert, ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import type { MatchContentKind, MatchRule } from '@/api/types';
import { decide, normalizeCode } from '@/api/decide';
import { useApi } from '@/state/session';
import { Button } from '@/components/Button';
import { Chip } from '@/components/Chip';
import { Input } from '@/components/Input';
import { Screen, ScreenHeader } from '@/components/Screen';
import { T } from '@/components/Text';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';
import { useStackBottomSpace } from '@/components/StackSpace';

export default function MatchStartScreen() {
  const t = useTheme();
  const bottom = useStackBottomSpace(t.space.xl);
  const api = useApi();
  const d = decide(api);
  const [kind, setKind] = useState<MatchContentKind>('movies');
  const [rule, setRule] = useState<MatchRule>('all');
  const [unwatched, setUnwatched] = useState(true);
  const [maxRuntime, setMaxRuntime] = useState<number | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<{ id: string }>) => {
    setBusy(true);
    try {
      const s = await fn();
      router.replace(`/match/${s.id}` as never);
    } catch (e) {
      Alert.alert(tr('nav.movieMatch'), (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <ScreenHeader title={tr('nav.movieMatch')} subtitle={tr('app.match.swipeTogetherFindA')} />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: t.space.gutter, paddingBottom: bottom, gap: t.space.lg }}>
        <View style={{ gap: t.space.sm }}>
          <T variant="heading">{tr('player.join')}</T>
          <T tone="muted">{tr('app.match.typeTheCodeOn')}</T>
          <Input value={code} onChangeText={(v) => setCode(normalizeCode(v))} placeholder={tr('app.match.codePlaceholder')} autoCapitalize="characters" autoCorrect={false} maxLength={8}
            style={{ fontSize: 26, letterSpacing: 6, textAlign: 'center' }} onSubmitEditing={() => code.length === 6 && run(() => d.joinMatch(code))} />
          <Button label={tr('player.join')} icon="people" disabled={code.length !== 6} loading={busy} onPress={() => run(() => d.joinMatch(code))} />
        </View>
        <View style={{ gap: t.space.sm }}>
          <T variant="heading">{tr('web.match.startASession')}</T>
          <View style={{ flexDirection: 'row', gap: t.space.sm, flexWrap: 'wrap' }}>
            {(['movies', 'shows', 'both'] as const).map((k) => <Chip key={k} label={k === 'movies' ? tr('admin.branding.movies') : k === 'shows' ? tr('web.requests.shows') : tr('web.match.both')} selected={kind === k} onPress={() => setKind(k)} />)}
          </View>
          <View style={{ flexDirection: 'row', gap: t.space.sm, flexWrap: 'wrap' }}>
            {[null, 90, 120].map((m) => <Chip key={String(m)} label={m ? tr('app.match.underMin', { value: m }) : tr('roulette.anyLength')} selected={maxRuntime === m} onPress={() => setMaxRuntime(m)} />)}
          </View>
          <View style={{ flexDirection: 'row', gap: t.space.sm, flexWrap: 'wrap' }}>
            <Chip label={tr('web.match.everyoneSaysYes')} selected={rule === 'all'} onPress={() => setRule('all')} />
            <Chip label={tr('app.match.majorityWins')} selected={rule === 'majority'} onPress={() => setRule('majority')} />
          </View>
          {/* In a row like the other chips: on its own it stretched across the whole screen. */}
          <View style={{ flexDirection: 'row' }}>
            <Chip label={tr('app.match.onlyThingsNobodyHas')} icon="eye-off-outline" selected={unwatched} onPress={() => setUnwatched((v) => !v)} />
          </View>
          <T variant="small" tone="muted">{tr('app.match.theStrictestProfileIn')}</T>
          {/* The TV usually hosts (phones join with its code): start there rather than on the greyed-out Join. */}
          <Button label={tr('web.match.startMatching')} icon="play" loading={busy} hasTVPreferredFocus={t.isTV} onPress={() => run(() => d.createMatch({ kind, rule, unwatchedByAll: unwatched, maxRuntimeMin: maxRuntime }))} />
        </View>
      </ScrollView>
    </Screen>
  );
}
