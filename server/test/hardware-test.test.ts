// Hardware tests let the converter work for a moment on each card. Such a test is over when its time is up, whatever its program
// does: one that hangs in a driver must hold up neither the tests after it nor whoever waits for them.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { RunResult } from '../src/services/hwdetect.ts';

const { REMOVE, until } = await import('./film-fake.ts');
const { detectHardware, hardwareTest, runFfmpeg } = await import('../src/services/hwdetect.ts');
const { hasEncoder, hasFilter, pickToneMap, workerEncoderWorks } = await import('../src/services/transcoder.ts');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-hardware-test-'));
after(() => fs.rmSync(dir, REMOVE));
const script = (name: string, text: string) => {
  fs.writeFileSync(path.join(dir, name), `#!/bin/sh\n${text}\n`, { mode: 0o755 });
  return path.join(dir, name);
};

test('a test that would never end is over at its limit', async () => {
  const t = Date.now();
  const r = await runFfmpeg(['-re', '-f', 'lavfi', '-i', 'testsrc2', '-f', 'null', '-'], 1000);
  assert.deepEqual([r.ok, r.timedOut, r.error], [false, true, 'Timed out after 1s']);
  assert.ok(Date.now() - t < 4000, `after ${Date.now() - t} ms`);
  await until('it to be gone', () => !r.stillThere!());
});

/** (Windows doesn't start a script like a program.) */
const scripts = process.platform !== 'win32';

if (scripts) {
  test('also when another program keeps its output open', async () => {
    const bin = script('holds', 'sleep 15 &\nsleep 15');
    const t = Date.now();
    assert.equal((await runFfmpeg([], 500, bin)).timedOut, true);
    assert.ok(Date.now() - t < 3000, `after ${Date.now() - t} ms`);
  });
}

