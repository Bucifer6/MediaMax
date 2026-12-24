/**
 * The menu of one song (album and playlist rows, search, an artist's Appears on, Now Playing). Which actions it offers
 * is `songActions` (src/player/songActions.ts); `extra` options come first (a playlist's Move up / down) and go to
 * `onExtra`.
 */
import React, { useRef, useState } from 'react';
import { Platform } from 'react-native';
import type { Item } from '@/api/types';
import { confirmAction, notify, showError } from '@/admin/ui';
import { AddToPlaylistSheet } from '@/components/AddToPlaylistSheet';
import { Focusable } from '@/components/Focusable';
import { Icon } from '@/components/Icon';
import { OptionSheet, type SheetOption } from '@/components/OptionSheet';
import { useTheme } from '@/theme';
import { radioLabel, radioRequest } from '@/player/radioOptions';
import { songActions, startsNow, type SongAction } from '@/player/songActions';
import { isStation } from '@/player/station';
import { useDownloads } from '@/state/downloads';
import { useMusic } from '@/state/music';
import { useApi, useCapabilities } from '@/state/session';
import { useQuery } from '@/api/useQuery';
import { openItem, playItem } from '@/utils/nav';
import { t as tx } from '@/i18n';

export function SongMenu({ song, onClose, playing = false, hereId, extra = [], onExtra }: {
  /** The song the menu is for; null hides it. */
  song: Item | null;
  onClose: () => void;
  /** The song is the one playing (Now Playing, which has its own Report chip): no Play next / Add to queue / Report. */
  playing?: boolean;
  /** The page the menu is on (an album or artist): no link back to it. */
  hereId?: string;
  extra?: SheetOption[];
  onExtra?: (key: string, song: Item) => void;
}) {
  const music = useMusic();
  const downloads = useDownloads();
  const caps = useCapabilities();
  const api = useApi();
  const [playlistFor, setPlaylistFor] = useState<Item | null>(null);
  /** Add to playlist chosen: on iOS its sheet opens once this one has closed (onDismiss). */
  const playlistNext = useRef<Item | null>(null);
  const label: Record<SongAction, Omit<SheetOption, 'key'>> = {
    next: { label: tx('item.playNext'), icon: 'play-forward-outline' },
    queue: { label: tx('item.addToQueue'), icon: 'list-outline' },
    playlist: { label: tx('item.addToPlaylist'), icon: 'add-circle-outline' },
    radio: { label: tx('web.miniPlayer.startRadio'), icon: 'radio-outline' },
    album: { label: tx('web.miniPlayer.goToAlbum'), description: song?.parentTitle ?? undefined, icon: 'disc-outline' },
    artist: { label: tx('web.nowPlayingScreen.goToArtist'), description: song?.grandparentTitle ?? undefined, icon: 'person-outline' },
    download: { label: tx('item.download'), icon: 'arrow-down-circle-outline' },
    undownload: { label: tx('a11y.removeDownload'), icon: 'trash-outline' },
    damaged: { label: tx('app.damaged.report'), icon: 'flag-outline' },
  };
  // "Watch the music video" when a music video library has one with this song's artist and title.
  const video = useQuery(song?.type === 'track' ? `musicvideo:${song.id}` : null, (a) => a.musicVideo(song!.id), { staleMs: 300000 }).data?.item ?? null;
  const options: SheetOption[] = song
    ? [
        ...extra,
        ...(video ? [{ key: 'musicvideo', label: tx('musicVideos.watch'), icon: 'videocam-outline' as const }] : []),
        ...songActions(song, {
          // The row of the song playing: Play next / Add to queue would only add it twice.
          playing: playing || song.id === music.current?.id,
          hereId,
          music: !!caps.music,
          downloads: downloads.supported && !!caps.downloads,
          // A failed download offers Download again (it retries).
          downloaded: !!downloads.get(song.id) && downloads.get(song.id)?.state !== 'error',
        }).map((key) => ({ key, ...label[key] })),
      ]
    : [];

  const choose = (key: string) => {
    const s = song;
    onClose();
    if (!s) return;
    const now = startsNow({
      loaded: !!music.current,
      station: !!music.current && isStation(music.current),
      playing: music.playing,
      last: music.index >= music.queue.length - 1,
      positionMs: music.positionMs,
      durationMs: music.durationMs,
    });
    // Queued songs say so (a song that starts playing shows for itself).
    switch (key as SongAction) {
      case 'next':
        if (now) return music.playQueue([s], 0);
        music.playNextInQueue(s);
        // TV: the queue on screen shows it (an alert there would have to be dismissed with the remote).
        if (!Platform.isTV) notify(tx('app.songMenu.playingNext', { title: s.title }));
        return;
      case 'queue':
        if (now) return music.playQueue([s], 0);
        music.enqueue([s]);
        if (!Platform.isTV) notify(tx('app.songMenu.addedToQueue', { title: s.title }));
        return;
      case 'playlist':
        if (Platform.OS === 'ios') playlistNext.current = s;
        else setPlaylistFor(s);
        return;
      case 'radio': {
        const seed = { id: s.id, title: s.title };
        // False both when nothing matched and when the request failed: a failure's own message is the reason shown.
        // Null when something else was started meanwhile.
        let reason: string | null = null;
        void music.startRadio(radioRequest({ seed }), radioLabel({ seed }), { onError: (m) => (reason = m) }).then((ok) => {
          if (ok === false) notify(reason ?? tx('web.music.notEnoughMusicTo'));
        });
        return;
      }
      case 'album':
        return s.parentId ? openItem({ id: s.parentId, type: 'album' }) : undefined;
      case 'artist':
        return s.grandparentId ? openItem({ id: s.grandparentId, type: 'artist' }) : undefined;
      case 'download':
        return void downloads.download(s, 'original').catch(showError);
      case 'undownload':
        // Asks first, as the Downloads tab does: the file is gone for good.
        return void confirmAction(tx('app.downloads.removeDownload'), s.title, tx('item.remove')).then((ok) => ok && downloads.remove(s.id));
      case 'damaged':
        return void api.reportDamaged(s.id).then(() => notify(tx('app.damaged.thanks'))).catch(showError);
      default:
        if (key === 'musicvideo' && video) return playItem(video.id);
        onExtra?.(key, s);
    }
  };

  return (
    <>
      <OptionSheet
        visible={!!song}
        title={song?.title}
        options={options}
        onSelect={choose}
        onClose={onClose}
        onDismiss={() => {
          const s = playlistNext.current;
          playlistNext.current = null;
          if (s) setPlaylistFor(s);
        }}
      />
      <AddToPlaylistSheet visible={!!playlistFor} title={playlistFor?.title ?? ''} getItemIds={() => (playlistFor ? [playlistFor.id] : [])} kind="music" onClose={() => setPlaylistFor(null)} />
    </>
  );
}

/** The ⋮ at the end of a song row; the screen keeps one SongMenu open for the row it was pressed on. */
export function SongMenuButton({ onPress, label = tx('web.nowPlayingScreen.moreOptions') }: { onPress: () => void; label?: string }) {
  const t = useTheme();
  return (
    <Focusable onPress={onPress} ringRadius={999} accessibilityLabel={label} style={{ padding: t.isTV ? t.s(10) : 8, borderRadius: 999 }}>
      {({ focused }) => <Icon name="ellipsis-vertical" size={t.isTV ? t.s(24) : 22} color={focused ? t.colors.primary : t.colors.textMuted} />}
    </Focusable>
  );
}
