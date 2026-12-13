/**
 * "Join watch party": join a SyncPlay room by code without a video open. The
 * room's current item opens in the player as soon as it is known (on join, or
 * when the host sends `load`); the SyncPlay provider does the navigation.
 */
import { useEffect } from 'react';
import { ActivityIndicator, ScrollView, View } from 'react-native';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Screen, ScreenHeader } from '@/components/Screen';
import { EmptyState } from '@/components/States';
import { T } from '@/components/Text';
import { JoinForm, MemberList, RoomCode, SyncError } from '@/player/WatchTogether';
import { useSyncPlay } from '@/state/syncplay';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';
import { useStackBottomSpace } from '@/components/StackSpace';

export default function WatchPartyScreen() {
  const t = useTheme();
  const bottom = useStackBottomSpace(t.space.xl);
  const sync = useSyncPlay();
  const { hold } = sync;
  // Keep the room while this screen waits for the host.
  useEffect(() => hold(), [hold]);

  if (!sync.enabled) return <Screen><ScreenHeader title={tr('app.settings.joinWatchParty')} /><EmptyState icon="people-outline" title={tr('app.watchparty.watchTogetherIsOff')} message={tr('app.watchparty.yourServerHasWatch')} /></Screen>;

  return (
    <Screen>
      <ScreenHeader title={tr('app.settings.joinWatchParty')} />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: t.space.gutter, paddingBottom: bottom, gap: t.space.lg, alignItems: 'center' }}>
        <View style={{ width: '100%', maxWidth: t.isTV ? t.s(620) : 480, gap: t.space.lg }}>
          {sync.room ? (
            <>
              <RoomCode code={sync.room.code} />
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm, justifyContent: 'center' }}>
                <ActivityIndicator color={t.colors.primary} />
                <T tone="muted">{sync.room.itemId ? tr('app.watchparty.opening') : tr('app.watchparty.waitingForTheHost')}</T>
              </View>
              <MemberList room={sync.room} />
              <Button label={tr('web.match.leave')} icon="exit-outline" variant="secondary" onPress={sync.leave} hasTVPreferredFocus style={{ alignSelf: 'center' }} />
            </>
          ) : (
            <>
              <View style={{ alignItems: 'center', gap: t.space.sm }}>
                <View style={{ width: t.s(84), height: t.s(84), borderRadius: t.s(42), backgroundColor: t.alpha(t.colors.primary, 0.15), alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name="people" size={t.isTV ? t.s(40) : 38} color={t.colors.primary} />
                </View>
                <T variant="title" center>
                  {tr('player.together')}
                </T>
                <T tone="muted" center>
                  {tr('app.watchparty.enterThe5Letter')}
                </T>
              </View>
              <JoinForm autoFocus={!t.isTV} preferredFocus />
            </>
          )}
          <SyncError />
        </View>
      </ScrollView>
    </Screen>
  );
}
