/** "Search online…" from the player's subtitle menu: OpenSubtitles search + download. */
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import type { RemoteSubtitle, SubtitleDownloadAnswer } from '@/api/types';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Input } from '@/components/Input';
import { Sheet } from '@/components/Sheet';
import { T } from '@/components/Text';
import { useApi, useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { languageName } from '@/utils/format';
import { t as tr } from '@/i18n';

const errText = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

export function OnlineSubtitlesSheet({
  visible,
  itemId,
  mediaId,
  onClose,
  onDownloaded,
}: {
  visible: boolean;
  itemId: string;
  /** The file that plays: subtitles are looked for and saved for that one (without it the main file). */
  mediaId?: string;
  onClose: () => void;
  /** Called with the updated item and the file it was asked for (`mediaId` can be another one by then), while the player is open. */
  onDownloaded: (item: SubtitleDownloadAnswer, mediaId?: string) => void;
}) {
  const t = useTheme();
  const api = useApi();
  const { user } = useSession();
  const defaultLang = user?.preferences.subtitleLanguage || 'en';
  const [lang, setLang] = useState(defaultLang);
  const [results, setResults] = useState<RemoteSubtitle[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** The file that plays now: what is found for the one before is for another release. */
  const playing = useRef(mediaId);
  playing.current = mediaId;
  const closed = useRef(false);
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
    };
  }, []);

  const search = async (languages = lang) => {
    const langs = languages
      .split(/[,\s]+/)
      .map((l) => l.trim().toLowerCase())
      .filter(Boolean);
    if (!langs.length) return;
    setSearching(true);
    setError(null);
    try {
      const found = await api.searchSubtitles(itemId, langs, mediaId);
      if (playing.current === mediaId) setResults(found);
    } catch (e) {
      if (playing.current !== mediaId) return;
      setResults(null);
      setError(errText(e, tr('common.searchFailed')));
    } finally {
      if (playing.current === mediaId) setSearching(false);
    }
  };

  // Search straight away in the preferred language each time the sheet opens, and again for another file.
  const foundFor = useRef(mediaId);
  useEffect(() => {
    const another = foundFor.current !== mediaId;
    if (another) {
      foundFor.current = mediaId;
      setResults(null);
      setSearching(false);
    }
    if (!visible) return;
    setError(null);
    if (!results || another) void search();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, mediaId]);

  const download = async (s: RemoteSubtitle) => {
    setDownloading(s.fileId);
    setError(null);
    try {
      const item = await api.downloadSubtitle(itemId, { fileId: s.fileId, language: s.language, hearingImpaired: s.hearingImpaired, forced: s.forced, mediaId });
      if (!closed.current) onDownloaded(item, mediaId);
    } catch (e) {
      setError(errText(e, tr('common.downloadFailed')));
    } finally {
      setDownloading(null);
    }
  };

  return (
    <Sheet visible={visible} title={tr('app.onlineSubtitlesSheet.searchSubtitlesOnline')} subtitle={tr('app.onlineSubtitlesSheet.fromOpensubtitlesBestMatches')} onClose={onClose} width={700}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: t.space.sm }}>
        <View style={{ flex: 1 }}>
          <Input
            label={tr('admin.subtitleSettings.languages')}
            value={lang}
            onChangeText={setLang}
            placeholder={tr('web.subtitleSearch.enFr')}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            onSubmitEditing={() => void search()}
            icon="language-outline"
          />
        </View>
        <Button label={tr('nav.search')} icon="search" onPress={() => void search()} loading={searching} hasTVPreferredFocus />
      </View>
      {error ? (
        <View style={{ flexDirection: 'row', gap: t.space.sm, alignItems: 'center' }}>
          <Icon name="alert-circle" color={t.colors.danger} size={t.isTV ? t.s(22) : 18} />
          <T tone="danger" weight="600" style={{ flex: 1 }}>
            {error}
          </T>
        </View>
      ) : null}
      {searching && !results ? <ActivityIndicator color={t.colors.primary} style={{ marginVertical: t.space.lg }} /> : null}
      {results && !results.length && !searching ? (
        <T tone="muted" center style={{ marginVertical: t.space.lg }}>
          {tr('app.onlineSubtitlesSheet.noSubtitlesFoundForLang', { lang })}
        </T>
      ) : null}
      {results?.map((s) => (
        <View key={s.fileId} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md, paddingVertical: t.space.sm, borderBottomWidth: 0.5, borderBottomColor: t.colors.border }}>
          <View style={{ flex: 1, gap: 2 }}>
            <T weight="700" numberOfLines={2}>
              {s.release || languageName(s.language)}
            </T>
            <T variant="small" tone="muted" numberOfLines={1}>
              {[languageName(s.language), tr('app.onlineSubtitlesSheet.downloadsCount', { count: s.downloads }), s.rating != null ? `★ ${s.rating.toFixed(1)}` : null, s.hearingImpaired ? tr('web.subtitleSearch.sdh') : null, s.forced ? tr('item.forced') : null, s.aiTranslated ? tr('web.subtitleSearch.aiTranslated') : null]
                .filter(Boolean)
                .join(' · ')}
            </T>
          </View>
          <Button icon="download-outline" label={t.isTV || t.wide ? tr('item.download') : undefined} size="sm" variant="secondary" loading={downloading === s.fileId} disabled={!!downloading && downloading !== s.fileId} onPress={() => void download(s)} accessibilityLabel={tr('app.onlineSubtitlesSheet.download', { language: s.release ?? s.language })} />
        </View>
      ))}
    </Sheet>
  );
}
