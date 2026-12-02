// Subtitle text filter (transcoding phase 5): swear-word masking with whole-word matching (the "Scunthorpe" problem),
// the viewer's plain-text replacements, ASS scripts, and the profile preference (validated, on for Kids profiles).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const pf = await import('../src/services/profanity.ts');
const { createUser, getUser, updateMe, normalizeTextFilter } = await import('../src/services/auth.ts');
const { createProfile } = await import('../src/services/profiles.ts');

test('swear words are masked as whole words, keeping the first letter or not', () => {
  assert.equal(pf.maskProfanity('What the fuck is this shit?'), 'What the f*** is this s***?');
  assert.equal(pf.maskProfanity('Fucking hell, you BASTARD.', 'full'), '******* hell, you *******.');
  assert.equal(pf.maskProfanity('You motherfucker!\n- Bullshit.'), 'You m***********!\n- B*******.');
  assert.equal(pf.maskProfanity("He's a bitch's son, fuckin' idiot"), "He's a b****'s son, f*****' idiot");
  // Romanian, with and without diacritics (and the old cedilla letters).
  assert.equal(pf.maskProfanity('Du-te-n pulă, ce căcat!'), 'Du-te-n p***, ce c****!');
  assert.equal(pf.maskProfanity('Pizda mătii, muie'), 'P**** mătii, m***');
  assert.equal(pf.maskProfanity('Târfă ordinară'), 'T**** ordinară');
});

test('innocent words that contain a swear word are left alone (Scunthorpe)', () => {
  const clean = [
    'Scunthorpe United', 'a classic class in Sussex', 'the assassin will assume', 'Penistone and Cockermouth', 'Dickens wrote it',
    'a cocktail of shiitake', 'Matsushita and Yoshitaka', 'bass and grass', 'cumulative therapist', 'pass the hello',
    // Romanian: pulover (sweater), muiere (woman), futurist, cacao, curvatură (curvature), computer.
    'un pulover pentru muiere', 'stil futurist', 'cacao fierbinte', 'curvatură mare', 'computer nou',
    'Dick Grayson and Moby Dick', 'the cock crowed', 'Wankel engine',
    // Both lists apply to every subtitle: no word that is ordinary in the other language.
    'Pâinile sunt arse.', 'Watch the curve ahead.', 'Mind the curve!',
  ];
  for (const t of clean) assert.equal(pf.maskProfanity(t), t, t);
  assert.equal(pf.isProfane('ass'), true);
  assert.equal(pf.isProfane('class'), false);
});

test('word replacements: plain text, whole words, any case, one pass, regex characters are literal', () => {
  const list = [{ from: 'damn', to: 'darn' }, { from: 'oh my god', to: 'oh my gosh' }, { from: 'a.b', to: 'X' }, { from: '(?:x+)+$', to: 'safe' }];
  assert.equal(pf.replaceWords('Damn it! DAMN. damnation', list), 'Darn it! DARN. damnation');
  assert.equal(pf.replaceWords('Oh my\ngod, oh  my god', list), 'Oh my gosh, oh my gosh', 'phrases match across spaces and line breaks');
  assert.equal(pf.replaceWords('a.b acb', list), 'X acb', '"." is a literal dot');
  assert.equal(pf.replaceWords('(?:x+)+$ xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxy', list), 'safe xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxy');
  // A replacement's output is never replaced again.
  assert.equal(pf.replaceWords('cat dog', [{ from: 'cat', to: 'dog' }, { from: 'dog', to: 'cat' }]), 'dog cat');
  assert.equal(pf.replaceWords('text', []), 'text');
});

test('the filter: replacements first, then masking; off when nothing is set', () => {
  assert.equal(pf.textFilter(null), null);
  assert.equal(pf.textFilter({ profanity: false, replacements: [] }), null);
  const f = pf.textFilter({ profanity: true, mask: 'full', replacements: [{ from: 'shit', to: 'shoot' }] })!;
  assert.equal(f('Oh shit, fuck.'), 'Oh shoot, ****.');
  assert.equal(pf.textFilterKey({ profanity: false }), '');
  assert.notEqual(pf.textFilterKey({ profanity: true }), pf.textFilterKey({ profanity: true, mask: 'full' }));
});

