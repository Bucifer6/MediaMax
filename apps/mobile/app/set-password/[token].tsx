/**
 * A one-time set-password link (web pages/SetPassword.tsx): `kinora://set-password/<token>?s=<server>`, handed out
 * for accounts moved over from Emby, Jellyfin or Plex. Public; choosing the password signs this device in.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { account } from '@/api/account';
import { useQuery } from '@/api/useQuery';
import { AccountLinkFrame, LinkServerGate } from '@/components/AccountLink';
import { Button } from '@/components/Button';
import { Input } from '@/components/Input';
import { EmptyState, ErrorState, Loading } from '@/components/States';
import { T } from '@/components/Text';
import { t as tr } from '@/i18n';
import { useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { passwordCheck } from '@/utils/links';
import { mark, markedParts } from '@/utils/richText';

export default function SetPasswordScreen() {
  const { s } = useLocalSearchParams<{ token: string; s?: string }>();
  return (
    <AccountLinkFrame title={tr('settings.newPassword')}>
      <LinkServerGate param={s}>
        <SetPasswordForm />
      </LinkServerGate>
    </AccountLinkFrame>
  );
}

function SetPasswordForm() {
  const t = useTheme();
  const { token } = useLocalSearchParams<{ token: string }>();
  const { api, branding, completeLogin } = useSession();
  const preview = useQuery(`password-link:${token}`, (a) => account(a).passwordLink(token), { staleMs: 0 });
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const check = passwordCheck(password, confirm);

  const submit = async () => {
    if (!check.ok || busy || !api) return;
    setBusy(true);
    setError(null);
    try {
      await completeLogin(await account(api).usePasswordLink(token, password));
      // Back to the app the link was opened over, if any (replace would stack a second tabs navigator on it).
      router.dismissTo('/(tabs)');
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('web.invite.somethingWentWrong'));
    } finally {
      setBusy(false);
    }
  };

  const p = preview.data;
  if (preview.loading && !p) return <Loading />;
  if (!p) return preview.error ? <ErrorState error={preview.error} onRetry={preview.refresh} /> : <Loading />;
  if (!p.valid)
    return (
      <EmptyState
        icon="key-outline"
        title={tr('web.setPassword.linkUnavailable')}
        message={`${p.message ?? tr('web.setPassword.thisLinkIsNot')} ${tr('web.setPassword.askYourServerAdministrator')}`}
        action={tr('web.invite.goToSignIn')}
        onAction={() => router.replace('/login')}
      />
    );
  return (
    <View style={{ gap: t.space.md }}>
      <T variant="heading">{tr('app.setPassword.welcomeTo', { server: p.serverName || branding?.serverName || 'Vibe' })}</T>
      <T tone="muted">
        {markedParts(tr('app.setPassword.accountReady', { username: mark(0) })).map((part, i) =>
          part === 0 ? (
            <T key={i} weight="700" tone="muted">
              {p.username}
            </T>
          ) : (
            part
          ),
        )}
      </T>
      <Input label={tr('settings.newPassword')} value={password} onChangeText={setPassword} secureTextEntry textContentType="newPassword" icon="lock-closed-outline" />
      <T variant="small" tone={check.tooShort ? 'danger' : 'muted'}>
        {tr('web.invite.atLeast8Characters')}
      </T>
      <Input label={tr('web.setupWizard.confirmPassword')} value={confirm} onChangeText={setConfirm} secureTextEntry textContentType="newPassword" returnKeyType="go" onSubmitEditing={() => void submit()} icon="lock-closed-outline" />
      {check.mismatch ? (
        <T variant="small" tone="danger">
          {tr('web.setupWizard.passwordsDontMatch')}
        </T>
      ) : null}
      {error ? (
        <T tone="danger" weight="600">
          {error}
        </T>
      ) : null}
      <Button label={tr('web.setPassword.setPasswordAndSign')} icon="log-in-outline" onPress={() => void submit()} loading={busy} disabled={!check.ok || busy} block size="lg" />
    </View>
  );
}
