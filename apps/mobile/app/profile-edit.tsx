/**
 * Add or edit a profile of this account (the account owner only; web components/ProfileEditor.tsx): name, avatar
 * (built-in, colour or an uploaded picture), kids profile and theme, PIN, audio / subtitle language, maturity
 * limit, library access, Live TV / downloads, and request rights. `?id=` edits that profile, without it a new one
 * is made.
 */
import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Platform, ScrollView, View } from 'react-native';
import type { BuiltinAvatar, Library, Profile, RequestPermissionLevel, RequestPermissions } from '@/api/types';
import { account } from '@/api/account';
import { errorText, notify, showError } from '@/admin/ui';
import { Chip } from '@/components/Chip';
import { Icon } from '@/components/Icon';
import { OptionSheet } from '@/components/OptionSheet';
import { SettingSection } from '@/components/SettingRow';
import { LOCKED_REQUEST_PERMISSIONS, PROFILE_COLORS, PROFILE_LANGUAGES, RATING_CHOICES, toggleLibrary, withKids } from '@/utils/profiles';
import { Button } from '@/components/Button';
import { Focusable } from '@/components/Focusable';
import { Img } from '@/components/Img';
import { Input } from '@/components/Input';
import { PinPad } from '@/components/PinPad';
import { Screen, ScreenHeader } from '@/components/Screen';
import { SettingRow } from '@/components/SettingRow';
import { ErrorState } from '@/components/States';
import { T } from '@/components/Text';
import { useApi } from '@/state/session';
import { useTheme } from '@/theme';
import { useBackHandler } from '@/tv';
import { t as tr, type MessageKey } from '@/i18n';
import { useStackBottomSpace } from '@/components/StackSpace';

type PermKind = 'movie' | 'show' | 'movie4k' | 'show4k' | 'music' | 'book';
const PERM_ROWS: { key: PermKind; label: () => string }[] = [
  { key: 'movie', label: () => tr('admin.branding.movies') },
  { key: 'show', label: () => tr('web.requests.shows') },
  { key: 'movie4k', label: () => tr('admin.requestPermissionsEditor.moviesIn4k') },
  { key: 'show4k', label: () => tr('admin.requestPermissionsEditor.showsIn4k') },
  { key: 'music', label: () => tr('settings.music') },
  { key: 'book', label: () => tr('admin.serverSettings.books') },
];
/** Spoken names of the profile colours (PROFILE_COLORS), instead of their hex codes. */
const COLOR_NAMES: Record<string, MessageKey> = {
  '#e50914': 'app.profileedit.colorRed',
  '#f5b700': 'app.profileedit.colorGold',
  '#2a9d8f': 'app.profileedit.colorTeal',
  '#4361ee': 'app.profileedit.colorBlue',
  '#7b2cbf': 'app.profileedit.colorPurple',
  '#ef476f': 'app.profileedit.colorPink',
  '#06d6a0': 'app.profileedit.colorMint',
  '#ff7a59': 'app.profileedit.colorCoral',
  '#8d6e63': 'app.profileedit.colorBrown',
  '#48cae4': 'app.profileedit.colorSky',
};
const PERM_LEVELS: { value: RequestPermissionLevel; label: () => string }[] = [
  { value: 'none', label: () => tr('admin.requestPermissionsEditor.cantRequest') },
  { value: 'request', label: () => tr('admin.requestPermissionsEditor.needsApproval') },
  { value: 'auto', label: () => tr('admin.requestPermissionsEditor.approvedAutomatically') },
];

