// Hardware detection asks small programs (nvidia-smi, vainfo, PowerShell, ffmpeg itself) what there is. However long they
// take, everything else in the server or the worker goes on; one that doesn't end in its time is ended and leaves nothing behind.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { HwDetectReport, HwDevice } from '@mediamax/shared';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-hwdetect-'));
const file = (name: string, text: string) => {
  fs.writeFileSync(path.join(dir, name), text, { mode: 0o755 });
  return path.join(dir, name);
};
/** The programs that detection asks, in the place of the real ones. (Windows doesn't start a script like a program.) */
const scripts = process.platform !== 'win32';
const tool = (name: string, answers: string) => file(name, `#!/bin/sh\nsleep "\${TOOL_TAKES:-0}"\n${answers}\n`);
if (scripts) {
  tool('nvidia-smi', `[ -z "$NO_CARDS" ] || exit 9
if [ "$1" = -L ]; then echo 'GPU 0: NVIDIA GeForce RTX 3060 (UUID: GPU-1)'; echo 'GPU 1: Tesla P4 (UUID: GPU-2)'
else case "$1$DRIVER" in *driver_version*refused) echo 'Field "driver_version" is not a valid field to query.'; exit 2;; *driver_version*) more="\${DRIVER:+, $DRIVER}";; esac
  echo "0, 00000000:01:00.0$more"; echo "1, 00000000:02:00.0$more"; fi`);
  // (With CORES_TAKE it is asked for so long, after the cards, how many cores there are, and doesn't know.)
  tool('powershell', '[ -z "$NO_POWERSHELL" ] || exit 1\nprintf \'%s\\r\\n\' \'NVIDIA GeForce GTX 1050|PCI\\VEN_10DE&DEV_1C81&X\\4&1\' \'Intel(R) HD Graphics 630|PCI\\VEN_8086&DEV_5912&X\\3&2\'\n[ -z "$CORES_TAKE" ] || { sleep "$CORES_TAKE"; echo "cores|"; }');
  tool('wmic', '[ -z "$NO_CARDS" ] || exit 1\nprintf \'Name  \\r\\nAMD Radeon RX 580  \\r\\n\'');
  // (No encoder for anything: detection has nothing to try out and is over as soon as it has asked.)
  // With FAILED (a file it writes) its first list of filters is LIST and fails; the next one takes a second and is whole.
  process.env.MEDIAMAX_FFMPEG = tool('ffmpeg', `case "$*" in
  *-version) echo 'ffmpeg version 8.0-test Copyright';;
  *-hwaccels) printf 'Hardware acceleration methods:\\ncuda\\n';;
  *-encoders) echo ' A....D aac  AAC';;
  *-filters) if [ -n "$FAILED" ]; then [ -e "$FAILED" ] || { echo "$LIST" | tee "$FAILED"; exit 1; }; sleep 1; fi
    printf ' ... tonemap_opencl V->V x\\n ... subtitles V->V x\\n ... zscale V->V x\\n';;
  *-pix_fmts) echo 'IO... nv12  3 12';;
  *filter=tonemap_opencl) echo '     bt2390   8   E..V....... x';;
  *filter=subtitles) echo '   alpha   <boolean>   E..V....... x';;
esac`);
  process.env.PATH = `${dir}${path.delimiter}${process.env.PATH}`;
}
// (Only now: this reads which ffmpeg to use.)
const { REMOVE, until } = await import('./film-fake.ts');
after(() => fs.rmSync(dir, REMOVE));
const { askCards, cmd, detectHardware, detectIfChanged, findDevices, windowsQuestion } = await import('../src/services/hwdetect.ts');
const { ffmpegAvailable, ffmpegFeatures, ffmpegVersionString, setDetectReport } = await import('../src/services/transcoder.ts');

/**
 * What `work` gives, while a timer goes off every 20 ms and is never more than 200 ms late. A busy machine can hold one try
 * up; whoever waits for a slow program holds up every one. (What is only asked once, and then remembered, gets one try.)
 */
