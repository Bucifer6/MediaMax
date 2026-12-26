/**
 * The form of a converted film: its codec and its container. Its playlist names one container for the whole film, and an fMP4 film
 * has one header for all its parts, unless its player takes one with each of them (takesHeaderPerPart). So the form is settled before
 * the first part (transcoder.ts settleForm) and holds for all its qualities and for every machine that goes on with it. Pure.
 */
import type { HwAccel, TranscodeVideoCodec } from '@mediamax/shared';
import { needsFmp4 } from './hwaccel.js';
import type { SegmentType } from './transcoder.js';

export interface FilmForm { codec: TranscodeVideoCodec; segmentType: SegmentType }

/** `first`: the first entry of the list for the wished codec. */
export function formOf(first: { hw: HwAccel; codec: TranscodeVideoCodec }, soundNeedsFmp4: boolean): FilmForm {
  // (A processor makes H.264 only.)
  const codec = first.hw === 'none' ? 'h264' : first.codec;
  return { codec, segmentType: soundNeedsFmp4 || needsFmp4(codec) ? 'fmp4' : 'mpegts' };
}

/** A HEVC film changes its header in the middle only once that was seen to work on a real PC. Then this becomes true. */
export const HEVC_HEADER_PER_PART = false;

/**
 * Whether every part of a film brings its own header. `asks`: its player takes that (PlaybackRequest.headerPerPart). It goes by the
 * settled form, not by what makes the film now: the list is fetched once, and holds to the end.
 */
export function takesHeaderPerPart(form: FilmForm, asks: boolean, hevc = HEVC_HEADER_PER_PART): boolean {
  return asks && form.segmentType === 'fmp4' && (form.codec !== 'hevc' || hevc);
}
