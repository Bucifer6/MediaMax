/** Labels and option lists of the branding studio (the same choices as the web studio). */
import type { Branding, BrandingAssetKind, FeatureFlags, HomeRowType, ThemeColors } from '@/api/types';
import type { IconName } from '@/components/Icon';
import { t as tr } from '@/i18n';
import { STORE_BUILD } from '@/storeBuild';

export const COLOR_KEYS: (keyof ThemeColors)[] = ['primary', 'primaryText', 'background', 'surface', 'surfaceAlt', 'text', 'textMuted', 'accent', 'border', 'success', 'warning', 'danger', 'overlay'];

export function colorLabel(k: keyof ThemeColors): string {
  switch (k) {
    case 'primary':
      return tr('admin.branding.primary');
    case 'primaryText':
      return tr('admin.branding.textOnPrimary');
    case 'background':
      return tr('substyle.field.background');
    case 'surface':
      return tr('admin.branding.surface');
    case 'surfaceAlt':
      return tr('admin.branding.surfaceAlt');
    case 'text':
      return tr('admin.branding.text');
    case 'textMuted':
      return tr('admin.branding.mutedText');
    case 'accent':
      return tr('admin.branding.accent');
    case 'border':
      return tr('admin.branding.border');
    case 'success':
      return tr('admin.branding.success');
    case 'warning':
      return tr('admin.branding.warning');
    case 'danger':
      return tr('admin.branding.danger');
    case 'overlay':
      return tr('admin.branding.heroOverlay');
  }
}