test('a program that can\'t be ended is known to be there, and doesn\'t keep Vibe going', async () => {
  // (Here nothing can be ended, as when it is stuck in a driver. It ends by itself after 15 s.)
  const vibe = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', `import { ChildProcess } from 'node:child_process';
    ChildProcess.prototype.kill = process.kill = () => true;
    const { askTool } = await import(${JSON.stringify(new URL('../src/util/tool.ts', import.meta.url).href)});
    const r = await askTool(process.execPath, ['-e', 'setTimeout(() => {}, 15_000)'], 500);
    process.send([r.timedOut, r.stillThere()]);`], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  const ended = once(vibe, 'exit');
  assert.deepEqual((await once(vibe, 'message'))[0], [true, true]);
  const t = Date.now();
  await ended;
  assert.ok(Date.now() - t < 5000, `after ${Date.now() - t} ms`);
});

test('a program that says a great deal, as some drivers do, passes or fails as any other', async () => {
  // 2 MB, some lines for each picture.
  const r = await runFfmpeg(['-loglevel', 'info', '-f', 'lavfi', '-i', 'testsrc2=size=64x64:rate=1000', '-t', '5', '-vf', 'showinfo', '-f', 'null', '-']);
  assert.deepEqual([r.ok, r.error], [true, null]);
  if (scripts) {
    const bad = await runFfmpeg([], 10_000, script('talks', 'yes "a word from the driver" | head -c 3000000 >&2\necho >&2\necho "No such encoder" >&2\nexit 1'));
    assert.deepEqual([bad.ok, bad.timedOut, bad.error?.split(' | ').at(-1)], [false, false, 'No such encoder']);
  }
});

if (process.platform === 'linux') {
  /**
   * A hardware detection on a computer with two NVIDIA cards, on which `run` stands for the converter: it gets the card's number
   * and the encoder. Gives what was tried on each card, and what the report says about the two. With `processor`, which stands
   * for the converter in the processor's own tests, the same for the processor.
   */
  const detected = async (run: (card: number, encoder: string) => RunResult, processor?: (what: string) => RunResult) => {
    const tried: string[][] = [[], []];
    const own: string[] = [];
    const [usual, usualPath] = [hardwareTest.run, process.env.PATH];
    script('nvidia-smi', `if [ "$1" = -L ]; then echo 'GPU 0: NVIDIA One (UUID: GPU-1)'; echo 'GPU 1: NVIDIA Two (UUID: GPU-2)'
else echo '0, 00000000:01:00.0'; echo '1, 00000000:02:00.0'; fi`);
    process.env.PATH = `${dir}${path.delimiter}${usualPath}`;
    hardwareTest.run = async (args) => {
      const card = args.join(' ').match(/cuda=cu:(\d)/)?.[1];
      if (!card) {
        // (Without `processor` neither test clips nor the processor: that is about the cards.)
        if (!processor) return { ok: false, error: 'not here', fps: null, timedOut: false };
        const clip = args.at(-1)!;
        if (clip.endsWith('.mp4')) {
          fs.writeFileSync(clip, '');
          return fine;
        }
        const what = args.join(' ').match(/libplacebo|tonemap/)?.[0] ?? args[args.indexOf('-c:v') + 1];
        own.push(what);
        return processor(what);
      }
      const encoder = args[args.indexOf('-c:v') + 1];
      tried[Number(card)].push(encoder);
      return run(Number(card), encoder);
    };
    try {
      const report = await detectHardware();
      const by = (hw: string) => report.methods.filter((m) => m.hwAccel === hw);
      return { tried, cards: by('nvenc'), own, processor: by('none')[0], report };
    } finally {
      hardwareTest.run = usual;
      process.env.PATH = usualPath;
    }
  };
  const fine: RunResult = { ok: true, error: null, fps: 100, timedOut: false };
  const late = (stillThere: () => boolean): RunResult => ({ ok: false, error: 'Timed out after 20s', fps: null, timedOut: true, stillThere });

  test('while a card\'s last program is still there, no new test starts on that card', async () => {
    let there = true;
    const hangs = (card: number) => (card === 0 ? late(() => there) : fine);
    const first = await detected(hangs);
    assert.deepEqual([first.tried[0], first.cards.map((m) => m.error)], [['h264_nvenc'], ['Timed out after 20s', null]]);

    const second = await detected(hangs);
    assert.deepEqual([second.tried[0], second.cards.map((m) => m.error)], [[], ['Timed out after 20s', null]]);
    assert.deepEqual(second.tried[1], first.tried[1], 'the other card is tested as ever');

    there = false;
    const third = await detected(() => fine);
    assert.deepEqual([third.tried[0], third.cards.map((m) => m.works)], [first.tried[1], [true, true]]);
  });

  test('a program that has just been ended and takes a moment to go doesn\'t keep its card from the next test', async () => {
    const { tried, cards } = await detected((card, encoder) => {
      const t = Date.now();
      return card === 0 && encoder === 'hevc_nvenc' ? late(() => Date.now() - t < 300) : fine;
    });
    assert.deepEqual(tried[0].slice(0, 3), ['h264_nvenc', 'hevc_nvenc', 'av1_nvenc']);
    assert.deepEqual([cards[0].encode.hevc.error, cards[0].encode.av1.works], ['Timed out after 20s', true]);
  });

  // One of the processor's tests runs on a graphics card: tone mapping with libplacebo, on the card that Vulkan picks.
  const lacks = [...['libplacebo', 'zscale', 'tonemap'].filter((f) => !hasFilter(f)), ...['libx264', 'libx265'].filter((e) => !hasEncoder(e))][0];
  const skip = !!lacks && `no ${lacks}`;

  test('a program that is stuck on a graphics card doesn\'t count against the processor', { skip }, async () => {
    let there = true;
    const hangs = (what: string) => (what === 'libplacebo' ? late(() => there) : fine);
    const first = await detected(() => fine, hangs);
    assert.deepEqual(first.own, ['libx264', 'libplacebo', 'tonemap'], 'its own tone mapping is tried as well');
    assert.deepEqual([first.processor.toneMapping.path, pickToneMap('none', 'linux', false)], ['software', 'software']);

    const second = await detected(() => fine, hangs);
    assert.deepEqual(second.own, ['libx264', 'tonemap'], 'tested again, only no other program joins the one that is stuck');
    assert.deepEqual(second.processor.toneMapping.tried.map((t) => [t.path, t.error]), [['libplacebo', 'Timed out after 20s'], ['software', null]]);
    assert.deepEqual([second.processor.works, workerEncoderWorks('none', 'h264', second.processor, second.report)], [true, true]);

    there = false;
    const third = await detected(() => fine, () => fine);
    assert.deepEqual([third.own, third.processor.toneMapping.path], [['libx264', 'libplacebo'], 'libplacebo']);
  });

  test('while any card\'s last program is still there, the processor\'s tests start none on a card either', { skip }, async () => {
    let there = true;
    const hangs = (card: number) => (card === 1 ? late(() => there) : fine);
    await detected(hangs, () => fine);
    const { own, processor } = await detected(hangs, () => fine);
    assert.deepEqual([own, processor.works, processor.toneMapping.path], [['libx264', 'tonemap'], true, 'software']);

    there = false;
    assert.deepEqual((await detected(() => fine, () => fine)).own, ['libx264', 'libplacebo']);
  });
}
