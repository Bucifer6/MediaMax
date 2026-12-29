/**
 * The ways of balancing that Server settings -> Transcoding offers in Advanced mode, in this order. (Without React, so that a test can load it.)
 * The app has the same list in apps/mobile/src/admin/playback.ts.
 */
import type { TranscodeBalancing } from '@mediamax/shared';

export const BALANCING: TranscodeBalancing[] = ['automatic', 'priority', 'least-busy', 'proportional'];