export default function ProfileEditScreen() {
  const t = useTheme();
  const bottomSpace = useStackBottomSpace(t.space.xxl);
  const api = useApi();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const [existing, setExisting] = useState<Profile | null>(null);
  const [avatars, setAvatars] = useState<BuiltinAvatar[]>([]);
  const [name, setName] = useState('');
  const [avatarId, setAvatarId] = useState<string | null>(null);
  const [kids, setKids] = useState(false);
  const [color, setColor] = useState<string | null>(null);
  const [language, setLanguage] = useState('');
  const [maxRating, setMaxRating] = useState<string | null>(null);
  const [hideUnrated, setHideUnrated] = useState(false);
  const [hideExplicit, setHideExplicit] = useState(false);
  const [kidsTheme, setKidsTheme] = useState(false);
  const [allowLiveTv, setAllowLiveTv] = useState(true);
  const [allowDownloads, setAllowDownloads] = useState(true);
  const [libraryIds, setLibraryIds] = useState<string[] | null>(null);
  const [perms, setPerms] = useState<RequestPermissions | null>(null);
  const [libraries, setLibraries] = useState<Library[]>([]);
  const [upload, setUpload] = useState<{ uri: string; name: string; type: string } | null>(null);
  const [sheet, setSheet] = useState<'language' | 'rating' | null>(null);
  // PIN: unchanged (null), being entered ('' / digits), or removed.
  const [pinMode, setPinMode] = useState<'keep' | 'set' | 'remove'>('keep');
  const [pin, setPin] = useState('');
  // The first entry while the PIN is typed a second time to confirm it.
  const [firstPin, setFirstPin] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!!id);

  useEffect(() => {
    void api.avatars().then(setAvatars).catch(() => undefined);
    void api.libraries().then(setLibraries).catch(() => undefined);
    if (!id) return;
    api
      .manageableProfiles()
      .then((list) => {
        const p = list.find((x) => x.id === id) ?? null;
        setExisting(p);
        if (p) {
          setName(p.displayName);
          setAvatarId(p.avatarId);
          setKids(p.isKids);
          setColor(p.color);
          setLanguage(p.language ?? '');
          setMaxRating(p.maxContentRating);
          setHideUnrated(p.hideUnrated);
          setHideExplicit(p.hideExplicit ?? false);
          setKidsTheme(p.themeId === 'kids');
          setAllowLiveTv(p.allowLiveTv);
          setAllowDownloads(p.allowDownloads);
          setLibraryIds(p.libraryIds);
          setPerms(p.requestPermissions);
        }
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false));
  }, [api, id]);

  // Back from the PIN step returns to the form with every other edit kept.
  const leavePin = () => {
    setPinMode('keep');
    setPin('');
    setFirstPin(null);
  };
  useBackHandler(() => {
    if (pinMode !== 'set') return false;
    leavePin();
    return true;
  });
  // The confirmed PIN saves the profile, so a missing name is caught before the PIN pad (in a notice: the form's
  // error line sits by Save, far below).
  const startPin = () => {
    if (!name.trim()) return notify(tr('web.profileEditor.giveTheProfileA'));
    setError(null);
    setPinMode('set');
  };
  const onPin = (v: string) => {
    setPin('');
    if (firstPin === null) {
      setFirstPin(v);
      setError(null);
    } else if (v !== firstPin) {
      setFirstPin(null);
      setError(tr('app.profileedit.pinsDontMatch'));
    } else void save(v);
  };

  const save = async (pinValue?: string) => {
    const displayName = name.trim();
    if (!displayName) return setError(tr('web.profileEditor.giveTheProfileA'));
    setBusy(true);
    setError(null);
    const fail = (message: string) => {
      setError(message);
      // From the PIN step the form opens at its top, out of sight of the message by the Save button.
      if (pinValue) showError(message);
      leavePin();
    };
    try {
      const pinField = pinValue ? { pin: pinValue } : pinMode === 'remove' ? { pin: null } : {};
      const body = {
        displayName,
        color,
        isKids: kids,
        kidsTheme,
        hideUnrated,
        hideExplicit,
        allowLiveTv,
        allowDownloads,
        language: language || null,
        maxContentRating: maxRating,
        libraryIds,
        requestPermissions: perms,
        ...(upload ? {} : { avatarId }),
        ...pinField,
      };
      const saved = existing ? await api.updateProfile(existing.id, body) : await api.createProfile(body);
      // It exists from here on: trying again after a failed upload updates it instead of adding a second one.
      setExisting(saved);
      if (upload) {
        try {
          await account(api).uploadProfileAvatar(saved.id, upload);
        } catch (e) {
          return fail(tr('app.profileedit.pictureNotUploaded', { error: errorText(e) }));
        }
      }
      router.back();
    } catch (e) {
      fail(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = () => {
    if (!existing) return;
    Alert.alert(tr('admin.users.deleteDisplayname', { displayName: existing.displayName }), tr('app.profileEdit.deletedToo'), [
      { text: tr('player.cancel'), style: 'cancel' },
      {
        text: tr('item.delete'),
        style: 'destructive',
        onPress: () => {
          void api.deleteProfile(existing.id).then(() => router.back()).catch((e) => setError(e instanceof Error ? e.message : String(e)));
        },
      },
    ]);
  };

  const onKids = (on: boolean) => {
    const next = withKids({ isKids: kids, kidsTheme, hideUnrated, hideExplicit, maxContentRating: maxRating, requestPermissions: perms }, on);
    setKids(next.isKids);
    setKidsTheme(next.kidsTheme);
    setHideUnrated(next.hideUnrated);
    setHideExplicit(next.hideExplicit ?? hideExplicit);
    setMaxRating(next.maxContentRating);
    setPerms(next.requestPermissions);
  };
  const pickPicture = async () => {
    if (Platform.isTV) return;
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const picker = require('expo-image-picker') as typeof import('expo-image-picker');
      const res = await picker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.85 });
      const asset = res.canceled ? null : res.assets?.[0];
      if (!asset) return;
      const type = asset.mimeType ?? 'image/jpeg';
      setUpload({ uri: asset.uri, name: asset.fileName ?? `avatar.${type.split('/')[1] ?? 'jpg'}`, type });
      setAvatarId(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const setPerm = (p: Partial<RequestPermissions>) => setPerms((cur) => ({ ...(cur ?? LOCKED_REQUEST_PERMISSIONS), ...p }));
  const tile = t.isTV ? t.s(96) : 64;
  if (loading) return <Screen><ActivityIndicator style={{ marginTop: t.space.xxl }} color={t.colors.primary} /></Screen>;
  // Editing a profile that is gone (deleted on another device) or could not be loaded: say so, instead of quietly
  // turning into "Add profile" and creating a new one on Save.
  if (id && !existing) {
    return (
      <Screen>
        <ScreenHeader title={tr('settings.profiles')} />
        <ErrorState error={error ?? tr('app.profileedit.profileNotFound')} />
      </Screen>
    );
  }

  if (pinMode === 'set') {
    return (
      <Screen>
        <ScreenHeader title={firstPin === null ? tr('app.profileedit.chooseAPin') : tr('app.profileedit.confirmPin')} subtitle={tr('app.profileedit.4DigitsAskedWhen')} onBack={leavePin} />
        <View style={{ alignItems: 'center', gap: t.space.lg, marginTop: t.space.lg }}>
          <PinPad
            value={pin}
            onChange={(v) => {
              setPin(v);
              if (v && error) setError(null);
            }}
            length={4}
            onComplete={onPin}
            error={error}
          />
          {busy ? <ActivityIndicator color={t.colors.primary} /> : null}
          {error ? <T tone="danger">{error}</T> : null}
        </View>
      </Screen>
    );
  }

  return (
    <Screen>
      <ScreenHeader title={existing ? tr('web.profileEditor.edit', { displayName: existing.displayName }) : tr('settings.profiles.addProfile')} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottomSpace, gap: t.space.lg, maxWidth: t.isTV ? t.s(1100) : undefined }}>
        <Input label={tr('settings.profiles.name')} value={name} onChangeText={setName} placeholder={tr('app.profileedit.whosThisFor')} autoFocus={!existing && !t.isTV} maxLength={40} returnKeyType="done" />
        {avatars.length ? (
          <View style={{ gap: t.space.sm }}>
            <T variant="small" tone="muted" weight="700">{tr('web.profileEditor.avatar')}</T>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }}>
              {avatars.map((a) => (
                <Focusable
                  key={a.id}
                  onPress={() => {
                    setAvatarId(a.id);
                    setColor(a.color);
                    setUpload(null);
                  }}
                  ringRadius={tile * 0.3}
                  accessibilityLabel={`${tr('web.profileEditor.avatar')} ${a.name}${avatarId === a.id ? tr('app.profileedit.selected') : ''}`}
                  style={{ width: tile, height: tile, borderRadius: tile * 0.26, overflow: 'hidden', backgroundColor: a.color, borderWidth: 3, borderColor: !upload && avatarId === a.id ? t.colors.primary : 'transparent' }}
                >
                  <Img path={a.url} width={tile * 2} style={{ width: '100%', height: '100%' }} />
                </Focusable>
              ))}
              {!t.isTV ? (
                <Focusable
                  onPress={() => void pickPicture()}
                  accessibilityRole="button"
                  accessibilityLabel={tr('web.profileEditor.uploadAPicture')}
                  style={{ width: tile, height: tile, borderRadius: tile * 0.26, overflow: 'hidden', backgroundColor: t.colors.surfaceAlt, alignItems: 'center', justifyContent: 'center', borderWidth: 3, borderColor: upload ? t.colors.primary : 'transparent' }}
                >
                  {upload ? <Image source={{ uri: upload.uri }} style={{ width: '100%', height: '100%' }} contentFit="cover" /> : <Icon name="cloud-upload-outline" color={t.colors.textMuted} />}
                </Focusable>
              ) : null}
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }} accessibilityRole="radiogroup" accessibilityLabel={tr('substyle.field.color')}>
              {PROFILE_COLORS.map((c) => (
                <Focusable
                  key={c}
                  onPress={() => setColor(c)}
                  ringRadius={999}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: color === c }}
                  accessibilityLabel={COLOR_NAMES[c] ? tr(COLOR_NAMES[c]) : c}
                  style={{ width: t.isTV ? t.s(40) : 30, height: t.isTV ? t.s(40) : 30, borderRadius: 999, backgroundColor: c, borderWidth: 3, borderColor: color === c ? t.colors.text : 'transparent' }}
                >
                  <View />
                </Focusable>
              ))}
            </View>
          </View>
        ) : null}
        <View>
          <SettingRow icon="happy-outline" label={tr('admin.users.kidsProfile')} value={tr('app.profileedit.familyFriendlyTitlesOnly')} toggle={kids} onToggle={onKids} />
          {kids ? <SettingRow icon="color-palette-outline" label={tr('web.profileEditor.kidsTheme')} toggle={kidsTheme} onToggle={setKidsTheme} /> : null}
          {existing?.hasPin && pinMode !== 'remove' ? (
            <>
              <SettingRow icon="keypad-outline" label={tr('app.profileedit.changePin')} onPress={startPin} />
              <SettingRow icon="lock-open-outline" label={tr('settings.removePin')} onPress={() => setPinMode('remove')} />
            </>
          ) : (
            <SettingRow icon="lock-closed-outline" label={pinMode === 'remove' ? tr('app.profileedit.pinWillBeRemoved') : tr('app.profileedit.addAPin')} onPress={startPin} />
          )}
        </View>
        <SettingSection>
          <SettingRow icon="language-outline" label={tr('web.profileEditor.audioSubtitleLanguage')} value={PROFILE_LANGUAGES.find(([v]) => v === language)?.[1] ?? tr('settings.serverDefault')} onPress={() => setSheet('language')} />
          <SettingRow icon="shield-half-outline" label={tr('web.profileEditor.maturityRatingLimit')} value={RATING_CHOICES.find((r) => r.value === maxRating)?.label() ?? tr('admin.serverSettings.noLimit')} onPress={() => setSheet('rating')} />
          {maxRating ? <SettingRow icon="eye-off-outline" label={tr('web.profileEditor.hideUnratedTitles')} toggle={hideUnrated} onToggle={setHideUnrated} /> : null}
          <SettingRow icon="musical-notes-outline" label={tr('profiles.skipExplicit')} toggle={hideExplicit} onToggle={setHideExplicit} />
          <SettingRow icon="tv-outline" label={tr('nav.liveTv')} toggle={allowLiveTv} onToggle={setAllowLiveTv} />
          <SettingRow icon="download-outline" label={tr('settings.downloads')} toggle={allowDownloads} onToggle={setAllowDownloads} />
        </SettingSection>
        {libraries.length ? (
          <View style={{ gap: t.space.sm }}>
            <T variant="small" tone="muted" weight="700">
              {tr('nav.libraries')}
            </T>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }}>
              {libraries.map((l) => (
                <Chip key={l.id} label={l.name} toggle selected={libraryIds === null || libraryIds.includes(l.id)} onPress={() => setLibraryIds((cur) => toggleLibrary(cur, libraries.map((x) => x.id), l.id))} />
              ))}
            </View>
          </View>
        ) : null}
        <SettingSection title={tr('admin.branding.requests')}>
          <SettingRow icon="people-outline" label={tr('web.profileEditor.sameAsTheAccount')} toggle={perms === null} onToggle={(on) => setPerms(on ? null : LOCKED_REQUEST_PERMISSIONS)} />
          {perms ? (
            <>
              <SettingRow icon="flag-outline" label={tr('admin.requestPermissionsEditor.reportIssues')} toggle={perms.reportIssues} onToggle={(v) => setPerm({ reportIssues: v })} />
              <SettingRow icon="bookmark-outline" label={tr('admin.requestPermissionsEditor.autoRequestFromWatchlist')} toggle={perms.watchlistAutoRequest} onToggle={(v) => setPerm({ watchlistAutoRequest: v })} />
            </>
          ) : null}
        </SettingSection>
        {perms ? (
          <View style={{ gap: t.space.sm, marginTop: -t.space.sm }}>
            {PERM_ROWS.map((r) => (
              <View key={r.key} style={{ gap: t.space.xs }}>
                <T variant="small" weight="700">
                  {r.label()}
                </T>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }}>
                  {PERM_LEVELS.map((lv) => (
                    <Chip key={lv.value} label={lv.label()} selected={perms[r.key] === lv.value} onPress={() => setPerm({ [r.key]: lv.value })} />
                  ))}
                </View>
              </View>
            ))}
            <T variant="small" tone="muted">
              {tr('web.profileEditor.aProfileCanNever')}
            </T>
          </View>
        ) : (
          <T variant="small" tone="muted" style={{ marginTop: -t.space.sm }}>
            {tr('web.profileEditor.thisProfileCanRequest')}
          </T>
        )}
        {error ? <T tone="danger">{error}</T> : null}
        <View style={{ flexDirection: 'row', gap: t.space.sm, flexWrap: 'wrap' }}>
          <Button label={busy ? tr('admin.guideAdmin.saving') : existing ? tr('settings.audio.save') : tr('settings.profiles.addProfile')} icon="checkmark" onPress={() => void save()} disabled={busy} />
          {existing ? <Button label={tr('web.profileEditor.deleteProfile')} icon="trash-outline" variant="ghost" onPress={remove} /> : null}
        </View>
      </ScrollView>
      <OptionSheet
        visible={sheet === 'language'}
        title={tr('web.profileEditor.audioSubtitleLanguage')}
        options={[{ key: '', label: tr('settings.serverDefault'), selected: !language }, ...PROFILE_LANGUAGES.map(([v, l]) => ({ key: v, label: l, selected: language === v }))]}
        onSelect={(k) => {
          setLanguage(k);
          setSheet(null);
        }}
        onClose={() => setSheet(null)}
      />
      <OptionSheet
        visible={sheet === 'rating'}
        title={tr('web.profileEditor.maturityRatingLimit')}
        options={[{ key: '', label: tr('admin.serverSettings.noLimit'), selected: !maxRating }, ...RATING_CHOICES.map((r) => ({ key: r.value, label: r.label(), selected: maxRating === r.value }))]}
        onSelect={(k) => {
          setMaxRating(k || null);
          setSheet(null);
        }}
        onClose={() => setSheet(null)}
      />
    </Screen>
  );
}
