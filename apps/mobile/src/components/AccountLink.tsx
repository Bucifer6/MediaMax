/**
 * Shared by the public account-link screens (app/invite/[code].tsx, app/set-password/[token].tsx): the frame, and
 * getting onto the server the link is for. A link carries that server as `?s=` (`kinora://invite/<code>?s=<server>`):
 * unless that is the server the app is already on, the app shows the address and asks before connecting, signed in
 * or not: a link is outside content, and connecting silently would let a crafted link put a look-alike server in
 * front of the sign-in form. It says when the address is none of the saved servers', and a link never changes the address
 * of a saved server (session.tsx addServer). Without `?s=` the link is for the server the app is on.
 */
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { View } from 'react-native';
import { Button } from '@/components/Button';
import { KeyboardAwareScrollView } from '@/components/KeyboardAware';
import { Screen, ScreenHeader } from '@/components/Screen';
import { EmptyState, Loading } from '@/components/States';
import { T } from '@/components/Text';
import { t as tr } from '@/i18n';
import { useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { linkServer, sameServer } from '@/utils/links';

const leave = () => (router.canGoBack() ? router.back() : router.replace('/'));

export function AccountLinkFrame({ title, children }: { title: string; children: React.ReactNode }) {
  const t = useTheme();
  return (
    <Screen>
      <ScreenHeader title={title} onBack={leave} />
      <KeyboardAwareScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ flexGrow: 1, padding: t.space.gutter, gap: t.space.md, maxWidth: t.isTV ? t.s(640) : 480, alignSelf: 'center', width: '100%' }}
      >
        {children}
      </KeyboardAwareScrollView>
    </Screen>
  );
}

/**
 * Renders `children` once the app is on the link's server (and has a client for it); until then the connecting
 * state, the "connect to this server?" question, or what went wrong.
 */
export function LinkServerGate({ param, children }: { param: string | string[] | undefined; children: React.ReactNode }) {
  const t = useTheme();
  const { servers, server, api, status, addServer } = useSession();
  const target = linkServer(param);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tried = useRef(false);
  const elsewhere = !!target && !tried.current && (!server || !sameServer(server.url, target));
  // Always confirm a server named by a link (see the file comment).
  const ask = elsewhere && status !== 'booting';
  const unknown = servers.length > 0 && !servers.some((s) => sameServer(s.url, target));

  const connect = async () => {
    tried.current = true;
    setBusy(true);
    setError(null);
    try {
      await addServer(target, { fromLink: true });
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('app.connect.couldNotConnect'));
    } finally {
      setBusy(false);
    }
  };


  if (error)
    return <EmptyState icon="cloud-offline-outline" title={tr('app.connect.couldNotConnect')} message={error} action={tr('web.discover.tryAgain')} onAction={() => void connect()} />;
  if (ask && !busy)
    return (
      <View style={{ gap: t.space.md }}>
        <T variant="heading">{tr(unknown ? 'app.connect.linkOtherAddress' : 'app.connect.connectToYourServer')}</T>
        <T tone="muted" selectable>
          {target}
        </T>
        {unknown ? <T tone="muted">{tr('app.connect.linkOtherAddressHint')}</T> : null}
        <Button label={tr('app.connect.connect')} icon="swap-horizontal" onPress={() => void connect()} hasTVPreferredFocus />
      </View>
    );
  if (busy || elsewhere || status === 'booting') return <Loading />;
  if (!server || !api)
    return <EmptyState icon="server-outline" title={tr('app.connect.connectToYourServer')} action={tr('app.connect.connect')} onAction={() => router.replace('/connect')} />;
  return <>{children}</>;
}