async function unhindered<T>(work: () => T | Promise<T>, { tries = 3, limit = 200 } = {}): Promise<T> {
  for (let left = tries - 1; ; left--) {
    let [last, late] = [performance.now(), 0];
    const look = () => {
      late = Math.max(late, performance.now() - last - 20);
      last = performance.now();
    };
    const timer = setInterval(look, 20);
    const answer = await work();
    look();
    clearInterval(timer);
    if (late <= limit) return answer;
    if (!left) assert.fail(`The timer was ${Math.round(late)} ms late`);
  }
}
const running = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

const says = file('says.mjs', `setTimeout(() => { console.log('Grafikkarte ä'); console.error('and a warning'); process.exitCode = Number(process.argv[3]); }, Number(process.argv[2]));`);
/** It doesn't end when it is asked to, and writes down its number. With an `other` it starts one more like itself. */
const stays = file('stays.mjs', `import fs from 'node:fs'; import { spawn } from 'node:child_process';
  const [, self, mine, other] = process.argv; process.on('SIGTERM', () => {}); setInterval(() => {}, 1000); console.log('so far');
  if (other) spawn(process.execPath, [self, other], { stdio: 'inherit' });
  fs.writeFileSync(mine + '.new', String(process.pid)); fs.renameSync(mine + '.new', mine);`);
/**
 * A program that stays, with another one of its own. (Not on Windows, where only the program itself is ended: none of those
 * that are asked there starts another.)
 */
function staying(name: string) {
  const files = (scripts ? ['itself', 'other'] : ['itself']).map((n) => path.join(dir, `${name}-${n}`));
  const there = () => files.filter((f) => fs.existsSync(f)).map((f) => Number(fs.readFileSync(f, 'utf8')));
  // (Nothing else would end them when the test fails.)
  after(() => there().filter(running).forEach((pid) => process.kill(pid, 'SIGKILL')));
  return { args: [stays, ...files], started: () => there().length === files.length, gone: () => !there().some(running) };
}

/** A server of its own that does what `code` says; `src` is where the services are. */
const server = (code: string, env: NodeJS.ProcessEnv) => spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', '--input-type=module', '-e',
  `const src = ${JSON.stringify(new URL('../src/services/', import.meta.url).href)};\n${code}`], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'], env: { ...process.env, ...env } });

test('a program that takes 2 s holds nothing up and says the same as a quick one', async () => {
  const quick = await cmd(process.execPath, [says, '0', '0']);
  assert.equal(quick, 'Grafikkarte ä\nand a warning\n');
  assert.equal(await unhindered(() => cmd(process.execPath, [says, '2000', '0'])), quick);
});

test('a program that fails, can\'t be started or says far too much gives nothing', async () => {
  assert.equal(await cmd(process.execPath, [says, '0', '3']), null);
  assert.equal(await cmd(path.join(dir, 'no-such-program'), []), null);
  assert.equal(await cmd(process.execPath, ['-e', 'console.log("x".repeat(3 << 20))']), null);
});

test('a program that waits for something to be typed gets an end at once', async () => {
  const t = Date.now();
  assert.equal(await cmd(process.execPath, ['-e', 'process.stdin.on("end", () => console.log("nothing typed")).resume()'], 20_000), 'nothing typed\n');
  assert.ok(Date.now() - t < 10_000, `after ${Date.now() - t} ms`);
});

test('a program that never ends is ended at its limit and leaves nothing behind', async () => {
  const program = staying('limit');
  const listening = () => ['exit', 'SIGHUP'].map((name) => process.listenerCount(name));
  const before = listening();
  const t = Date.now();
  assert.equal(await cmd(process.execPath, program.args, 3000), null);
  const ms = Date.now() - t;
  assert.ok(ms > 2900 && ms < 6000, `after ${ms} ms`);
  assert.ok(program.started());
  await until('all to be gone', program.gone);
  await cmd(process.execPath, [says, '0', '0']);
  assert.deepEqual(listening(), before, 'nothing is left that waits for the server\'s end');
});

