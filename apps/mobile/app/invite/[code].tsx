/**
 * Sign-up from an invite link (web pages/Invite.tsx): `kinora://invite/<code>?s=<server>`. Public: opened by people
 * without an account. Creating the account signs this device in as the new user.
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

export default function InviteScreen() {
  const { s } = useLocalSearchParams<{ code: string; s?: string }>();
  return (
    <AccountLinkFrame title={tr('web.invite.createAccount')}>
      <LinkServerGate param={s}>
        <InviteForm />
      </LinkServerGate>
    </AccountLinkFrame>
  );
}

function InviteForm() {
  const t = useTheme();
  const { code } = useLocalSearchParams<{ code: string }>();
  const { api, user, branding, completeLogin } = useSession();
  const preview = useQuery(`invite:${code}`, (a) => account(a).invitePreview(code), { staleMs: 0 });
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const check = passwordCheck(password, confirm);
  const canSubmit = !!username.trim() && check.ok && !busy;

  const submit = async () => {
    if (!canSubmit || !api) return;
    setBusy(true);
    setError(null);
    try {
      const auth = await account(api).acceptInvite(code, { username: username.trim(), password, displayName: displayName.trim() || undefined });
      await completeLogin(auth);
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
        icon="mail-unread-outline"
        title={tr('web.invite.inviteUnavailable')}
        message={`${p.message ?? tr('web.invite.thisInviteLinkIs')} ${tr('web.invite.askWhoeverSentIt')}`}
        action={tr('web.invite.goToSignIn')}
        onAction={() => router.replace('/login')}
      />
    );
  const serverName = p.serverName || branding?.serverName || '';
  return (
    <View style={{ gap: t.space.md }}>
      <T variant="heading">
        {tr('web.invite.youreInvitedTo')} {serverName}
      </T>
      <T tone="muted">{tr('web.invite.createYourAccountTo')}</T>
      {user ? (
        <T variant="small" tone="muted">
          {tr('web.invite.youreSignedInAs')} {user.displayName || user.username}. {tr('web.invite.signsInAsNew')}
        </T>
      ) : null}
      <Input label={`${tr('settings.displayName')} (${tr('web.sourceForm.optional')})`} value={displayName} onChangeText={setDisplayName} textContentType="name" autoComplete="name" icon="happy-outline" />
      <Input label={tr('settings.security.username')} value={username} onChangeText={setUsername} autoCapitalize="none" autoCorrect={false} textContentType="username" icon="person-outline" />
      <Input label={tr('settings.password')} value={password} onChangeText={setPassword} secureTextEntry textContentType="newPassword" icon="lock-closed-outline" />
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
      <Button label={tr('web.invite.createAccount')} icon="person-add-outline" onPress={() => void submit()} loading={busy} disabled={!canSubmit} block size="lg" />
      {!user ? <Button label={`${tr('web.invite.alreadyHaveAnAccount')} ${tr('admin.branding.signIn')}`} variant="secondary" onPress={() => router.replace('/login')} block /> : null}
    </View>
  );
}
