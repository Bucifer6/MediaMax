// Live TV catch-up URLs, XMLTV programmes without a stop time, and podcast feed text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';

const { m3uCatchupUrl } = await import('../src/services/livetv/m3u.ts');
const { parseXmltvReadable } = await import('../src/services/livetv/xmltv.ts');
const { parseFeed } = await import('../src/services/podcasts.ts');

test('catch-up URLs: Flussonic MPEG-TS, Kodi formatted times, nothing instead of the live URL', () => {
  const t = new Date(Date.UTC(2026, 11, 1, 18, 30, 0));
  const s = Math.floor(t.getTime() / 1000);
  assert.equal(m3uCatchupUrl({ url: 'http://fs/ch1/mpegts?token=a', catchup: 'flussonic', catchupSource: null }, t, 30), `http://fs/ch1/timeshift_abs-${s}.ts?token=a`);
  assert.equal(m3uCatchupUrl({ url: 'http://fs/ch1/index.m3u8', catchup: 'flussonic', catchupSource: null }, t, 30), `http://fs/ch1/index-${s}-1800.m3u8`);
  assert.equal(m3uCatchupUrl({ url: 'http://fs/ch1/other', catchup: 'fs', catchupSource: null }, t, 30), null, 'no catch-up form: not the live URL');
  assert.equal(m3uCatchupUrl({ url: 'http://x/1.ts', catchup: 'default', catchupSource: 'http://x/{utc:YmdHMS}/{utcend:Y-m-d}/1.ts' }, t, 30), 'http://x/20261201183000/2026-12-01/1.ts');
});

test('XMLTV programmes without "stop" run until the next one (the last one for an hour)', async () => {
  const xml = `<tv><channel id="a"><display-name>A</display-name></channel>
    <programme channel="a" start="20260615120000 +0000"><title>One</title></programme>
    <programme channel="a" start="20260615130000 +0000"><title>Two</title></programme>
    <programme channel="a" start="20260615140000 +0000" stop="20260615150000 +0000"><title>Three</title></programme>
    <programme channel="a" start="20260615150000 +0000"><title>Last</title></programme></tv>`;
  const progs: { title: string; start: string; end: string }[] = [];
  const r = await parseXmltvReadable(Readable.from([xml]), { onChannel: () => {}, onProgramme: (p) => progs.push(p) });
  assert.equal(r.programmes, 4);
  const byTitle = Object.fromEntries(progs.map((p) => [p.title, [p.start, p.end]]));
  assert.deepEqual(byTitle.One, ['2026-06-15T12:00:00.000Z', '2026-06-15T13:00:00.000Z']);
  assert.deepEqual(byTitle.Two, ['2026-06-15T13:00:00.000Z', '2026-06-15T14:00:00.000Z']);
  assert.deepEqual(byTitle.Last, ['2026-06-15T15:00:00.000Z', '2026-06-15T16:00:00.000Z']);
});

test('podcast feeds: entities decoded, numbers that are titles stay text', () => {
  const feed = parseFeed(`<?xml version="1.0"?><rss><channel><title>Tom&#8217;s Show &amp; Co</title>
    <item><title>007</title><guid>00042</guid><enclosure url="https://x/a.mp3" type="audio/mpeg" length="1"/></item>
    <item><title>Don&#8217;t Panic</title><guid>g2</guid><enclosure url="https://x/b.mp3"/></item>
    <item><title>2.10</title><guid>g3</guid><enclosure url="https://x/c.mp3"/></item></channel></rss>`);
  assert.equal(feed.title, 'Tom’s Show & Co');
  assert.deepEqual(feed.episodes.map((e) => e.title), ['007', 'Don’t Panic', '2.10']);
  assert.equal(feed.episodes[0].guid, '00042');
});
