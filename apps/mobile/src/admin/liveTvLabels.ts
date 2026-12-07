/** Live TV admin labels that need the interface language (source types, guide kinds, match status). */
import type { EpgSourceKind, LiveSourceType, XtreamAccountInfo } from '@/api/types';
import type { IconName } from '@/components/Icon';
import { formatDate } from '@/utils/format';
import { t as tr } from '@/i18n';
import { STORE_BUILD } from '@/storeBuild';

export interface SourceTypeInfo {
  value: LiveSourceType;
  label: string;
  hint: string;
  icon: IconName;
}

const ALL_SOURCE_TYPES = (): SourceTypeInfo[] => [
  { value: 'xtream', label: tr('web.sourceForm.xtreamCodes'), hint: tr('web.sourceForm.liveVodSeries'), icon: 'flash-outline' },
  { value: 'm3u', label: tr('web.sourceForm.m3uPlaylist'), hint: tr('web.sourceForm.anyIptvPlaylist'), icon: 'list-outline' },
  { value: 'hdhomerun', label: tr('admin.guideAdmin.hdhomerun'), hint: tr('web.sourceForm.antennaCableTuner'), icon: 'radio-outline' },
  { value: 'tvheadend', label: tr('web.sourceForm.tvheadend'), hint: tr('web.sourceForm.dvbBackendServer'), icon: 'server-outline' },
  { value: 'satip', label: tr('web.sourceForm.satIp'), hint: tr('web.sourceForm.octopusFritzBoxCable'), icon: 'globe-outline' },
  { value: 'enigma2', label: tr('web.sourceForm.enigma2'), hint: tr('web.sourceForm.vuDreamboxOpenwebif'), icon: 'tv-outline' },
];
/** The types offered when adding a source. Store builds offer tuners and receivers only (see src/storeBuild.ts). */
export const SOURCE_TYPES = (): SourceTypeInfo[] => (STORE_BUILD ? ALL_SOURCE_TYPES().filter((x) => x.value !== 'xtream' && x.value !== 'm3u') : ALL_SOURCE_TYPES());
/** Any existing source, whatever its type. */
export const sourceTypeInfo = (type: LiveSourceType): SourceTypeInfo => ALL_SOURCE_TYPES().find((x) => x.value === type) ?? ALL_SOURCE_TYPES()[1]!;

export function sourceUrlLabel(type: LiveSourceType): string {
  switch (type) {
    case 'xtream':
      return tr('web.sourceForm.portalUrl');
    case 'm3u':
      return tr('web.sourceForm.playlistUrl');
    case 'hdhomerun':
      return tr('web.sourceForm.deviceUrl');
    case 'tvheadend':
      return tr('web.sourceForm.tvheadendUrl');
    case 'satip':
      return tr('admin.guideAdmin.deviceAddress');
    case 'enigma2':
      return tr('web.sourceForm.receiverUrl');
  }
}

export const SOURCE_URL_PLACEHOLDER: Record<LiveSourceType, string> = {
  xtream: 'http://provider.example:8080',
  m3u: 'https://…/playlist.m3u',
  hdhomerun: 'http://192.168.1.50',
  tvheadend: 'http://192.168.1.10:9981',
  satip: 'http://192.168.178.1',
  enigma2: 'http://192.168.1.20',
};

/** The provider's account status (Xtream sends English words such as "Active"); an unknown one is shown as sent. */
export function accountStatusLabel(status: string): string {
  switch (status.toLowerCase()) {
    case 'active':
      return tr('web.sourceForm.accountStatus.active');
    case 'expired':
      return tr('web.sourceForm.accountStatus.expired');
    case 'banned':
      return tr('web.sourceForm.accountStatus.banned');
    case 'disabled':
      return tr('web.sourceForm.accountStatus.disabled');
    default:
      return status;
  }
}

/** "Expires 12 Mar (40 d)" / "No expiry". */
export function accountExpiry(info: XtreamAccountInfo, now = Date.now()): { text: string; soon: boolean } {
  if (!info.expiresAt) return { text: tr('web.sourceForm.noExpiry'), soon: false };
  const days = Math.round((new Date(info.expiresAt).getTime() - now) / 86400000);
  return {
    text: `${tr('web.sourceForm.expires', { value: formatDate(info.expiresAt) })} (${days < 0 ? tr('web.sourceForm.expired') : tr('web.sourceForm.daysShort', { value: days })})`,
    soon: days < 7,
  };
}

export const EPG_KINDS: Record<EpgSourceKind, { label: () => string; icon: IconName }> = {
  xmltv: { label: () => tr('admin.guideAdmin.xmltv'), icon: 'list-outline' },
  schedulesdirect: { label: () => tr('admin.guideAdmin.schedulesDirect'), icon: 'calendar-outline' },
  hdhomerun: { label: () => tr('admin.guideAdmin.hdhomerun'), icon: 'radio-outline' },
  provider: { label: () => tr('admin.guideAdmin.providerGuide'), icon: 'flash-outline' },
};

/** How a channel was matched to its guide; anything unknown as sent. */
export function matchMethodLabel(method: string): string {
  switch (method) {
    case 'id':
      return tr('admin.guideAdmin.matchedById');
    case 'number':
      return tr('admin.guideAdmin.matchedByNumber');
    case 'callsign':
      return tr('admin.guideAdmin.matchedByCallsign');
    case 'name':
      return tr('admin.guideAdmin.matchedByName');
    case 'fuzzy':
      return tr('admin.guideAdmin.matchedFuzzy');
    default:
      return method;
  }
}
