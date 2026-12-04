import { useState } from 'react';
import { Share, View } from 'react-native';
import type { Invite, InviteTemplate, Library } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { SettingSection } from '@/components/SettingRow';
import { Sheet } from '@/components/Sheet';
import { T } from '@/components/Text';
import { inviteState } from '@/admin/form';
import { CONTENT_RATINGS, relativeTime } from '@/admin/format';
import { AdminPage, Badge, Badges, Body, Card, confirmAction, MultiSelectField, Note, NumberField, SelectField, showError, SwitchField, TextField } from '@/admin/ui';
import { useTheme } from '@/theme';
import { formatDate } from '@/utils/format';
import { t as tr } from '@/i18n';

const DEFAULT_TEMPLATE: InviteTemplate = { libraryIds: null, maxContentRating: null, allowLiveTv: true, allowDownloads: true, allowTranscode: true, allowDvr: false, allowRemote: true, maxStreams: null };

const EXPIRY = (): { value: number | null; label: string }[] => [
  { value: 1, label: tr('admin.invites.1Day') },
  { value: 7, label: tr('admin.invites.7Days') },
  { value: 30, label: tr('admin.invites.30Days') },
  { value: 90, label: tr('admin.invites.90Days') },
  { value: null, label: tr('settings.never') },
];

function share(url: string) {
  void Share.share({ message: url, url }).catch(() => undefined);
}