test('ASS scripts: only the spoken text of Dialogue lines is filtered', () => {
  const ass = [
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    'Dialogue: 0,0:00:01.00,0:00:02.00,Fuck,Shit,0,0,0,,{\\i1}Fuck{\\i0} you,\\Nshithead',
    'Comment: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,fuck',
  ].join('\n');
  const out = pf.filterAss(ass, pf.textFilter({ profanity: true })!);
  assert.match(out, /Dialogue: 0,0:00:01.00,0:00:02.00,Fuck,Shit,0,0,0,,\{\\i1\}F\*\*\*\{\\i0\} you,\\Ns\*\*\*\*\*\*\*$/m);
  assert.match(out, /^Comment: .*,,fuck$/m, 'comments are not shown, left alone');
});

test('profile preference: validated, merged, and on by default for Kids profiles', async () => {
  const n = normalizeTextFilter({ profanity: 'yes', mask: 'full', replacements: [{ from: '  oh   my  ', to: 'gosh\n' }, { from: 'OH MY', to: 'x' }, { from: '', to: 'y' }, 'bad', { from: 'a'.repeat(80), to: 1 }] });
  assert.equal(n.profanity, undefined);
  assert.equal(n.mask, 'full');
  assert.deepEqual(n.replacements, [{ from: 'oh my', to: 'gosh' }, { from: 'a'.repeat(60), to: '' }]);
  assert.equal(normalizeTextFilter({ replacements: Array.from({ length: 80 }, (_, i) => ({ from: `w${i}`, to: '' })) }).replacements!.length, 50);
  assert.deepEqual(normalizeTextFilter({ mask: null }, { profanity: true, mask: 'full' }), { profanity: true }, 'null clears a field');

  const owner = await createUser({ username: 'filter-owner', password: 'pass1234' });
  assert.equal(owner.preferences.subtitleFilter, undefined, 'off (unset) for grown-up profiles');
  let me = await updateMe(owner.id, { preferences: { subtitleFilter: { profanity: true, replacements: [{ from: 'damn', to: 'darn' }] } } as never });
  assert.deepEqual(me.preferences.subtitleFilter, { profanity: true, replacements: [{ from: 'damn', to: 'darn' }] });
  me = await updateMe(owner.id, { preferences: { subtitleFilter: { mask: 'full' } } as never });
  assert.deepEqual(me.preferences.subtitleFilter, { profanity: true, mask: 'full', replacements: [{ from: 'damn', to: 'darn' }] }, 'merged field by field');

  const kid = await createProfile(owner, owner.id, { displayName: 'Kid', isKids: true });
  assert.equal(getUser(kid.id).preferences.subtitleFilter?.profanity, true, 'Kids profiles start with the filter on');
  const off = await updateMe(kid.id, { preferences: { subtitleFilter: { profanity: false } } as never });
  assert.equal(off.preferences.subtitleFilter?.profanity, false, 'and can turn it off');
  assert.equal(getUser(kid.id).preferences.subtitleFilter?.profanity, false);
});

test('a longer replacement that only half-matches leaves room for a shorter one', () => {
  const list = [{ from: 'hell', to: 'heck' }, { from: 'hell no', to: 'heck no' }];
  assert.equal(pf.replaceWords('Hell nope', list), 'Heck nope');
  assert.equal(pf.replaceWords('Hell no!', list), 'Heck no!');
  assert.equal(pf.replaceWords('hello', list), 'hello');
});

test('subtitle files for players that load them themselves: only cue text is filtered', () => {
  const f = pf.textFilter({ profanity: true, mask: 'first' })!;
  const vtt = 'WEBVTT\n\nNOTE damn this note stays\n\n1\n00:00:01.000 --> 00:00:04.000\n<i>This is a damn</i> test\n\nSTYLE\n::cue { color: damn }\n';
  assert.equal(pf.filterCueDocument(vtt, f), 'WEBVTT\n\nNOTE damn this note stays\n\n1\n00:00:01.000 --> 00:00:04.000\n<i>This is a d***</i> test\n\nSTYLE\n::cue { color: damn }\n');
  const srt = '1\r\n00:00:01,000 --> 00:00:04,000\r\nWhat the fuck\r\n\r\n';
  assert.equal(pf.filterCueDocument(srt, f), '1\r\n00:00:01,000 --> 00:00:04,000\r\nWhat the f***\r\n\r\n');
  assert.equal(pf.withTextFilter('/api/v1/stream/subtitles/m/3.vtt?token=x', { profanity: true }), '/api/v1/stream/subtitles/m/3.vtt?token=x&filter=1');
  assert.equal(pf.withTextFilter('/s/3.vtt', {}), '/s/3.vtt', 'unchanged when the filter is off');
});
