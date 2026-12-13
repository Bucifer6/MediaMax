import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import type { User } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Focusable } from '@/components/Focusable';
import { Icon } from '@/components/Icon';
import { Img } from '@/components/Img';
import { T } from '@/components/Text';
import { relativeTime } from '@/admin/format';
import { permissionSummary } from '@/admin/RequestAccess';
import { AdminPage, Badge, Badges, Body, Card, confirmAction, notify, showError, useActionMenu } from '@/admin/ui';
import { useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';

function Avatar({ u, size = 40 }: { u: User; size?: number }) {
  const t = useTheme();
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, overflow: 'hidden', backgroundColor: t.colors.primary, alignItems: 'center', justifyContent: 'center' }}>
      {u.avatarUrl ? (
        <Img path={u.avatarUrl} width={size * 2} style={{ width: '100%', height: '100%' }} />
      ) : (
        <T weight="700" color={t.colors.primaryText}>
          {(u.displayName || u.username).slice(0, 1).toUpperCase()}
        </T>
      )}
    </View>
  );
}

/** Users with their profiles under them; tap to edit, select several (not administrators) to bulk-edit. */
export default function AdminUsers() {
  const t = useTheme();
  const admin = useAdminApi();
  const { user: me } = useSession();
  const q = useQuery('admin:users', () => admin.users(), { staleMs: 0 });
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const owners = (q.data ?? []).filter((u) => !u.parentUserId);
  const profilesOf = (id: string) => (q.data ?? []).filter((u) => u.parentUserId === id);
  const selectable = owners.filter((u) => !u.isAdmin);

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const resetTotp = async (u: User) => {
    if (!(await confirmAction(tr('admin.users.resetTwoFactorFor', { displayName: u.displayName || u.username }), tr('admin.users.twoFactorAuthenticationIs'), tr('admin.users.resetTwoFactor')))) return;
    try {
      const updated = await admin.resetTotp(u.id);
      q.setData((d) => (d ?? []).map((x) => (x.id === u.id ? updated : x)));
      notify(tr('admin.users.twoFactorAuthenticationReset'));
    } catch (e) {
      showError(e);
    }
  };
  const remove = async (u: User) => {
    if (!(await confirmAction(tr('admin.users.deleteDisplayname', { displayName: u.displayName || u.username }), tr('admin.users.theirWatchHistoryAnd'), tr('admin.users.deleteUser')))) return;
    try {
      await admin.deleteUser(u.id);
      q.setData((d) => (d ?? []).filter((x) => x.id !== u.id && x.parentUserId !== u.id));
    } catch (e) {
      showError(e);
    }
  };
  const setDisabled = async (u: User, disabled: boolean) => {
    try {
      const updated = await admin.updateUser(u.id, { disabled });
      q.setData((d) => (d ?? []).map((x) => (x.id === u.id ? updated : x)));
    } catch (e) {
      showError(e);
    }
  };
  const menu = useActionMenu();
  const more = (u: User) =>
    menu.open(u.displayName || u.username, [
      { label: tr('common.edit'), icon: 'create-outline', onPress: () => router.push(`/admin/users/${u.id}` as never) },
      ...(u.id !== me?.id ? [{ label: u.disabled ? tr('app.admin.enableUser') : tr('app.admin.disableUser'), icon: u.disabled ? ('person-outline' as const) : ('person-remove-outline' as const), onPress: () => void setDisabled(u, !u.disabled) }] : []),
      ...(u.totpEnabled ? [{ label: tr('admin.users.resetTwoFactor'), icon: 'shield-outline' as const, onPress: () => void resetTotp(u) }] : []),
      ...(u.id !== me?.id ? [{ label: tr('item.delete'), icon: 'trash-outline' as const, destructive: true, onPress: () => void remove(u) }] : []),
    ]);

  return (
    <AdminPage
      title={tr('admin.serverSettings.users')}
      subtitle={selecting ? tr('admin.users.sizeSelected', { size: selected.size }) : undefined}
      right={
        <Button
          label={selecting ? tr('common.done') : tr('app.admin.select')}
          variant="ghost"
          size="sm"
          onPress={() => {
            setSelecting((s) => !s);
            setSelected(new Set());
          }}
        />
      }
      refreshing={q.refreshing}
      onRefresh={() => void q.refresh()}
      footer={
        selecting ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm, paddingHorizontal: t.space.gutter, paddingVertical: t.space.sm, borderTopWidth: 0.5, borderTopColor: t.colors.border }}>
            <Button label={selected.size === selectable.length && selectable.length ? tr('admin.users.clear') : tr('app.admin.selectAll')} variant="secondary" size="sm" onPress={() => setSelected(selected.size === selectable.length ? new Set() : new Set(selectable.map((u) => u.id)))} />
            <Button icon="create-outline" label={tr('admin.users.editPermissions')} size="sm" disabled={!selected.size} onPress={() => router.push({ pathname: '/admin/users/bulk', params: { ids: [...selected].join(',') } } as never)} />
          </View>
        ) : undefined
      }
    >
      {!selecting ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }}>
          <Button icon="person-add-outline" label={tr('admin.users.addUser')} size="sm" onPress={() => router.push('/admin/users/new' as never)} />
          <Button icon="settings-outline" label={tr('admin.users.defaultPermissions')} size="sm" variant="secondary" onPress={() => router.push('/admin/users/defaults' as never)} />
          <Button icon="link-outline" label={tr('admin.users.invites')} size="sm" variant="secondary" onPress={() => router.push('/admin/invites' as never)} />
        </View>
      ) : null}
      <Body q={q} empty={{ when: (d) => !d.length, title: tr('admin.users.noUsers'), icon: 'people-outline' }}>
        {() =>
          owners.map((u) => {
            const canSelect = selecting && !u.isAdmin;
            const on = selected.has(u.id);
            return (
              <View key={u.id} style={{ gap: 4 }}>
                <Card onPress={selecting ? (canSelect ? () => toggle(u.id) : undefined) : () => router.push(`/admin/users/${u.id}` as never)} accessibilityLabel={u.displayName || u.username} style={{ opacity: u.disabled ? 0.6 : 1, borderWidth: on ? 2 : 0, borderColor: t.colors.primary }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md }}>
                    {selecting ? <Icon name={on ? 'checkbox' : 'square-outline'} color={canSelect ? t.colors.primary : t.colors.border} /> : null}
                    <Avatar u={u} />
                    <View style={{ flex: 1, gap: 2 }}>
                      <T weight="700" numberOfLines={1}>
                        {u.displayName || u.username}
                        {u.id === me?.id ? ` · ${tr('admin.users.you')}` : ''}
                      </T>
                      <T variant="small" tone="muted" numberOfLines={1}>
                        @{u.username} · {tr('admin.users.lastSeen')} {relativeTime(u.lastSeenAt)}
                      </T>
                    </View>
                    {!selecting ? <Button icon="ellipsis-horizontal" variant="ghost" size="sm" accessibilityLabel={tr('item.actions')} onPress={() => more(u)} /> : null}
                  </View>
                  <Badges>
                    {u.isAdmin ? <Badge label={tr('nav.admin')} tone="primary" /> : null}
                    {u.disabled ? <Badge label={tr('admin.users.disabled')} tone="danger" /> : null}
                    {u.hasPin ? <Badge icon="lock-closed" label="PIN" /> : null}
                    {u.totpEnabled ? <Badge icon="shield-checkmark" label="2FA" tone="success" /> : null}
                    {u.maxStreams != null ? <Badge label={tr('admin.invites.streams', { count: u.maxStreams })} /> : null}
                    {u.allowRemote === false ? <Badge label={tr('admin.users.homeOnly')} tone="warning" /> : null}
                    {u.showOnSignIn ? <Badge label={tr('admin.users.onSignInScreen')} /> : null}
                    {!u.hasPassword ? <Badge label={tr('settings.profile')} /> : null}
                    <Badge label={u.libraryIds === null ? tr('admin.serverImport.allLibraries') : tr('admin.users.libraries', { libraryIds: u.libraryIds.length })} />
                    {u.maxContentRating ? <Badge label={`≤ ${u.maxContentRating}`} /> : null}
                    {u.allowLiveTv ? <Badge label={tr('nav.liveTv')} /> : null}
                    {u.allowDvr ? <Badge label={tr('admin.branding.dvr')} /> : null}
                    {!u.isAdmin && u.requestPermissions?.manageRequests ? <Badge label={tr('admin.users.requestManager')} tone="primary" /> : null}
                    {!u.isAdmin && u.requestQuotas ? <Badge label={tr('admin.users.customQuota')} /> : null}
                  </Badges>
                  {!u.isAdmin && u.requestPermissions ? (
                    <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
                      {permissionSummary(u.requestPermissions)}
                    </T>
                  ) : null}
                </Card>
                {profilesOf(u.id).map((p) => (
                  <Focusable key={p.id} onPress={selecting ? undefined : () => router.push(`/admin/users/${p.id}` as never)} accessibilityRole="button" accessibilityLabel={p.displayName} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm, marginLeft: t.space.xl, padding: t.space.sm, borderRadius: t.radius, backgroundColor: t.colors.surface, opacity: p.disabled ? 0.6 : 1 }}>
                    <Avatar u={p} size={30} />
                    <View style={{ flex: 1 }}>
                      <T weight="600" numberOfLines={1}>
                        {p.displayName}
                      </T>
                      <T variant="caption" tone="muted" numberOfLines={1} style={{ fontWeight: '400' }}>
                        {p.isKids ? tr('admin.users.kidsProfile') : tr('settings.profile')}
                        {p.maxContentRating ? ` · ≤ ${p.maxContentRating}` : ''} · {relativeTime(p.lastSeenAt)}
                      </T>
                    </View>
                    {!selecting ? <Icon name="chevron-forward" size={16} color={t.colors.textMuted} /> : null}
                  </Focusable>
                ))}
              </View>
            );
          })
        }
      </Body>
      {menu.sheet}
    </AdminPage>
  );
}
