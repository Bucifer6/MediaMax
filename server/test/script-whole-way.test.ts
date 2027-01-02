import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { comes, whoCouldHave } from '../../scripts/lib/wholeWay.mjs';

/* What worker-whole-way.mjs says when something is wrong, and what it still keeps then. */

test('what has to come may fail to answer meanwhile, and only the last failure is told when it never comes', async () => {
  const answers = [() => { throw new Error('500'); }, () => null, () => 'there'];
  assert.equal(await comes(() => answers.shift()!(), 5, 'the computer'), 'there');

  let looks = 0;
  await assert.rejects(comes(() => { throw new Error(`refused ${++looks}`); }, 0.5, 'the computer'), (e: Error) => /^the computer: not within 0\.5 s\. .*refused \d+$/.test(e.message) && e.message.endsWith(` ${looks}`));
  // (It has answered since, so that is over.)
  const later = [() => { throw new Error('500'); }];
  await assert.rejects(comes(() => later.shift()?.() ?? null, 0.5, 'the computer'), { message: 'the computer: not within 0.5 s' });
});

test('of a film that the wrong one converts it is told how fast both are, how much is free, and where the last films went', () => {
  const processor = (times: number | null) => ({ method: 'none', name: 'CPU', works: true, speed: times && { fullHd: { times } } });
  const told = whoCouldHave({
    server: { devices: [{ method: 'nvenc', name: 'Card', works: false, speed: null }, processor(1.9)] },
    computers: [{ name: 'Garage PC', state: 'ready', free: 0.43, takesNew: true, onlyWhenBusy: 'fullScreen', devices: [processor(1.868)] }],
    lastChoices: [{ to: 'Software (CPU)', toSpare: 2.94, why: 'comfortable' }, { to: 'Garage PC: CPU', toSpare: null, why: 'by the settings' }],
  });
  for (const part of ['Garage PC', 'ready', '1.87', '43 %', 'fullScreen', '1.9 ', 'Software (CPU), 2.94 to spare (comfortable)', 'Garage PC: CPU (by the settings)']) assert.ok(told.includes(part), `${part}: ${told}`);
  assert.doesNotMatch(told, /Card/, 'a card that doesn\'t work converts nothing');
  assert.match(whoCouldHave({ server: { devices: [processor(null)] }, computers: [], lastChoices: [] }), /no computer.*not measured/s);
});

test('a script that crashes ends only when everything is put away', () => {
  const code = `
    import { runScript } from ${JSON.stringify(new URL('../../scripts/lib/programs.mjs', import.meta.url).href)};
    await runScript(() => new Promise(() => setTimeout(() => { throw new Error('crash'); }, 10)), async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      console.log('kept');
    });`;
  const { status, stdout } = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', timeout: 20_000 });
  assert.deepEqual([status, stdout.trim()], [1, 'kept']);
});