for (const [what, end, how] of [
  ['ends', (p) => p.send('end'), [0, null]],
  // (As when its window is closed. On Windows the system ends everything in that.)
  ...(scripts ? [['loses its terminal', (p: ChildProcess) => p.kill('SIGHUP'), [null, 'SIGHUP']] as const] : []),
] as [string, (p: ChildProcess) => boolean, unknown[]][]) {
  test(`a server that ${what} while it asks two programs takes them with it, and ends as it would have without them`, async () => {
    const programs = [staying(`${what} 1`), staying(`${what} 2`)];
    const p = server(`const { cmd } = await import(src + 'hwdetect.ts');
      process.on('message', () => process.exit()); for (const args of ${JSON.stringify(programs.map((x) => x.args))}) void cmd(process.execPath, args, 60_000);`, { MEDIAMAX_DATA: path.join(dir, 'data') });
    await until('the programs', () => programs.every((x) => x.started()), 30_000);
    const ended = once(p, 'exit');
    end(p);
    assert.deepEqual(await ended, how);
    await until('all to be gone', () => programs.every((x) => x.gone()));
  });
}

test('the scheduled look: devices may come later, and a report that has come meanwhile counts', async () => {
  const card = (name: string): HwDevice => ({ kind: 'nvidia', path: null, name, driver: 'nvidia', vendor: 'nvidia', index: 0 });
  const report = (d: HwDevice) => ({ methods: [], devices: [d] }) as unknown as HwDetectReport;
  try {
    setDetectReport(report(card('RTX 3060')));
    assert.equal(await detectIfChanged(undefined, false, () => [card('RTX 3060')]), false);
    assert.equal(await detectIfChanged(undefined, false, async () => [card('RTX 3060')]), false);
    // The card has been swapped, and somebody has pressed "Detect hardware" by the time the devices are known.
    assert.equal(await detectIfChanged(undefined, false, async () => {
      setDetectReport(report(card('RTX 4060')));
      return [card('RTX 4060')];
    }), false);
  } finally {
    setDetectReport(null);
  }
});

/** (With its own ffmpeg this computer's server looks at its cards by itself, unless it is one that is being tested.) */
const asUsual = (name: string, env: NodeJS.ProcessEnv = {}) => ({ NODE_TEST_CONTEXT: undefined, MEDIAMAX_DATA: path.join(dir, name), ...env });
const noFfmpeg = { skip: !ffmpegAvailable() && 'ffmpeg not installed' };

test('a server asks for its cards when it has started, and VIBE_NO_HWDETECT=1 switches off only that', noFfmpeg, async () => {
  /** How often it has asked by itself, and how often once somebody has pressed "Detect hardware". */
  const started = async (name: string, env?: NodeJS.ProcessEnv) => {
    const p = server(`const { detectHardware, hardwareTest, initHardwareDetection, watchTiming } = await import(src + 'hwdetect.ts');
      const { setDetectReport } = await import(src + 'transcoder.ts');
      let asked = 0;
      hardwareTest.cards = async () => (asked++, []);
      hardwareTest.run = async () => ({ ok: false, error: 'not here', fps: null, timedOut: false });
      setDetectReport({ methods: [], devices: [] });
      watchTiming.firstMs = 100;
      initHardwareDetection();
      for (const t = Date.now(); !asked && Date.now() - t < 4000;) await new Promise((r) => setTimeout(r, 20));
      const byItself = asked;
      await detectHardware();
      process.send([byItself, asked - byItself], () => process.exit());`, asUsual(name, env));
    const [said] = await once(p, 'message');
    await once(p, 'exit');
    return said;
  };
  assert.deepEqual(await Promise.all([started('looks'), started('looks not', { VIBE_NO_HWDETECT: '1' })]), [[1, 1], [0, 1]]);
});

