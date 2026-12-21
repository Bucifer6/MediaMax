/** Jellyfin apps: Live TV channel, programme and live media source shapes (pure builders). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Channel, Program } from '@mediamax/shared';

const { toGuid } = await import('../src/services/jellyfin/ids.ts');
const { programFlags, matchesFlags, episodeNumbers, channelDto, programDto, liveMediaSourceDto } = await import('../src/services/jellyfin/dto/livetv.ts');

const ch: Channel = { id: 'c1', sourceId: 's', number: 7, name: 'Seven', logoUrl: '/api/v1/images/abc.sig', categoryId: null, categoryName: null, hasArchive: false, archiveDays: 0, favorite: true, hidden: false, epgChannelId: 'x', radio: false } as Channel;
const prog = (o: Partial<Program>): Program => ({ id: 'p1', channelId: 'c1', title: 'T', subtitle: null, description: null, start: '2026-12-21T20:00:00.000Z', end: '2026-12-21T21:00:00.000Z', category: null, iconUrl: null, episodeNum: null, isNew: false, recordingId: null, ...o });

test('flags from the category, episode number and new flag', () => {
  assert.deepEqual(programFlags(prog({ category: 'Feature Film' })), { IsMovie: true, IsNews: false, IsSports: false, IsKids: false, IsSeries: false, IsPremiere: false, IsRepeat: false, IsLive: false });
  assert.equal(programFlags(prog({ category: 'Movie', subtitle: 'x' })).IsSeries, false);
  const s = programFlags(prog({ category: 'Drama', episodeNum: '2.4.' }));
  assert.equal(s.IsSeries, true);
  assert.equal(s.IsRepeat, true);
  assert.equal(programFlags(prog({ episodeNum: '2.4.', isNew: true })).IsPremiere, true);
  assert.equal(programFlags(prog({ category: "Children's" })).IsKids, true);
  assert.equal(programFlags(prog({ category: 'Sports news' })).IsSports, true);
});

test('flag filters: true ones are OR-ed, false ones exclude', () => {
  const movie = programFlags(prog({ category: 'Movie' })), sport = programFlags(prog({ category: 'Sport' })), plain = programFlags(prog({}));
  const f = { IsMovie: true, IsSports: true };
  assert.deepEqual([movie, sport, plain].map((x) => matchesFlags(x, f)), [true, true, false]);
  const allFalse = { IsMovie: false, IsSeries: false, IsNews: false, IsKids: false, IsSports: false };
  assert.deepEqual([movie, sport, plain].map((x) => matchesFlags(x, allFalse)), [false, false, true]);
  assert.equal(matchesFlags(plain, {}), true);
});

test('episode numbers', () => {
  assert.deepEqual(episodeNumbers('2.4.'), { season: 3, episode: 5 });
  assert.deepEqual(episodeNumbers('.4.'), { episode: 5 });
  assert.deepEqual(episodeNumbers('2.4/10.0'), { season: 3, episode: 5 });
  assert.deepEqual(episodeNumbers('S03E05'), { season: 3, episode: 5 });
  assert.deepEqual(episodeNumbers('s3e5'), { season: 3, episode: 5 });
  assert.deepEqual(episodeNumbers('EP0123'), {});
  assert.deepEqual(episodeNumbers(null), {});
});

test('channel DTO: number as a string only when set; radio is TV-typed video', () => {
  const d = channelDto(ch);
  for (const k of ['Id', 'Name', 'ServerId', 'Type', 'MediaType', 'ChannelType', 'IsFolder', 'ImageTags', 'UserData']) assert.ok(k in d, k); // BaseItemDto
  assert.equal(d.Type, 'TvChannel');
  assert.equal(d.Number, '7');
  assert.equal(d.ChannelNumber, '7');
  assert.deepEqual(d.ImageTags, { Primary: 'abc.sig' });
  assert.equal((d.UserData as any).IsFavorite, true);
  assert.ok(!('Number' in channelDto({ ...ch, number: null })));
  const r = channelDto({ ...ch, radio: true });
  assert.equal(r.ChannelType, 'Radio');
  assert.equal(r.MediaType, 'Video');
  assert.equal(channelDto({ ...ch, nowPlaying: prog({}) }, { currentProgram: true }).CurrentProgram && true, true);
  assert.ok(!('CurrentProgram' in channelDto({ ...ch, nowPlaying: prog({}) })));
});

test('programme DTO: dates never null, ticks, episode numbers, timer ids', () => {
  const d = programDto(prog({ subtitle: 'Ep', episodeNum: '2.4.' }), ch, { timer: { id: 'r1', ruleId: 'u1' } });
  for (const k of ['Id', 'Type', 'Name', 'ChannelId', 'ChannelName', 'StartDate', 'EndDate', 'RunTimeTicks', 'IsSeries', 'IsMovie', 'IsNews', 'IsKids', 'IsSports', 'IsLive', 'IsPremiere', 'IsRepeat', 'TimerId', 'SeriesTimerId', 'UserData']) assert.ok(k in d, k);
  assert.equal(d.StartDate, '2026-12-21T20:00:00.000Z');
  assert.equal(d.RunTimeTicks, 36_000_000_000);
  assert.equal(d.ParentIndexNumber, 3);
  assert.equal(d.IndexNumber, 5);
  assert.equal(d.TimerId, toGuid('timer', 'r1'));
  assert.equal(d.SeriesTimerId, toGuid('seriestimer', 'u1'));
  assert.equal(d.ChannelId, toGuid('channel', 'c1'));
});

test('programme DTO: remote icon becomes a signed Vibe image tag; images: false skips it', () => {
  const p = prog({ iconUrl: 'https://example.invalid/icon.png' });
  const d = programDto(p, ch, {});
  assert.match(String((d.ImageTags as any).Primary), /^[^/]+\.[^/]+$/);
  assert.equal(d.ChannelPrimaryImageTag, 'abc.sig');
  assert.ok(!('Primary' in (programDto(p, ch, { images: false }).ImageTags as object)));
  assert.ok(!('TimerId' in programDto(p, ch, { timer: null })));
});

test('live media source: unopened vs playing', () => {
  const closed = liveMediaSourceDto(ch, null);
  assert.equal(closed.RequiresOpening, true);
  assert.equal(closed.OpenToken, toGuid('channel', 'c1'));
  assert.ok(!('LiveStreamId' in closed) && !('TranscodingUrl' in closed));
  const open = liveMediaSourceDto(ch, { sessionId: 'S1', token: 'tok' });
  for (const k of ['Id', 'Protocol', 'IsInfiniteStream', 'RequiresOpening', 'RequiresClosing', 'LiveStreamId', 'SupportsDirectPlay', 'SupportsDirectStream', 'SupportsTranscoding', 'TranscodingUrl', 'TranscodingSubProtocol', 'TranscodingContainer', 'MediaStreams']) assert.ok(k in open, k); // MediaSourceInfo
  assert.equal(open.LiveStreamId, 'S1');
  assert.equal(open.TranscodingUrl, `/videos/${toGuid('channel', 'c1')}/hls/S1/index.m3u8?ApiKey=tok&PlaySessionId=S1&LiveStreamId=S1`);
  assert.ok(!('RunTimeTicks' in open) || open.RunTimeTicks == null);
});
