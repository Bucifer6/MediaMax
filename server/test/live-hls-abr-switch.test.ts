// Adaptive transcodes (AVPlayer and ExoPlayer pick renditions themselves): once the player has settled on a new
// rendition, the one it left stops encoding within a few seconds instead of running on for the full idle time, so it
// no longer takes the encoder (and the new rendition's first segments) for 20 s after every switch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { HlsRendition } from '@mediamax/shared';

const abr = await import('../src/services/abr.ts');

class FakeJob implements import('../src/services/abr.ts').RenditionJob {
  static log: string[] = [];
  readonly segmentType = 'mpegts' as const;
  readonly segmentExt = 'ts';
  exited = false;
  info = { videoCodec: 'libx264', audioCodec: 'aac', bitrate: 1, hwAccel: 'none' };
  constructor(readonly id: string, readonly r: HlsRendition) {}
  start(n = 0) {
    FakeJob.log.push(`start r${this.r.id}@${n}`);
  }
  stop() {
    this.exited = true;
    FakeJob.log.push(`stop r${this.r.id}`);
  }
  tick() {}
  async waitForSegment(n: number) {
    return `/fake/${this.id}/seg${n}.ts`;
  }
  async initSegment() {
    return `/fake/${this.id}/init.mp4`;
  }
}

const ladder = abr.buildLadder({ sourceWidth: 1920, sourceHeight: 1080, sourceKbps: 12000, capKbps: Infinity, maxHeight: null, audioKbps: 192 });

function manager() {
  let now = 0;
  FakeJob.log = [];
  const m = new abr.RenditionManager({
    sessionId: 's', ladder, startRendition: 1, startSegment: 10, durationSec: 600, segmentSeconds: 4, maxActive: 2, idleMs: 20000,
    createJob: (id, r) => new FakeJob(id, r), now: () => now,
  });
  return { m, at: (ms: number) => (now = ms) };
}

test('a rendition the player left stops about two segments after the new one has served two segments', async () => {
  const { m, at } = manager();
  await m.segment(1, 10);
  at(1000);
  await m.segment(0, 11); // the player switches up
  at(5000);
  await m.segment(0, 12); // the new rendition has served two segments: the switch has settled
  assert.deepEqual(m.heldRenditions(), [0, 1], 'r1 was asked for 5 s ago: kept a little longer');
  at(9000);
  await m.segment(0, 13);
  assert.deepEqual(m.heldRenditions(), [0], 'r1 not asked for in 2 × 4 s since: stopped, not after 20 s');
  assert.ok(FakeJob.log.includes('stop r1'));
  m.stop();
});

test('while a switch is still settling (or the player goes back and forth), both renditions keep running', async () => {
  const { m, at } = manager();
  await m.segment(1, 10);
  at(1000);
  await m.segment(0, 11);
  at(12000);
  m.reapIdle();
  assert.deepEqual(m.heldRenditions(), [0, 1], 'one segment from the new rendition: the old one keeps its full idle time');
  at(13000);
  await m.segment(1, 12); // back to r1
  at(14000);
  await m.segment(0, 13); // and up again: r0 has served one segment since
  at(19000);
  m.reapIdle();
  assert.deepEqual(m.heldRenditions(), [0, 1]);
  m.stop();
});