test('the first test of a server, which begins by itself, stores nothing when ffmpeg doesn\'t say what it can do, and is made up for', noFfmpeg, async () => {
  const p = server(`const { config } = await import(src + '../config.ts');
    const { hardwareTest, initHardwareDetection, onHardwareTest, watchTiming } = await import(src + 'hwdetect.ts');
    const { getDetectReport } = await import(src + 'transcoder.ts');
    hardwareTest.cards = async () => [];
    // (An ffmpeg with encoders is asked for its test clips first, and then they have to be there.)
    const { writeFileSync } = await import('node:fs');
    hardwareTest.run = async (args) => {
      if (args.at(-1).endsWith('.mp4')) writeFileSync(args.at(-1), '');
      return { ok: true, error: null, fps: 1, timedOut: false };
    };
    /** What is stored after each test. */
    const reports = [];
    const say = () => process.send(reports, () => process.exit());
    onHardwareTest({ running: (on) => {
      if (on) return;
      config.ffmpeg = ffmpeg;
      if (reports.push(getDetectReport(false)) === 2) say();
    } });
    // (No look comes in between: it would begin such a test as well.)
    Object.assign(watchTiming, { firstMs: 60_000, soonMs: 1000 });
    initHardwareDetection();
    // This one starts, and knows none of the questions.
    const { ffmpeg } = config;
    config.ffmpeg = process.execPath;
    setTimeout(say, 20_000);`, asUsual('first test'));
  const [reports] = (await once(p, 'message')) as [(HwDetectReport | null)[]];
  await once(p, 'exit');
  assert.deepEqual(reports.map((r) => r && [!!r.ffmpeg.version, !!r.incomplete]), [null, [true, false]]);
});

if (!scripts) {
  test('PowerShell answers, with nothing to type', async () => {
    assert.equal((await cmd('powershell', ['-NoProfile', '-Command', '1..2 | ForEach-Object { "$($_)|x" }'], 60_000))?.replace(/\r/g, ''), '1|x\n2|x\n');
  });

  test('Windows says which cards there are and how Vibe runs; a question that fails gives no answer', async () => {
    assert.match((await cmd('powershell', windowsQuestion(), 60_000)) ?? '', /^session\|\d+/);
    assert.equal(await cmd('powershell', windowsQuestion('Win32_NoSuchClass'), 60_000), null, 'else it would look like a computer without cards');
    const { devices, unanswered, runsIn } = await askCards();
    assert.deepEqual(unanswered, []);
    assert.ok(runsIn === 'background' || runsIn === 'desktop', `${runsIn}`);
    assert.ok(devices.every((d) => d.name !== 'session'));
  });
}