function NewInviteSheet({ visible, libraries, onClose, onCreated }: { visible: boolean; libraries: Library[]; onClose: () => void; onCreated: (i: Invite) => void }) {
  const admin = useAdminApi();
  const [note, setNote] = useState('');
  const [expires, setExpires] = useState<number | null>(7);
  const [maxUses, setMaxUses] = useState<number | null>(1);
  const [tpl, setTpl] = useState<InviteTemplate>(DEFAULT_TEMPLATE);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof InviteTemplate>(k: K, v: InviteTemplate[K]) => setTpl((x) => ({ ...x, [k]: v }));
  const submit = async () => {
    setBusy(true);
    try {
      const i = await admin.createInvite({ note: note.trim() || undefined, expiresInDays: expires, maxUses, template: tpl });
      setNote('');
      setTpl(DEFAULT_TEMPLATE);
      onCreated(i);
    } catch (e) {
      showError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet visible={visible} onClose={onClose} title={tr('admin.invites.newInvite')}>
      <View style={{ marginHorizontal: -16 }}>
        <SettingSection>
          <TextField label={tr('admin.invites.note')} hint={tr('admin.invites.onlyAdminsSeeThis')} placeholder={tr('admin.invites.forGrandma')} value={note} onChange={setNote} maxLength={200} autoCapitalize="sentences" />
          <SelectField label={tr('admin.invites.expiresAfter')} value={expires} options={EXPIRY()} onChange={setExpires} />
          <NumberField label={tr('admin.invites.maxUses')} hint={tr('admin.users.leaveEmptyForUnlimited')} placeholder={tr('admin.users.unlimited')} value={maxUses} rules={{ min: 1, nullable: true }} onChange={setMaxUses} />
        </SettingSection>
        <SettingSection title={tr('admin.invites.newUsersGet')}>
          <SelectField label={tr('admin.users.maximumContentRating')} value={tpl.maxContentRating} options={[{ value: null, label: tr('admin.users.unrestricted') }, ...CONTENT_RATINGS.map((r) => ({ value: r, label: r }))]} onChange={(v) => set('maxContentRating', v)} />
          <NumberField label={tr('admin.users.maxSimultaneousStreams')} hint={tr('admin.users.leaveEmptyForUnlimited')} placeholder={tr('admin.users.unlimited')} value={tpl.maxStreams} rules={{ min: 1, nullable: true }} onChange={(v) => set('maxStreams', v)} />
          <MultiSelectField label={tr('admin.users.libraryAccess')} allLabel={tr('admin.users.allLibrariesIncludingFuture')} options={libraries.map((l) => ({ value: l.id, label: l.name }))} selected={tpl.libraryIds} onChange={(v) => set('libraryIds', v)} />
          <SwitchField label={tr('nav.liveTv')} value={tpl.allowLiveTv} onChange={(v) => set('allowLiveTv', v)} />
          <SwitchField label={tr('admin.users.dvrRecording')} value={tpl.allowDvr} onChange={(v) => set('allowDvr', v)} />
          <SwitchField label={tr('admin.users.allowTranscoding')} hint={tr('admin.users.whenOffOnlyDirect')} value={tpl.allowTranscode} onChange={(v) => set('allowTranscode', v)} />
          <SwitchField label={tr('settings.downloads')} value={tpl.allowDownloads} onChange={(v) => set('allowDownloads', v)} />
          <SwitchField label={tr('admin.users.allowStreamingOutsideThe')} value={tpl.allowRemote} onChange={(v) => set('allowRemote', v)} />
        </SettingSection>
      </View>
      <Button label={tr('admin.invites.createInvite')} onPress={() => void submit()} loading={busy} disabled={tpl.libraryIds != null && tpl.libraryIds.length === 0} block />
    </Sheet>
  );
}

/** Invite links: who may join, with which access; share a link, delete one. */
export default function AdminInvites() {
  const t = useTheme();
  const admin = useAdminApi();
  const q = useQuery('admin:invites', () => admin.invites(), { staleMs: 0 });
  const libs = useQuery('admin:libraries', () => admin.libraries());
  const [creating, setCreating] = useState(false);
  const remove = async (i: Invite) => {
    if (!(await confirmAction(tr('admin.invites.deleteThisInvite'), tr('admin.invites.theLinkStopsWorking'), tr('admin.invites.deleteInvite')))) return;
    try {
      await admin.deleteInvite(i.code);
      q.setData((d) => (d ?? []).filter((x) => x.code !== i.code));
    } catch (e) {
      showError(e);
    }
  };
  const libName = (tplt: InviteTemplate) =>
    tplt.libraryIds === null ? tr('admin.serverImport.allLibraries') : tplt.libraryIds.length === 1 ? (libs.data ?? []).find((l) => l.id === tplt.libraryIds![0])?.name ?? tr('admin.invites.libraryCount', { count: 1 }) : tr('admin.invites.libraryCount', { count: tplt.libraryIds.length });
  return (
    <AdminPage title={tr('admin.users.invites')} right={<Button icon="add" size="sm" accessibilityLabel={tr('admin.invites.newInvite')} onPress={() => setCreating(true)} />} refreshing={q.refreshing} onRefresh={() => void q.refresh()}>
      <Note>{tr('admin.invites.shareALinkSo')}</Note>
      <Body q={q} empty={{ when: (d) => !d.length, title: tr('admin.invites.noInvitesYet'), message: tr('admin.invites.createAnInviteLink'), icon: 'link-outline' }}>
        {(invites) =>
          invites.map((i) => {
            const st = inviteState(i);
            const tone = st === 'active' ? 'success' : st === 'expired' ? 'danger' : 'muted';
            const label = st === 'active' ? tr('admin.invites.active') : st === 'expired' ? tr('admin.invites.expired') : tr('admin.invites.usedUp');
            return (
              <Card key={i.code} style={{ opacity: st === 'active' ? 1 : 0.7 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
                  <T weight="700" style={{ flex: 1 }} numberOfLines={1}>
                    {i.note || tr('admin.invites.invite')}
                  </T>
                  <Badge label={label} tone={tone} />
                </View>
                <T variant="small" selectable numberOfLines={2} tone="muted">
                  {i.url}
                </T>
                <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
                  {tr('admin.invites.used', { value: `${i.uses}${i.maxUses != null ? ` / ${i.maxUses}` : ''}` })} · {i.expiresAt ? `${Date.parse(i.expiresAt) < Date.now() ? tr('admin.invites.expired') : tr('admin.invites.expires')} ${formatDate(i.expiresAt)}` : tr('admin.invites.neverExpires')} · {tr('admin.serverImport.created')} {relativeTime(i.createdAt)}
                </T>
                <Badges>
                  <Badge label={libName(i.template)} />
                  {i.template.maxContentRating ? <Badge label={`≤ ${i.template.maxContentRating}`} /> : null}
                  {i.template.allowLiveTv ? <Badge label={tr('nav.liveTv')} /> : null}
                  {i.template.allowDvr ? <Badge label={tr('admin.branding.dvr')} /> : null}
                  {!i.template.allowTranscode ? <Badge label={tr('admin.invites.directPlayOnly')} /> : null}
                  {!i.template.allowDownloads ? <Badge label={tr('admin.invites.noDownloads')} /> : null}
                  {!i.template.allowRemote ? <Badge label={tr('admin.users.homeOnly')} tone="warning" /> : null}
                  {i.template.maxStreams != null ? <Badge label={tr('admin.invites.streams', { count: i.template.maxStreams })} /> : null}
                </Badges>
                <View style={{ flexDirection: 'row', gap: t.space.sm }}>
                  <Button icon="share-outline" label={tr('app.admin.shareLink')} size="sm" variant="secondary" onPress={() => share(i.url)} />
                  <Button icon="trash-outline" label={tr('item.delete')} size="sm" variant="ghost" onPress={() => void remove(i)} />
                </View>
              </Card>
            );
          })
        }
      </Body>
      <NewInviteSheet
        visible={creating}
        libraries={libs.data ?? []}
        onClose={() => setCreating(false)}
        onCreated={(i) => {
          q.setData((d) => [i, ...(d ?? [])]);
          setCreating(false);
          share(i.url);
        }}
      />
    </AdminPage>
  );
}