/** Web font presets: the family and stylesheet web clients load (native apps use their system font). */
export const FONTS = (): { label: string; family: string; url: string | null }[] => [
  { label: tr('admin.branding.inter'), family: "'Inter', system-ui, sans-serif", url: 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap' },
  { label: tr('admin.branding.poppins'), family: "'Poppins', system-ui, sans-serif", url: 'https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600;700;800&display=swap' },
  { label: tr('admin.branding.montserrat'), family: "'Montserrat', system-ui, sans-serif", url: 'https://fonts.googleapis.com/css2?family=Montserrat:wght@400;500;600;700;800&display=swap' },
  { label: tr('admin.branding.outfit'), family: "'Outfit', system-ui, sans-serif", url: 'https://fonts.googleapis.com/css2?family=Outfit:wght@400;500;600;700;800&display=swap' },
  { label: tr('admin.branding.dmSans'), family: "'DM Sans', system-ui, sans-serif", url: 'https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;700&display=swap' },
  { label: tr('admin.branding.manrope'), family: "'Manrope', system-ui, sans-serif", url: 'https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&display=swap' },
  { label: tr('admin.branding.plusJakartaSans'), family: "'Plus Jakarta Sans', system-ui, sans-serif", url: 'https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap' },
  { label: tr('admin.branding.spaceGrotesk'), family: "'Space Grotesk', system-ui, sans-serif", url: 'https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&display=swap' },
  { label: tr('admin.branding.nunito'), family: "'Nunito', system-ui, sans-serif", url: 'https://fonts.googleapis.com/css2?family=Nunito:wght@400;600;700;800&display=swap' },
  { label: tr('admin.branding.roboto'), family: "'Roboto', system-ui, sans-serif", url: 'https://fonts.googleapis.com/css2?family=Roboto:wght@400;500;700;900&display=swap' },
  { label: tr('admin.branding.lato'), family: "'Lato', system-ui, sans-serif", url: 'https://fonts.googleapis.com/css2?family=Lato:wght@400;700;900&display=swap' },
  { label: tr('admin.branding.playfairDisplay'), family: "'Playfair Display', Georgia, serif", url: 'https://fonts.googleapis.com/css2?family=Playfair+Display:wght@400;600;700;800&display=swap' },
  { label: tr('admin.branding.systemUi'), family: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif", url: null },
];

export const ROW_TYPES = (): { value: HomeRowType; label: string; hint: string }[] => [
  { value: 'hero', label: tr('admin.branding.heroSpotlight'), hint: tr('admin.branding.bigFeaturedCarouselAt') },
  { value: 'continue', label: tr('admin.branding.continueWatching'), hint: tr('admin.branding.inProgressItems') },
  { value: 'madeforyou', label: tr('home.row.madeForYou'), hint: tr('admin.branding.likedSongsAndMixes') },
  { value: 'nextup', label: tr('admin.branding.nextUp'), hint: tr('admin.branding.nextEpisodeOfShows') },
  { value: 'recent', label: tr('admin.branding.recentlyAdded'), hint: tr('admin.branding.acrossAllLibraries') },
  { value: 'library-recent', label: tr('admin.branding.recentlyAddedInLibrary'), hint: tr('admin.branding.pickALibrary') },
  { value: 'musicvideos', label: tr('home.row.musicVideos'), hint: tr('musicVideos.homeRowHint') },
  { value: 'favorites', label: tr('home.row.favorites'), hint: tr('admin.branding.theViewersFavourites') },
  { value: 'genre', label: tr('admin.branding.genre'), hint: tr('admin.branding.pickAGenre') },
  { value: 'collection', label: tr('admin.branding.collection'), hint: tr('admin.branding.pickACollection') },
  { value: 'playlist', label: tr('admin.branding.playlist'), hint: tr('admin.branding.pickAPlaylist') },
  { value: 'live-now', label: tr('admin.branding.liveNow'), hint: tr('admin.branding.channelsWithCurrentProgramme') },
  { value: 'favorite-channels', label: tr('admin.branding.favouriteChannels'), hint: tr('admin.branding.viewerFavourites') },
  { value: 'recordings', label: tr('nav.recordings'), hint: tr('admin.branding.latestDvrRecordings') },
  { value: 'recommended', label: tr('home.row.recommended'), hint: tr('admin.branding.pickedFromTheViewers') },
  { value: 'because', label: tr('admin.branding.becauseYouWatched'), hint: tr('admin.branding.titlesLikeOneThe') },
  { value: 'top10', label: tr('admin.branding.top10ThisWeek'), hint: tr('admin.branding.mostPlayedTitlesOn') },
  { value: 'trending', label: tr('home.row.trending'), hint: tr('admin.branding.recentPlaysAcrossThe') },
  { value: 'watchlist', label: tr('nav.myList'), hint: tr('admin.branding.theViewersWatchlist') },
  { value: 'upcoming', label: tr('home.row.upcoming'), hint: tr('admin.branding.nextAiringEpisodesOf') },
  { value: 'spotlight', label: tr('admin.branding.randomSpotlight'), hint: tr('admin.branding.randomMoviesAndOr') },
  { value: 'mdblist', label: tr('admin.branding.mdblistList'), hint: tr('admin.branding.theTitlesOfA') },
];

export const FEATURES = (): { key: keyof FeatureFlags; label: string; hint: string; icon: IconName }[] => [
  { key: 'liveTv', label: tr('nav.liveTv'), hint: tr('admin.branding.channelsGuideAndLive'), icon: 'tv-outline' },
  { key: 'dvr', label: tr('admin.branding.dvr'), hint: tr('admin.branding.recordingAndSeriesRules'), icon: 'radio-button-on-outline' },
  // Store builds don't offer IPTV provider accounts (see src/storeBuild.ts).
  ...(STORE_BUILD ? [] : [{ key: 'iptvVod' as const, label: tr('admin.branding.iptvVodSeries'), hint: tr('admin.branding.showXtreamMovieSeries'), icon: 'flash-outline' as const }]),
  { key: 'music', label: tr('settings.music'), hint: tr('admin.branding.musicLibrariesAndThe'), icon: 'musical-notes-outline' },
  { key: 'photos', label: tr('admin.branding.photos'), hint: tr('admin.branding.photoLibraries'), icon: 'image-outline' },
  { key: 'downloads', label: tr('settings.downloads'), hint: tr('admin.branding.allowDownloadingOriginals'), icon: 'download-outline' },
  { key: 'syncPlay', label: tr('player.together'), hint: tr('admin.branding.syncplayRoomsInThe'), icon: 'people-circle-outline' },
  { key: 'profilePicker', label: tr('admin.branding.profilePicker'), hint: tr('admin.branding.whosWatchingOnThe'), icon: 'people-outline' },
  { key: 'linkCodes', label: tr('admin.branding.linkCodes'), hint: tr('admin.branding.signInTvsWith'), icon: 'link-outline' },
  { key: 'requests', label: tr('admin.branding.requests'), hint: tr('admin.branding.discoverTabAskFor'), icon: 'compass-outline' },
];

export interface AssetSpec {
  kind: BrandingAssetKind;
  label: string;
  hint: string;
  wide?: boolean;
}

export const ASSETS = (): AssetSpec[] => [
  { kind: 'logo', label: tr('admin.branding.logo'), hint: tr('admin.branding.squareOrCompactMark') },
  { kind: 'logoWide', label: tr('admin.branding.wideLogo'), hint: tr('admin.branding.horizontalWordmarkForHeaders'), wide: true },
  { kind: 'favicon', label: tr('admin.branding.favicon'), hint: tr('admin.branding.browserTabIcon64') },
  { kind: 'appIcon', label: tr('admin.branding.appIcon'), hint: tr('admin.branding.homeScreenIconFor') },
  { kind: 'loginBackground', label: tr('admin.branding.loginBackground'), hint: tr('admin.branding.fullBleedImageBehind'), wide: true },
  { kind: 'splashLogo', label: tr('admin.branding.splashLogo'), hint: tr('admin.branding.shownOnTheLoading') },
  { kind: 'tvBanner', label: tr('admin.branding.androidTvBanner'), hint: tr('admin.branding.launcherBannerOnAndroid'), wide: true },
  { kind: 'topShelf', label: tr('admin.branding.appleTvTopShelf'), hint: tr('admin.branding.topShelfArtworkOn'), wide: true },
];

/** The stored image of an asset kind. */
export function assetUrl(b: Branding, kind: BrandingAssetKind): string | null {
  switch (kind) {
    case 'logo':
      return b.logoUrl;
    case 'logoWide':
      return b.logoWideUrl;
    case 'favicon':
      return b.faviconUrl;
    case 'appIcon':
      return b.appIconUrl;
    case 'loginBackground':
      return b.loginBackgroundUrl;
    case 'splashLogo':
      return b.splash.logoUrl;
    case 'tvBanner':
      return b.tvBannerUrl;
    case 'topShelf':
      return b.topShelfUrl;
  }
}