if (scripts) {
  test('looking for devices holds nothing up and finds the same, in the same order', async () => {
    const [linux, windows] = [await findDevices('linux'), await findDevices('win32')];
    assert.deepEqual(linux.filter((d) => d.kind === 'nvidia').map((d) => [d.index, d.name, d.pci]), [[0, 'NVIDIA GeForce RTX 3060', '0000:01:00.0'], [1, 'Tesla P4', '0000:02:00.0']]);
    assert.deepEqual(windows.map((d) => [d.index, d.name, d.pciId]), [[0, 'NVIDIA GeForce GTX 1050', '10de:1c81'], [1, 'Intel(R) HD Graphics 630', '8086:5912']]);
    process.env.TOOL_TAKES = '1';
    try {
      assert.deepEqual(await unhindered(() => findDevices('linux')), linux);
      assert.deepEqual(await unhindered(() => findDevices('win32')), windows);
      // Without PowerShell the older program is asked.
      process.env.NO_POWERSHELL = '1';
      assert.deepEqual((await unhindered(() => findDevices('win32'))).map((d) => d.name), ['AMD Radeon RX 580']);
    } finally {
      delete process.env.TOOL_TAKES;
      delete process.env.NO_POWERSHELL;
    }
  });

  test('programs that aren\'t done in time have not said that there is no card', async () => {
    // Nobody can be asked, so there is an answer: none.
    process.env.NO_CARDS = '1';
    process.env.NO_POWERSHELL = '1';
    try {
      assert.deepEqual((await askCards('linux')).unanswered, []);
      assert.deepEqual(await askCards('win32'), { devices: [], unanswered: ['windows-gpu'], runsIn: null }, 'but Windows always has one');
    } finally {
      delete process.env.NO_CARDS;
      delete process.env.NO_POWERSHELL;
    }
    process.env.TOOL_TAKES = '30';
    try {
      const [linux, windows] = await Promise.all([askCards('linux'), askCards('win32')]);
      assert.deepEqual([linux.unanswered, linux.runsIn], [['nvidia'], null]);
      assert.deepEqual(windows, { devices: [], unanswered: ['windows-gpu'], runsIn: null });
    } finally {
      delete process.env.TOOL_TAKES;
    }
  });

  test('a computer that is slow to say which cards it has, and then doesn\'t say how many cores: its cards still count', async () => {
    const quick = await askCards('win32');
    assert.equal(quick.devices.length, 2);
    // (For its cards it has 10 s. The question about the cores ends by itself after 3 s.)
    Object.assign(process.env, { TOOL_TAKES: '7.5', CORES_TAKE: '3' });
    try {
      assert.deepEqual(await askCards('win32'), quick);
    } finally {
      delete process.env.TOOL_TAKES;
      delete process.env.CORES_TAKE;
    }
  });

  test('NVIDIA\'s driver is asked for with the address, and the address alone where that is refused', async () => {
    const versions = async () => (await askCards('linux')).devices.filter((d) => d.kind === 'nvidia').map((d) => [d.pci, d.driverVersion]);
    assert.deepEqual(await versions(), [['0000:01:00.0', null], ['0000:02:00.0', null]]);
    process.env.DRIVER = '560.35.03';
    try {
      assert.deepEqual(await versions(), [['0000:01:00.0', '560.35.03'], ['0000:02:00.0', '560.35.03']]);
      process.env.DRIVER = 'refused';
      assert.deepEqual(await versions(), [['0000:01:00.0', null], ['0000:02:00.0', null]]);
    } finally {
      delete process.env.DRIVER;
    }
  });

  test('a whole detection holds nothing up; two callers share one, and what a conversion wants to know is known afterwards', async () => {
    ffmpegVersionString(); // (a server asks for that when it starts)
    process.env.TOOL_TAKES = '1';
    try {
      const [a, b] = await unhindered(() => Promise.all([detectHardware(), detectHardware()]), { tries: 1, limit: 700 });
      assert.equal(a, b);
      assert.deepEqual([a.ffmpeg.version, a.ffmpeg.hwaccels, a.ffmpeg.filters], ['8.0-test', ['cuda'], ['subtitles', 'tonemap_opencl', 'zscale']]);
      const t = Date.now();
      const { openclBt2390, subtitlesAlpha, hasFilter } = ffmpegFeatures();
      assert.deepEqual([openclBt2390, subtitlesAlpha, hasFilter('zscale'), hasFilter('overlay_cuda')], [true, true, true, false]);
      assert.ok(Date.now() - t < 700, 'without asking again');
      process.env.TOOL_TAKES = '0';
      // Another card: it looks again.
      assert.equal(await detectIfChanged(undefined, false, async () => []), true);
    } finally {
      delete process.env.TOOL_TAKES;
      setDetectReport(null);
    }
  });

  test('on Windows an NVIDIA card is tested with NVIDIA\'s own number, and the report says it', async () => {
    const own = path.join(dir, 'two-cards');
    fs.mkdirSync(own);
    tool('two-cards/powershell', 'printf \'%s\\r\\n\' \'Intel(R) HD Graphics 630|PCI\\VEN_8086&DEV_5912&X\\3&2\' \'NVIDIA GeForce GTX 1050|PCI\\VEN_10DE&DEV_1C81&X\\4&1\'');
    const ffmpeg = tool('two-cards/ffmpeg', `case "$*" in
  *-version) echo 'ffmpeg version 8.0-test Copyright';;
  *-encoders) echo ' V....D h264_nvenc  NVIDIA';;
  *testsrc2*) echo "$CUDA_DEVICE_ORDER $*" >> "$0.tests";;
esac`);
    /** What the report says about the card, and in which order FFmpeg was told to count and which number it got. */
    const detected = async (order?: string) => {
      fs.rmSync(`${ffmpeg}.tests`, { force: true });
      const p = server(`const { detectHardware } = await import(src + 'hwdetect.ts');
        Object.defineProperty(process, 'platform', { value: 'win32' });
        const { methods } = await detectHardware();
        const card = methods.find((m) => m.hwAccel === 'nvenc');
        process.send([card.id, card.gpuIndex, card.cudaIndex, card.works], () => process.exit());`,
      { MEDIAMAX_DATA: path.join(own, 'data'), MEDIAMAX_FFMPEG: ffmpeg, PATH: `${own}${path.delimiter}${process.env.PATH}`, CUDA_DEVICE_ORDER: order });
      const [said] = await once(p, 'message');
      await once(p, 'exit');
      return [said, fs.readFileSync(`${ffmpeg}.tests`, 'utf8').match(/^\S+|cuda=\S+/gm)];
    };
    const card = ['nvenc:1', 1, 0, true];
    assert.deepEqual(await detected(), [card, ['PCI_BUS_ID', 'cuda=cu:0']]);
    assert.deepEqual(await detected('FASTEST_FIRST'), [card, ['FASTEST_FIRST', 'cuda=cu:0']], 'somebody has set it otherwise');
  });

  test('after a restart, a test of the cards with another driver leaves what is known of ffmpeg, also where that says less this time; films ask it again', async () => {
    const own = path.join(dir, 'restart');
    fs.mkdirSync(own);
    const ffmpeg = tool('restart/ffmpeg', `case "$*" in
  *-version) echo 'ffmpeg version 8.0-test Copyright';;
  *-encoders) echo ' V....D h264_nvenc  NVIDIA';;
  *-filters) printf ' ... tonemap_opencl V->V x\\n ... subtitles V->V x\\n';;
  *-hwaccels) [ -z "$BUSY" ] || exit 1; printf 'Hardware acceleration methods:\\ncuda\\n';;
  *filter=*) [ -z "$BUSY" ] || { sleep 1; exit 1; }; printf '     bt2390   8   E..V....... x\\n   alpha   <boolean>   E..V....... x\\n';;
esac`);
    /**
     * What a server says that has looked at its cards after its start: whether something was new, its report, and what its films know
     * of ffmpeg's filters once that is no longer busy. And how late a timer was during the look.
     */
    const started = async (env: NodeJS.ProcessEnv) => {
      const p = server(`const { detectIfChanged } = await import(src + 'hwdetect.ts');
        const { ffmpegFeatures, getDetectReport } = await import(src + 'transcoder.ts');
        Object.defineProperty(process, 'platform', { value: 'linux' });
        let [last, late] = [performance.now(), 0];
        const look = () => { late = Math.max(late, performance.now() - last - 20); last = performance.now(); };
        setInterval(look, 20);
        const found = await detectIfChanged();
        look();
        const { ranAt, ffmpeg, methods } = getDetectReport(false);
        delete process.env.BUSY;
        const { openclBt2390, subtitlesAlpha } = ffmpegFeatures();
        process.send([{ found, ranAt, ffmpeg, films: { openclBt2390, subtitlesAlpha }, drivers: methods.filter((m) => m.hwAccel === 'nvenc' && m.works).map((m) => m.driverVersion) }, late], () => process.exit());`,
      { MEDIAMAX_DATA: path.join(own, 'data'), MEDIAMAX_FFMPEG: ffmpeg, ...env });
      const [[said, late]] = await once(p, 'message');
      await once(p, 'exit');
      assert.ok(late < 700, `The timer was ${Math.round(late)} ms late`);
      return said as { found: boolean; ranAt: string; ffmpeg: HwDetectReport['ffmpeg']; films: object; drivers: string[] };
    };
    const first = await started({ DRIVER: '560.35.03' });
    assert.deepEqual([first.ffmpeg.hwaccels, first.ffmpeg.encoders, first.drivers], [['cuda'], ['h264_nvenc'], ['560.35.03', '560.35.03']]);
    assert.deepEqual([(first.ffmpeg as { features?: unknown }).features, first.films], Array(2).fill({ openclBt2390: true, subtitlesAlpha: true }));
    // (Else a server would take this worker's films for those of another ffmpeg, and forget how fast its cards are.)
    assert.deepEqual(await started({ DRIVER: '570.10', BUSY: '1' }), { ...first, drivers: ['570.10', '570.10'] });
  });

  test('a test that nobody asked for also fails when ffmpeg doesn\'t say what its filters can do, and remembers nothing of that', async () => {
    const own = path.join(dir, 'filters');
    fs.mkdirSync(own);
    const ffmpeg = tool('filters/ffmpeg', `case "$*" in
  *-version) echo 'ffmpeg version 8.0-test Copyright';;
  *-filters) printf ' ... tonemap_opencl V->V x\\n ... subtitles V->V x\\n';;
  *filter=subtitles) [ -z "$BUSY" ] || exit 1; echo '   alpha   <boolean>   E..V....... x';;
  *filter=*) echo '     bt2390   8   E..V....... x';;
esac`);
    const p = server(`const { detectHardware } = await import(src + 'hwdetect.ts');
      const { getDetectReport } = await import(src + 'transcoder.ts');
      const alone = () => detectHardware(undefined, { asked: false }).then(() => 'passed', (e) => e.message);
      const first = [await alone(), getDetectReport(false)];
      delete process.env.BUSY;
      process.send([...first, await alone(), getDetectReport(false).ffmpeg.features], () => process.exit());`, { MEDIAMAX_DATA: path.join(own, 'data'), MEDIAMAX_FFMPEG: ffmpeg, BUSY: '1' });
    const [[failed, report, passed, features]] = await once(p, 'message');
    await once(p, 'exit');
    assert.match(failed, /ffmpeg hasn't said what it can do/);
    assert.deepEqual([report, passed, features], [null, 'passed', { openclBt2390: true, subtitlesAlpha: true }]);
  });

  // Remembered, it would leave every film without tone mapping and drawn subtitles until the next start.
  for (const [name, list] of [['says nothing', ''], ['ends in the middle of its list', ' ... zscale V->V x']]) {
    test(`the first list of filters fails (${name}): it is asked for again, which holds nothing up either`, async () => {
      const own = path.join(dir, name);
      const p = server(`const { detectHardware } = await import(src + 'hwdetect.ts');
        const { ffmpegFeatures, ffmpegVersionString } = await import(src + 'transcoder.ts');
        ffmpegVersionString();
        let [last, late] = [performance.now(), 0];
        const look = () => { late = Math.max(late, performance.now() - last - 20); last = performance.now(); };
        setInterval(look, 20);
        const { ffmpeg } = await detectHardware();
        look();
        const { openclBt2390, subtitlesAlpha, hasFilter } = ffmpegFeatures();
        process.send({ late, first: ffmpeg.filters, knows: [openclBt2390, subtitlesAlpha, hasFilter('zscale'), hasFilter('overlay_cuda')] }, () => process.exit());`,
      { MEDIAMAX_DATA: own, FAILED: `${own}.failed`, LIST: list });
      const [{ late, first, knows }] = (await once(p, 'message')) as [{ late: number; first: string[]; knows: boolean[] }];
      await once(p, 'exit');
      assert.deepEqual(first, list ? ['zscale'] : [], 'the first list has failed');
      assert.deepEqual(knows, [true, true, true, false]);
      assert.ok(late < 700, `The timer was ${Math.round(late)} ms late`);
    });
  }
}
