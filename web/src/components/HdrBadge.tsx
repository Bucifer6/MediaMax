import type { HdrFormat, MediaSource, PlaybackInfo, VideoRangeInfo } from '@mediamax/shared';
import { t as tr } from '../i18n';

const SHORT: Record<HdrFormat, string> = { sdr: 'SDR', hdr10: 'HDR10', hdr10plus: 'HDR10+', hlg: 'HLG', dolbyvision: 'Dolby Vision' };

/** HDR10 / HDR10+ / HLG / Dolby Vision badge. `label` (e.g. "Dolby Vision 8.1") shows as the tooltip. */
export function RangeBadge({ format, label, title }: { format: HdrFormat; label?: string; title?: string }) {
  if (format === 'sdr') return null;
  return (
    <span className={`badge badge-hdr badge-hdr-${format}`} title={title ?? label ?? SHORT[format]}>
      {format === 'dolbyvision' ? <><b>{tr('web.hdrBadge.dolby')}</b> {tr('web.hdrBadge.vision')}</> : SHORT[format]}
    </span>
  );
}

/** Badge for a media source; falls back to a plain "HDR" badge for files scanned before HDR detection. */
export function MediaRangeBadge({ media }: { media: MediaSource }) {
  const r = media.videoRange;
  if (r && r.hdrFormat !== 'sdr') return <RangeBadge format={r.hdrFormat} label={r.label} title={rangeDetails(r)} />;
  if (media.hdr) return <span className="badge badge-hdr badge-hdr-hdr10" title="HDR">HDR</span>;
  return null;
}

/** "Dolby Vision 8.1 · HDR10 fallback · 10-bit · MaxCLL 1000 nits" */
export function rangeDetails(r: VideoRangeInfo): string {
  const parts = [r.label];
  if (r.dolbyVision?.level) parts.push(tr('web.hdrBadge.level', { value: r.dolbyVision.level }));
  if (r.fallback && r.hdrFormat !== r.fallback) parts.push(r.fallback === 'none' ? tr('web.hdrBadge.noFallback') : tr('web.hdrBadge.fallback', { value: r.fallback.toUpperCase() }));
  if (r.dolbyVision?.el) parts.push(tr('web.hdrBadge.dualLayer'));
  if (r.bitDepth) parts.push(`${r.bitDepth}-bit`);
  if (r.masteringDisplay?.maxLuminance) parts.push(tr('web.hdrBadge.mastered', { value: Math.round(r.masteringDisplay.maxLuminance) }));
  if (r.contentLight?.maxCll) parts.push(`MaxCLL ${r.contentLight.maxCll}`);
  return parts.join(' · ');
}

/** How the range reaches this device, for the player's info overlay. */
export function rangeDeliveryText(v: NonNullable<PlaybackInfo['videoRange']>, dv?: PlaybackInfo['dolbyVision']): string {
  const base = (b: string | null | undefined) => (b === 'hlg' ? 'HLG' : b === 'sdr' ? tr('web.videoPlayer.sdr') : tr('web.hdrBadge.hdr10'));
  if (dv) {
    // "Dolby Vision 8.1 (native)" vs "Dolby Vision 8.1 → HDR10 base layer"
    const name = `Dolby Vision${dv.profile ? ` ${dv.profile}` : ''}`;
    switch (dv.mode) {
      case 'native': return tr('web.hdrBadge.native', { name });
      case 'base-layer': return tr('web.hdrBadge.baseLayer', { name, value: base(dv.baseLayer) });
      case 'stripped': return tr('web.hdrBadge.hdr10BaseLayerDolby', { name });
      case 'tonemap': return tr('web.hdrBadge.toneMappedToSdr', { name });
    }
  }
  switch (v.delivery) {
    case 'passthrough': return tr('web.hdrBadge.native2', { label: v.label });
    case 'base-layer': return v.source === 'dolbyvision' ? tr('web.hdrBadge.baseLayer2', { label: v.label, value: base(v.output) }) : tr('web.hdrBadge.playedAsItsHdr', { label: v.label });
    case 'strip-dovi': return tr('web.hdrBadge.hdr10BaseLayerDolby2', { label: v.label });
    case 'tonemap': return tr('web.hdrBadge.toneMappedToSdr2', { label: v.label });
    default: return v.label;
  }
}
