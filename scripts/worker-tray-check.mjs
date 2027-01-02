#!/usr/bin/env node
/**
 * Tries Vibe Worker's program for Windows (packaging/windows-worker/VibeWorkerTray.cs). What it does without an icon: keep the PC
 * awake, tell of a shutdown, measure films, name the sessions in use, and end when it is told to. Once as the signed-in person
 * and once as LOCAL SERVICE with nobody at its screen, which is how the worker runs in the background. And the icon: what it says
 * of its session, its menu, that it opens the page only for a worker that has shown its key, and that as a tray app it starts the
 * worker, ends it, and switches to the background and back. The worker is a stand-in there, and so is setup's script.
 *
 *   node scripts/worker-tray-check.mjs --program build/VibeWorkerTray.exe [--short]
 *
 * --short: without what takes long because it waits: the other ways in which a switch comes to nothing, what the icon says when nobody answers for a minute, a shutdown that
 * is cancelled, and a worker that ends again and again.
 *
 * For GitHub's Windows machine (.github/workflows/worker-app.yml), or one that nobody needs: as administrator, in a signed-in
 * session, and without Vibe Worker. It makes an account, sets the power plan to "never sleep", leaves the browser open and locks
 * the screen at the end. Node builtins only.
 *
 * It prints one line per check, `PASS|FAIL|INFO <name>: <measured>`, and goes on after a FAIL, so that a single run tells
 * everything. Exit code 0 when no check failed, 1 otherwise. What it can't try is a PC that really sleeps or shuts down.
 *
 * It starts itself again (--worker <port> <name>) as a stand-in for the worker, from a copy of Node called vibe-worker.exe. That
 * one starts the program, passes its words on to here and those from here back, and has a "film" that takes processor time.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';

const REASON = 'Vibe Worker is converting a film';
const LOCAL_SERVICE = 'S-1-5-19';
const SHORT = process.argv.includes('--short');
/** ENDSESSION_LOGOFF: only somebody signs out. */
const [SIGN_OUT, SHUTDOWN] = [0x80000000, 0];

/* ------------------------------ the stand-in for the worker ------------------------------ */

async function standIn(port, name) {
  const line = net.connect({ port: Number(port), host: '127.0.0.1', allowHalfOpen: true });
  const say = (what) => line.write(`${typeof what === 'string' ? what : JSON.stringify(what)}\n`);
  const beside = (file) => path.join(path.dirname(process.execPath), file);
  const copy = spawn(beside('VibeWorkerTray.exe'), ['--watch'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  const film = spawn(process.execPath, ['-e', 'for (const t = Date.now(); Date.now() - t < 120_000; );'], { stdio: 'ignore', windowsHide: true });
  say({ name, worker: process.pid, copy: copy.pid, film: film.pid });
  createInterface({ input: copy.stdout }).on('line', say);
  copy.on('close', (code) => {
    say({ type: 'ended', code });
    film.kill();
    line.end();
  });
  copy.stdin.on('error', () => {}); // it has ended already
  for await (const word of createInterface({ input: line })) {
    const [, bits] = /^send (\d+)$/.exec(word) ?? [];
    if (bits === undefined) copy.stdin.write(`${word}\n`);
    else {
      // From here, because a window only hears programs of its own session.
      const send = spawn(beside('send.exe'), [String(copy.pid), bits], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
      createInterface({ input: send.stdout }).on('line', (ms) => say({ type: 'sent', ms: Number(ms) }));
    }
  }
  copy.stdin.end();
}

/** send.exe <pid> <bits>: what Windows does with a program's window at the end of a session. Says how many ms that took. */
const SEND = `
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
static class Send
{
    delegate bool Each(IntPtr window, IntPtr context);
    [DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr context);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr w, IntPtr l, uint flags, uint ms, out IntPtr answer);
    static int Main(string[] args)
    {
        uint wanted = UInt32.Parse(args[0]);
        IntPtr bits = new IntPtr(Int64.Parse(args[1]));
        int windows = 0, refused = 0;
        Stopwatch t = new Stopwatch();
        EnumWindows(delegate(IntPtr window, IntPtr context)
        {
            uint pid;
            GetWindowThreadProcessId(window, out pid);
            if (pid != wanted) return true;
            windows++;
            if (IsWindowVisible(window)) refused++;
            IntPtr answer;
            SendMessageTimeout(window, 0x0011, IntPtr.Zero, bits, 0, 5000, out answer); // WM_QUERYENDSESSION
            if (answer == IntPtr.Zero) refused++;
            t.Start();
            SendMessageTimeout(window, 0x0016, new IntPtr(1), bits, 0, 5000, out answer); // WM_ENDSESSION
            t.Stop();
            return true;
        }, IntPtr.Zero);
        Console.WriteLine(windows == 0 || refused > 0 ? -1 : t.ElapsedMilliseconds);
        return 0;
    }
}`;

/**
 * session.exe: somebody at this PC. `move`: moves the mouse. `full`: has a window over the whole screen until it is ended, and says whether that is in front.
 * `windows <pid>`: what stands in the windows of a program that can be seen, one line each.
 */
const SESSION = `
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;
static class Session
{
    delegate bool Each(IntPtr window, IntPtr context);
    [DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr context);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, Each each, IntPtr context);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int length);
    [DllImport("user32.dll")] static extern void mouse_event(uint what, int x, int y, uint data, UIntPtr more);
    [DllImport("user32.dll")] static extern void keybd_event(byte key, byte scan, uint what, UIntPtr more);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    static void AddText(List<string> to, IntPtr window)
    {
        StringBuilder text = new StringBuilder(500);
        if (IsWindowVisible(window) && GetWindowText(window, text, text.Capacity) > 0) to.Add(text.ToString());
    }
    static void Main(string[] args)
    {
        if (args[0] == "move") mouse_event(1, 7, 7, 0, UIntPtr.Zero);
        if (args[0] == "windows") EnumWindows(delegate(IntPtr window, IntPtr context)
        {
            uint pid;
            GetWindowThreadProcessId(window, out pid);
            if (pid != UInt32.Parse(args[1]) || !IsWindowVisible(window)) return true;
            List<string> texts = new List<string>();
            AddText(texts, window);
            EnumChildWindows(window, delegate(IntPtr child, IntPtr c) { AddText(texts, child); return true; }, IntPtr.Zero);
            Console.WriteLine(String.Join(" | ", texts.ToArray()).Replace('\\u2026', '.'));
            return true;
        }, IntPtr.Zero);
        if (args[0] != "full") return;
        Form form = new Form();
        form.FormBorderStyle = FormBorderStyle.None;
        form.StartPosition = FormStartPosition.Manual;
        form.Bounds = Screen.PrimaryScreen.Bounds;
        form.Shown += delegate
        {
            // (Windows lets a program come to the front that has just had a key.)
            keybd_event(0x12, 0, 0, UIntPtr.Zero);
            SetForegroundWindow(form.Handle);
            keybd_event(0x12, 0, 2, UIntPtr.Zero);
            Timer soon = new Timer();
            soon.Interval = 500;
            soon.Tick += delegate { soon.Stop(); Console.WriteLine(GetForegroundWindow() == form.Handle ? "in front" : "behind"); };
            soon.Start();
        };
        Application.Run(form);
    }
}`;

/**
 * inside.exe: the icon's own code, asked from beside it. `values`: what it works out with a known key. `menu`: for each answer of the worker, one a line, what the menu says
 * then, and what Windows shows. `account`: 1 when it gets the address of the page without a ticket, and 2 more when it can pause.
 * `level`: when Windows tells an icon that a session ends; programs have 640, and a higher one is told earlier.
 * `idle`: for how long nobody has used a session, by its clock. `afar`: which sessions it takes for ones that are used from afar. `remote`: 1 when it takes its own session for one that is used from afar. `settings`: an icon in whose menu
 * somebody presses "Change settings…". `refused`: somebody says no to Windows' question then. `close`: somebody closes an icon whose worker converts only while nobody
 * uses this PC, and doesn't answer just then. `cards`: tries the graphics cards, for 5 s at most. `stuck`: an icon that is told to go while Windows takes 6 s to start a program, and then doesn't come back.
 */
const INSIDE = `
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
namespace Vibe.WorkerTray
{
    static class Inside
    {
        [DllImport("kernel32.dll")] static extern bool GetProcessShutdownParameters(out uint level, out uint flags);
        [STAThread]
        static int Main(string[] args)
        {
            if (args[0] == "--ticket") return Permission.Give(args[1]);
            JavaScriptSerializer json = new JavaScriptSerializer();
            TextWriter say = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
            if (args[0] == "account")
            {
                string address = WorkerPage.Address();
                return (address != null && !address.Contains("ticket") ? 1 : 0) + (WorkerPage.Pause(true) ? 2 : 0);
            }
            if (args[0] == "remote") return OwnSession.Remote() ? 1 : 0;
            if (args[0] == "cards") WorkerProgram.TryCards(5000);
            if (args[0] == "values")
            {
                byte[] key = new byte[32], two = new byte[16];
                for (int i = 0; i < 32; i++) key[i] = 1;
                for (int i = 0; i < 16; i++) two[i] = 2;
                say.WriteLine(Proof.Ticket(key, "start1", 8485, 1767081600000, Proof.Text(two)));
                say.WriteLine(Proof.OfHello(key, 8485, "abc"));
            }
            if (args[0] == "idle")
            {
                const long Day = 24 * 60 * 60 * 1000;
                IdleClock left = new IdleClock();
                say.WriteLine(left.Ms(40 * Day, (uint)(15 * Day)) / Day);
                say.WriteLine(left.Ms(75 * Day, (uint)(15 * Day)) / Day);
                say.WriteLine(left.Ms(75 * Day, unchecked((uint)(75 * Day - 3000))));
                IdleClock ahead = new IdleClock();
                say.WriteLine(ahead.Ms(40 * Day, (uint)(40 * Day + 20)));
                say.WriteLine(ahead.Ms(40 * Day + 5000, (uint)(40 * Day + 20)));
                say.WriteLine(new IdleClock().Ms((1L << 32) + 1000, UInt32.MaxValue - 3999));
            }
            if (args[0] == "level")
            {
                uint level, flags;
                new TrayIcon();
                GetProcessShutdownParameters(out level, out flags);
                say.WriteLine(level);
            }
            if (args[0] == "afar")
            {
                say.WriteLine(OwnSession.IsAfar(2, true, true, 1));
                say.WriteLine(OwnSession.IsAfar(2, true, false, 1));
                say.WriteLine(OwnSession.IsAfar(1, true, false, 1));
                say.WriteLine(OwnSession.IsAfar(1, true, false, null));
                say.WriteLine(OwnSession.IsAfar(2, false, true, 1));
                say.WriteLine(OwnSession.IsAfar(2, false, false, 1));
            }
            if (args[0] == "settings")
            {
                foreach (ToolStripItem item in new TrayIcon().Menu.Items) if (item.Text.StartsWith("Change")) item.PerformClick();
                Application.Run();
            }
            if (args[0] == "close")
            {
                TrayIcon icon = new TrayIcon();
                icon.Show(Answer.From(Json.Read("{\\"state\\":\\"ready\\",\\"onlyWhenUnused\\":true}")));
                icon.Show(null);
                icon.Menu.Items[icon.Menu.Items.Count - 1].PerformClick();
                Application.Run();
            }
            if (args[0] == "refused")
            {
                new OpenWindow(delegate(out string address) { address = null; return false; }).Disposed += delegate { Application.ExitThread(); };
                Application.Run();
            }
            if (args[0] == "stuck")
            {
                TrayIcon icon = new TrayIcon();
                Thread told = new Thread(delegate()
                {
                    icon.Quit(delegate { Thread.Sleep(6000); say.WriteLine("a script"); say.Flush(); Thread.Sleep(Timeout.Infinite); });
                });
                told.IsBackground = true;
                told.Start();
                Application.Run();
            }
            if (args[0] == "menu")
            {
                TrayIcon icon = new TrayIcon();
                TextReader read = new StreamReader(Console.OpenStandardInput(), Encoding.UTF8);
                for (string line; (line = read.ReadLine()) != null; )
                {
                    string news = icon.Show(Answer.From(Json.Read(line)));
                    List<string> items = new List<string>();
                    foreach (ToolStripItem item in icon.Menu.Items) if (!(item is ToolStripSeparator)) items.Add(item.Enabled ? item.Text : "(" + item.Text + ")");
                    say.WriteLine(json.Serialize(new object[] { items, news }));
                }
            }
            say.Flush();
            Line.End();
            return 0;
        }
    }
}`;

/**
 * vibe-worker.exe beside the icon: notes in worker.txt how it was started, and that it could say goodbye when its input ended. With a file `ends` beside it it ends at
 * once. As a test of the cards it says what is in cards.json; with a file `hangs` beside it nothing comes of that, and it has a converter, which hangs too.
 */
const WORKER = `
using System;
using System.Diagnostics;
using System.IO;
using System.Threading;
static class Worker
{
    static int Main(string[] args)
    {
        string here = AppDomain.CurrentDomain.BaseDirectory;
        Action<string> note = delegate(string what) { File.AppendAllText(Path.Combine(here, "worker.txt"), what + "\\n"); };
        if (args[0] == "converter") Thread.Sleep(Timeout.Infinite);
        if (args[0] == "--test-cards" && File.Exists(Path.Combine(here, "hangs")))
        {
            string its = Path.Combine(Path.GetDirectoryName(args[1]), "its-own");
            Directory.CreateDirectory(its);
            ProcessStartInfo converter = new ProcessStartInfo(Path.Combine(here, "vibe-worker.exe"), "converter");
            converter.UseShellExecute = false;
            using (File.Create(Path.Combine(its, "worker.db")))
            {
                note("hangs " + Process.GetCurrentProcess().Id + " " + Process.Start(converter).Id + " " + Path.GetDirectoryName(args[1]));
                Thread.Sleep(Timeout.Infinite);
            }
        }
        if (args[0] == "--test-cards")
        {
            note("cards");
            File.WriteAllText(args[1], File.ReadAllText(Path.Combine(here, "cards.json")));
            return 0;
        }
        Console.WriteLine("it runs");
        Console.Error.WriteLine("and it complains");
        note(args[0] + " " + Process.GetCurrentProcess().Id);
        if (File.Exists(Path.Combine(here, "ends"))) return 3;
        Console.OpenStandardInput().Read(new byte[1], 0, 1);
        note("goodbye");
        return 0;
    }
}`;
/** vibe-worker-setup.ps1 beside the icon: notes what it was asked for. With a file `fails` beside it it can't do that. */
const SCRIPT = `param([string]$Mode, [string]$Person)
Add-Content -LiteralPath "$PSScriptRoot\\script.txt" -Value "$Mode $Person" -Encoding ASCII
if (Test-Path -LiteralPath "$PSScriptRoot\\fails") { exit 1 }
Set-ItemProperty -LiteralPath 'HKLM:\\SOFTWARE\\Vibe Worker' -Name ServiceMode -Value ([int]($Mode -eq 'background'))
exit 0
`;

/* ------------------------------ helpers ------------------------------ */

function run(program, args, input) {
  const p = spawnSync(program, args, { encoding: 'utf8', timeout: 60_000, windowsHide: true, input });
  if (p.error) throw p.error;
  if (p.status !== 0) throw new Error(`${path.basename(program)} ended with ${p.status}: ${p.stderr}${p.stdout}`);
  return p.stdout;
}
const powershell = (code) => run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'; ${code}`]).trim();

function expect(ok, what) {
  if (!ok) throw new Error(what);
}
async function until(what, there, ms = 10_000) {
  for (const begun = performance.now(); ; await sleep(50)) {
    const is = there();
    if (is) return is;
    if (performance.now() - begun > ms) throw new Error(`${what}: not within ${ms / 1000} s`);
  }
}
function isGone(pid) {
  try {
    process.kill(pid, 0);
    return false;
  } catch (e) {
    return e.code === 'ESRCH'; // another account's program answers EPERM
  }
}

let failed = 0;
const tell = (how, name, what) => console.log(`${how} ${name}: ${what}`);
async function check(name, how) {
  try {
    tell('PASS', name, await how());
  } catch (e) {
    failed++;
    tell('FAIL', name, e.message);
  }
}

/** A part of the clean-up. When it fails that is told and counted, and the rest is still done. */
async function cleanUp(what, how) {
  try {
    await how();
  } catch (e) {
    failed++;
    tell('FAIL', `clean-up, ${what}`, e.message);
  }
}

/* ------------------------------ programs under other accounts ------------------------------ */

const [tasks, accounts] = [[], []];
/** Starts a program through a task: as LOCAL SERVICE, or as an account with its password. */
function startAs(who, program, args, task = `Vibe Worker tray check ${tasks.length + 1}`) {
  tasks.push(task);
  const as = who === LOCAL_SERVICE ? `-Principal (New-ScheduledTaskPrincipal -UserId '${who}' -LogonType ServiceAccount)` : `-User '${who.name}' -Password '${who.password}'`;
  powershell(`$do = New-ScheduledTaskAction -Execute '${program.replaceAll("'", "''")}' -Argument '${args}'
    Register-ScheduledTask -TaskName '${task}' -Action $do -Settings (New-ScheduledTaskSettingsSet -Priority 4) ${as} | Out-Null
    Start-ScheduledTask -TaskName '${task}'`);
  return task;
}
async function exitCodeOf(task) {
  // 0x41301: it runs, 0x41303: it hasn't run yet.
  for (const begun = performance.now(); performance.now() - begun < 40_000; await sleep(500)) {
    const code = Number(powershell(`(Get-ScheduledTaskInfo -TaskName '${task}').LastTaskResult`));
    if (![0x41301, 0x41303].includes(code)) return code;
  }
  throw new Error(`${task} doesn't end`);
}

/** An account with no more rights than any other, but that it may run tasks. */
function newAccount(name) {
  const password = `Vw!7${randomBytes(5).toString('hex')}`; // 14 characters: with more "net user" asks whether that is meant
  run('net.exe', ['user', name, password, '/add']);
  accounts.push(name);
  run('net.exe', ['localgroup', 'Performance Log Users', name, '/add']);
  return { name: `${process.env.COMPUTERNAME}\\${name}`, password };
}

/* ------------------------------ a worker and its copy, as seen from here ------------------------------ */

const workers = new Map();
const server = net.createServer({ allowHalfOpen: true }, (line) => {
  let worker = null;
  line.on('error', () => {}); // a worker that is ended hard
  createInterface({ input: line }).on('line', (text) => {
    const said = JSON.parse(text);
    if (worker) worker.heard.push({ ...said, at: performance.now() });
    else {
      worker = { ...said, heard: [], line };
      workers.set(said.name, worker);
    }
  }).on('error', () => {});
});

const sayTo = (worker, word) => worker.line.write(`${word}\n`);
const allOf = (worker, type, since = 0) => worker.heard.filter((h) => h.type === type && h.at >= since);
const hears = (worker, type, since = 0, ms = 10_000) => until(`"${type}" from the copy of ${worker.name}`, () => allOf(worker, type, since)[0], ms);
/** The first state that is as `like` says, of those that come from now on. */
const stateLike = (worker, what, like) => {
  const since = performance.now();
  return until(what, () => allOf(worker, 'state', since).find(like));
};

let started = 0;
/** Starts a stand-in worker from a folder, by `start(program, arguments)`, and waits until its copy says hello. */
async function newWorker(who, start, folder) {
  const name = `${who}-${++started}`;
  start(path.join(folder, 'vibe-worker.exe'), `${path.join(folder, 'check.mjs')} --worker ${server.address().port} ${name}`);
  const worker = await until(`a worker of ${who}`, () => workers.get(name), 30_000);
  await hears(worker, 'hello', 0, 30_000);
  return worker;
}
async function closeInput(worker) {
  worker.line.end();
  return hears(worker, 'ended');
}

/** Whether `powercfg /requests` names the program, and right below it the reason. */
function keepsAwake() {
  const lines = run('powercfg.exe', ['/requests']).split(/\r?\n/).map((l) => l.trim());
  const at = lines.findIndex((l) => l.endsWith('\\VibeWorkerTray.exe'));
  expect(at < 0 ? !lines.includes(REASON) : lines[at + 1] === REASON, `program and reason aren't both there:\n${lines.join('\n')}`);
  return at >= 0;
}

/* ------------------------------ the checks ------------------------------ */

/** All that the copy does for a worker, under one account. */
async function tryWatch(who, start, folder, { session, person, sleepAfterS }) {
  let w;
  await check(`${who}, hello`, async () => {
    run('powercfg.exe', ['/change', 'standby-timeout-ac', String(sleepAfterS / 60)]);
    w = await newWorker(who, start, folder);
    const { at: _, ...hello } = w.heard[0];
    const known = /\bS-1-\S+/.test(reg('query', REGISTRY, '/v', 'TrayUser').stdout ?? '');
    expect(JSON.stringify(hello) === JSON.stringify({ type: 'hello', session, sleepNotice: true, sleepAfterS, person: known }), JSON.stringify(hello));
    return JSON.stringify(hello);
  });
  if (!w) return;

  await check(`${who}, a state every 2 s`, async () => {
    const [first, , , last] = await until('four states', () => allOf(w, 'state').length >= 4 && allOf(w, 'state'), 15_000);
    const every = Math.round((last.at - first.at) / 3);
    expect(every > 1800 && every < 2600, `one every ${every} ms`);
    expect(last.battery === false && last.awake === false && last.ends === false && last.cpu.length === 0, JSON.stringify(last));
    return `one every ${every} ms, on mains power`;
  });

  await check(`${who}, the sessions in use`, async () => {
    const { sessions } = allOf(w, 'state').at(-1);
    expect(sessions.some(([id, locked]) => id === person && locked === false), `${JSON.stringify(sessions)}, without session ${person} as not locked`);
    return `${JSON.stringify(sessions)}, with that of the signed-in person`;
  });

  await check(`${who}, awake`, async () => {
    expect(!keepsAwake(), 'Windows names it before it was asked');
    sayTo(w, 'awake 1');
    await stateLike(w, 'a state that says awake', (s) => s.awake);
    expect(keepsAwake(), "Windows doesn't name it");
    sayTo(w, 'awake 0');
    await stateLike(w, 'a state that says not awake', (s) => !s.awake);
    expect(!keepsAwake(), 'Windows still names it');
    return 'powercfg names program and reason, and no longer afterwards';
  });

  await check(`${who}, processor time of films`, async () => {
    sayTo(w, `films ${w.film},${w.worker}`);
    const timesOf = (s) => [w.film, w.worker].map((pid) => s.cpu.find(([p]) => p === pid)?.[1]);
    const one = await stateLike(w, 'the times of both', (s) => s.cpu.length === 2);
    const two = await until('a state 4 s later', () => allOf(w, 'state', one.at + 3500)[0]);
    const [busy, idle] = timesOf(two).map((ms, i) => ms - timesOf(one)[i]);
    // (The idle one shows that it isn't the time that has passed.)
    expect(busy > 1000 && idle >= 0 && idle < busy / 4, `busy ${busy} ms, idle ${idle} ms`);
    sayTo(w, 'films ');
    await stateLike(w, 'a state without films', (s) => s.cpu.length === 0);
    return `in ${Math.round(two.at - one.at)} ms the busy one took ${busy} ms and the idle one ${idle} ms`;
  });

  await check(`${who}, shutdown`, async () => {
    const send = async (bits, answer) => {
      const since = performance.now();
      sayTo(w, `send ${bits}`);
      if (answer) {
        await hears(w, 'shutdown', since);
        sayTo(w, answer);
      }
      const { ms } = await hears(w, 'sent', since);
      expect(ms >= 0, 'no window, one that can be seen, or one that refuses');
      return { ms, said: allOf(w, 'shutdown', since).length };
    };
    const signOut = await send(SIGN_OUT);
    expect(signOut.said === 0, 'somebody who signs out was taken for a shutdown');
    const answered = await send(SHUTDOWN, 'done shutdown');
    expect(answered.said === 1 && answered.ms < 1500, `answered, it took ${answered.ms} ms`);
    const other = await send(SHUTDOWN, 'done sleep');
    expect(other.said === 1 && other.ms >= 1400 && other.ms < 2000, `without its answer it took ${other.ms} ms`);
    return `Windows waits ${answered.ms} ms when the worker answers and ${other.ms} ms when it doesn't`;
  });

  await check(`${who}, no error`, async () => {
    const errors = allOf(w, 'error');
    expect(errors.length === 0, JSON.stringify(errors));
    return 'none was said';
  });
  const [all, own] = JSON.parse(powershell(`$p = Get-Process -Id ${w.copy}; ConvertTo-Json @($p.WorkingSet64, $p.PrivateMemorySize64)`));
  tell('INFO', `${who}, memory`, `${(all / 1048576).toFixed(1)} MB in use, ${(own / 1048576).toFixed(1)} MB of its own`);

  await check(`${who}, the worker is ended hard`, async () => {
    sayTo(w, 'awake 1');
    await stateLike(w, 'a state that says awake', (s) => s.awake);
    expect(keepsAwake(), "Windows doesn't name it");
    run('taskkill.exe', ['/F', '/PID', String(w.worker)]);
    await until('the copy is gone', () => isGone(w.copy));
    expect(!keepsAwake(), 'Windows still names it');
    return 'the copy is gone, and nothing keeps the PC awake';
  });

  await check(`${who}, its input ends`, async () => {
    const last = await newWorker(who, start, folder);
    const since = performance.now();
    const { code, at } = await closeInput(last);
    expect(code === 0, `exit code ${code}`);
    return `gone after ${Math.round(at - since)} ms`;
  });
}

/** Who hears --quit. */
async function tryQuit(folder, elsewhere, account) {
  const quitProgram = path.join(folder, 'VibeWorkerTray.exe');
  const mine = await newWorker('person', startHere, folder);
  const service = await newWorker('service', (...a) => startAs(LOCAL_SERVICE, ...a), folder);
  const other = await newWorker('person-elsewhere', startHere, elsewhere);
  const theirs = () => newWorker('account', (...a) => startAs(account, ...a), folder);
  const nobodyHas = (since, ...them) => {
    const told = them.filter((w) => allOf(w, 'quit', since).length > 0).map((w) => w.name);
    expect(told.length === 0, `heard also by ${told.join(', ')}`);
  };

  await check('--quit by an ordinary account', async () => {
    const own = await theirs();
    const since = performance.now();
    const task = startAs(account, quitProgram, '--quit');
    await hears(own, 'quit', since, 20_000); // so it was tried
    await closeInput(own);
    const code = await exitCodeOf(task);
    nobodyHas(since, mine, service, other);
    expect(code === 1, `exit code ${code}`);
    return 'only its own copy hears it, and it says that not all are gone';
  });

  await check('--quit by an administrator', async () => {
    const own = await theirs();
    const since = performance.now();
    const quit = spawn(quitProgram, ['--quit'], { stdio: 'ignore', windowsHide: true });
    const over = once(quit, 'exit');
    await Promise.all([mine, service, own].map(async (w) => {
      await hears(w, 'quit', since);
      await closeInput(w);
    }));
    const [code] = await over;
    const took = Math.round(performance.now() - since);
    expect(code === 0, `exit code ${code} after ${took} ms`);
    expect([mine, service, own].every((w) => isGone(w.copy) && isGone(w.worker)), 'it says that they are gone, and they are not');
    nobodyHas(since, other);
    return `heard in session 0 and by the copy of another account, not in another folder; all are gone after ${took} ms`;
  });
  // (Also those of a check that has failed: the next one is only about its own.)
  await Promise.all([mine, service, other].map(closeInput));

  await check('two --quit at once', async () => {
    const own = await theirs();
    const since = performance.now();
    // One of an ordinary account doesn't hold up an administrator's either.
    const task = startAs(account, quitProgram, '--quit');
    await hears(own, 'quit', since, 20_000); // so it waits for the others
    const begun = performance.now();
    const over = [1, 2].map(() => once(spawn(quitProgram, ['--quit'], { stdio: 'ignore', windowsHide: true }), 'exit'));
    await sleep(1000); // both are at work
    await closeInput(own);
    const codes = (await Promise.all(over)).map(([code]) => code);
    const took = Math.round(performance.now() - begun);
    expect(codes.every((code) => code === 0) && took < 6000, `exit codes ${codes.join(' and ')} after ${took} ms`);
    const code = await exitCodeOf(task);
    return `both say that all are gone, after ${took} ms, beside one of an ordinary account (exit code ${code})`;
  });
}

/* ------------------------------ the icon ------------------------------ */

const PAGE = path.join(process.env.ProgramData ?? '', 'Vibe Worker Page');
const UPDATER = 'Vibe Worker updater';
/** What the worker says when there is nothing to say (SessionAnswer in server/src/worker/pageData.ts). */
const QUIET = { state: 'ready', films: 0, serverName: 'Living room', paused: false, onlyWhenUnused: false, message: null, switchTo: null, choice: null, tryCards: false };
/** What setup has stored, and what starts when this person signs in. */
const REGISTRY = 'HKLM\\SOFTWARE\\Vibe Worker';
const SIGN_IN = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
/** What the icon keeps for this person. */
const KEPT = 'HKCU\\Software\\Vibe Worker';
const reg = (...args) => spawnSync('reg.exe', args, { encoding: 'utf8', windowsHide: true });
/** An account that isn't here. */
const SOMEBODY = 'S-1-5-21-1-2-3-1001';

/** The program behind a port of this PC, for the icon and the browser. `answers(what, body)`: undefined for "no such thing". */
async function pageProgram(answers) {
  const heard = [];
  const program = http.createServer(async (req, res) => {
    let body = '';
    for await (const piece of req) body += piece;
    const what = `${req.method} ${req.url.replace(/[?].*/, '')}`;
    heard.push({ what, url: req.url, body, icon: req.headers['x-vibe-worker'] !== undefined, ticket: req.headers['x-vibe-ticket'], tab: req.headers['x-vibe-tab'], at: performance.now() });
    const answer = answers(what, req.url, body);
    if (typeof answer === 'string') res.writeHead(200, { 'content-type': 'text/html' }).end(answer);
    else res.writeHead(answer ? 200 : 404, { 'content-type': 'application/json' }).end(JSON.stringify(answer ?? {}));
  });
  program.listen(0, '127.0.0.1');
  await once(program, 'listening');
  return { heard, port: program.address().port, close: () => (program.closeAllConnections(), program.close()) };
}

/** Stands in for the worker with its page, where the icon looks for it. */
async function workerPage() {
  if (fs.existsSync(PAGE)) throw new Error(`${PAGE} is there: this isn't for a PC with Vibe Worker`);
  const key = randomBytes(32);
  const startId = randomBytes(8).toString('hex');
  const signed = (...lines) => createHmac('sha256', key).update(lines.join('\n')).digest('base64url');
  const isTicket = (ticket) => {
    const [kind, ms, nonce, its] = String(ticket).split('.');
    return kind === 't1' && Math.abs(Date.now() - ms) < 60_000 && its === signed('ticket', startId, page.port, ms, nonce);
  };
  const its = await pageProgram((what, url, body) => ({
    'GET /local/hello': () => page.proofs-- > 0 && ({ proof: signed('hello', page.port, new URL(url, 'http://x').searchParams.get('c')) }),
    'GET /local/state': () => ({ startId, ...page.state }),
    'POST /local/session': () => ({ ...QUIET, ...page.more }),
    'POST /local/pause': () => ({}),
    'POST /local/cards': () => ({}),
    'POST /local/do/mode': () => (page.refuses-- > 0 ? undefined : {}),
    'POST /local/do/forget': () => {
      page.state = page.left;
      return {};
    },
    // (As the page does it: what stands behind the "#" goes to no server by itself.)
    'GET /': () => `<title>Vibe Worker</title><script>fetch('/local/open', { method: 'POST', body: location.hash })</script>`,
    // (The icon asks as the page does.)
    'POST /local/open': () => (body.startsWith('{') ? isTicket(JSON.parse(body).ticket) && { secret: 'of a tab' } : { is: isTicket(body.replace('#ticket=', '')) }),
  })[what]?.());
  const page = {
    ...its, isTicket,
    /** How often it still shows that it has the key. */
    proofs: Infinity,
    /** How often it still refuses to have another way to run chosen. */
    refuses: 0,
    /** What it says to a report beside what is always so. */
    more: {},
    /** What its page says beside that, and what it says once somebody has let it leave its server. */
    state: {},
    left: {},
    /** Somebody chooses there how it is to run. */
    choose: (mode) => {
      page.more = { switchTo: mode, choice: randomBytes(8).toString('hex') };
    },
    says: (port = its.port) => fs.writeFileSync(path.join(PAGE, 'page.json'), JSON.stringify({ port, startId })),
    /** What the icon says of its session, the next time from now on. */
    report: async (like = () => true, since = performance.now()) => until('a report of the icon', () => {
      const one = its.heard.find((h) => h.what === 'POST /local/session' && h.at > since && like(JSON.parse(h.body)));
      return one && { ...JSON.parse(one.body), at: one.at };
    }, 15_000),
  };
  for (const dir of ['key', 'logs']) fs.mkdirSync(path.join(PAGE, dir), { recursive: true });
  run('icacls.exe', [path.join(PAGE, 'key'), '/inheritance:r', '/grant', '*S-1-5-32-544:(OI)(CI)F']);
  fs.writeFileSync(path.join(PAGE, 'key', 'page.key'), key);
  page.says();
  return page;
}

/** All icons that run. (While no worker does, whose copies have the same name.) */
const icons = () => [...run('tasklist.exe', ['/FI', 'IMAGENAME eq VibeWorkerTray.exe', '/FO', 'CSV', '/NH']).matchAll(/^"VibeWorkerTray[.]exe","(\d+)"/gm)].map(([, pid]) => Number(pid));
const inFront = (folder, pid) => run(path.join(folder, 'session.exe'), ['windows', String(pid)]).trim();

/** `folder`: with what this check starts. `own`: the icon's folder, whose name has what PowerShell reads as something else. */
async function tryIcon(folder, own, person, account) {
  const icon = path.join(own, 'VibeWorkerTray.exe');
  const inside = path.join(own, 'inside.exe');
  const start = (...args) => spawn(icon, args, { stdio: 'ignore', cwd: own });
  /** One that ends by itself: its exit code. */
  const codeOf = async (p, ms = 20_000) => (await until('it to end', () => p.exitCode !== null && [p.exitCode], ms))[0];

  await check('icon, ticket and proof', () => {
    // (The same two as in server/test/worker-page.test.ts.)
    const wanted = ['t1.1767081600000.AgICAgICAgICAgICAgICAg.uaaZnIDPmaJGRO77qfrsR8DRi7D6NwT3yU8kmTFxQvg', '09yHnSSPrWGV5ryouTqYWXwkn-C2Sr1po21oN6uH9k0'];
    const is = run(inside, ['values']).trim().split(/\r?\n/);
    expect(is.join() === wanted.join(), is.join(' and '));
    return 'are those that the worker works out';
  });

  /** What the menu says for each of these answers, and what Windows shows. */
  const menu = (answers) => run(inside, ['menu'], answers.map((answer) => `${JSON.stringify(answer)}\n`).join('')).trim().split(/\r?\n/).map((line) => JSON.parse(line));
  await check('icon, the menu', () => {
    const removed = 'An admin has removed this computer from Living room. It converts no more films.';
    const changed = 'Living room was set up again, or another computer is posing as it.';
    const cases = [
      [{}, 'Ready'], [{ state: 'setup', serverName: null }, 'Not set up yet'], [{ state: 'converting', films: 1 }, 'Converting 1 film'], [{ state: 'converting', films: 2 }, 'Converting 2 films'],
      [{ state: 'paused', paused: true }, 'Paused'], [{ state: 'battery' }, 'On battery'], [{ state: 'inUse' }, 'Waiting because somebody uses this computer'],
      [{ state: 'testing' }, 'Testing this computer'], [{ state: 'broken' }, "Can't convert on this computer yet"], [{ state: 'update' }, 'Update ready'],
      [{ state: 'twice' }, 'Another computer uses the same pairing'], [{ state: 'versions', serverName: 'A & B' }, "Vibe Worker and A && B have versions that don't fit"],
      [{ state: 'removed', message: 'removed' }, 'Removed by an admin', removed],
      // (Each once, and a line that is gone meanwhile makes no new one of it.)
      [{ state: 'removed', message: 'removed' }, 'Removed by an admin'], [{ state: 'away' }, "Can't reach the server"], [{ state: 'removed', message: 'removed' }, 'Removed by an admin'],
      [{ state: 'unknown', message: 'unknown' }, "Living room doesn't recognise this computer any more", "Living room doesn't recognise this computer any more. Open Vibe Worker."],
      [{ state: 'changed', message: 'changed' }, changed.slice(0, -1), `${changed} Open Vibe Worker.`],
      [{ message: 'update' }, 'Ready', "The update of Vibe Worker didn't work. It is tried again tomorrow."], [{}, 'Ready'],
      [{ state: 'removed', message: 'removed' }, 'Removed by an admin', removed],
      [{ state: 'of a later version' }, 'Running'],
    ].map(([more, state, news = null]) => [{ ...QUIET, ...more }, [[`(${state})`, 'Open', 'Change settings…', more.paused ? 'Go on' : 'Pause', 'Run as a tray app…', 'Open logs', 'Close this icon'], news]]);
    cases.push([null, [['(Starting…)', 'Open', 'Change settings…', '(Pause)', 'Run as a tray app…', 'Open logs', 'Close this icon'], null]]);
    const is = menu(cases.map(([answer]) => answer));
    const wrong = cases.flatMap(([, wanted], i) => (JSON.stringify(is[i]) === JSON.stringify(wanted) ? [] : [`${JSON.stringify(is[i])} instead of ${JSON.stringify(wanted)}`]));
    expect(wrong.length === 0, wrong.join('; '));
    return `right for ${cases.length} answers, and Windows shows each message once`;
  });

  await check('icon, a message after the next sign-in', () => {
    const shown = (...answers) => menu(answers.map((more) => ({ ...QUIET, ...more }))).map(([, news]) => (news ? 1 : 0)).join('');
    const removed = { state: 'removed', message: 'removed' };
    // Each is an icon of its own. (One that nothing converts on says so before it says that its server is away.)
    const is = [shown(removed), shown({ state: 'away' }, removed), shown({ state: 'broken' }, removed), shown({ state: 'changed', message: 'changed' }), shown({}, removed), shown({})];
    expect(is.join(' ') === '1 00 00 1 01 0', is.join(' '));
    expect(reg('query', KEPT).status !== 0, 'something is left for this person when there is nothing to tell');
    return 'is not shown again before what it is about has ended';
  });

  await check('icon, for how long nobody has used it', () => {
    // Days, twice from the same moment (Windows begins again at 0 after 49.7), then milliseconds: 3 s ago; 20 ms ahead, and 5 s later; and 5 s ago, before that new beginning.
    const is = run(inside, ['idle']).trim().split(/\r?\n/);
    expect(is.join() === '25,60,3000,0,5000,5000', is.join());
    return 'is right after 25 and after 60 days, and for a key a little in the future';
  });

  const page = await workerPage();
  await check('icon, an ordinary account', async () => {
    const task = startAs(account, inside, 'account');
    // (Asking Windows for the exit code holds this program up, and with it the page.)
    const pressed = await until('it to press "Pause"', () => page.heard.find((h) => h.what === 'POST /local/pause'), 30_000);
    await sleep(500);
    const code = await exitCodeOf(task);
    expect(code === 3 && pressed.body === '{"on":true}' && pressed.icon, `exit code ${code}, pause ${JSON.stringify(pressed)}`);
    // (That there is one for whoever may read the key: "icon, opening the page".)
    return 'can pause, and gets the page without a ticket';
  });

  await check('icon, a session that nobody looks at', async () => {
    const atScreen = /0x([\da-f]+)/i.exec(reg('query', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Terminal Server', '/v', 'GlassSessionId').stdout)?.[1];
    // By Remote Desktop, also one of which Windows doesn't say so; at the screen, twice; then the first two again, once nobody is connected any more.
    const is = run(inside, ['afar']).trim().split(/\r?\n/);
    expect(is.join() === 'True,True,False,False,False,False', is.join());
    // (Session 0 has no screen: it is never the one there, and nobody uses it.)
    const code = await exitCodeOf(startAs(LOCAL_SERVICE, inside, 'remote'));
    expect(code === 0, `exit code ${code}`);
    return `isn't taken for one that is used from afar (at the screen is session ${parseInt(atScreen, 16)})`;
  });

  await check('icon, leaving for good', async () => {
    const [paired, none] = [{ status: {}, full: {} }, { status: null, full: {} }];
    const heard = (is) => ({ status: null, full: { leaveHeard: is } });
    const codes = [];
    for (const [state, left] of [[none], [heard(true)], [heard(false)], [paired, heard(true)], [paired, heard(false)]]) {
      Object.assign(page, { state, left });
      codes.push(await codeOf(start('--leave')));
    }
    Object.assign(page, { state: {}, left: {} });
    expect(codes.join() === '0,0,1,0,1', `exit codes ${codes}`);
    return 'says so when a server has not heard it, also when that was before';
  });

  await check('icon, closed while its worker does not answer', async () => {
    const began = performance.now();
    const its = spawn(inside, ['close'], { stdio: 'ignore', cwd: own });
    try {
      const seen = await until('its question', () => /^Vibe Worker [|] [^]*Close the icon all the same/m.exec(inFront(folder, its.pid))?.[0], 20_000);
      expect(its.exitCode === null, 'it is gone');
      // (It reports, too, as soon as it is there. The next check is not to take that for one of its own icon.)
      await page.report(undefined, began);
      return `asks all the same: ${seen.slice(0, 80)}`;
    } finally {
      its.kill();
    }
  });

  let first;
  await check('icon, what it says of its session', async () => {
    first = start();
    const one = await page.report();
    const two = await page.report(undefined, one.at);
    const { at, idleMs, ...rest } = one;
    // (Whether it is seen from afar depends on the machine that this runs on.)
    expect(Number.isInteger(idleMs) && JSON.stringify(rest) === JSON.stringify({ session: person, fullScreen: false, locked: false, remote: rest.remote }) && typeof rest.remote === 'boolean', JSON.stringify(one));
    const every = Math.round(two.at - at);
    expect(every > 4500 && every < 8000, `one every ${every} ms`);
    return `${JSON.stringify({ idleMs, ...rest })}, every ${every} ms`;
  });

  await check('icon, somebody moves the mouse', async () => {
    run(path.join(folder, 'session.exe'), ['move']);
    const moved = await page.report();
    const later = await page.report(undefined, moved.at);
    const latest = await page.report(undefined, later.at);
    expect(moved.idleMs < 8000 && later.idleMs - moved.idleMs > 4000 && latest.idleMs - later.idleMs > 4000, `${moved.idleMs}, ${later.idleMs}, ${latest.idleMs} ms`);
    return `nobody has used it for ${moved.idleMs}, then ${later.idleMs}, then ${latest.idleMs} ms`;
  });

  await check('icon, a window over the whole screen', async () => {
    const full = spawn(path.join(folder, 'session.exe'), ['full'], { stdio: ['ignore', 'pipe', 'inherit'] });
    try {
      const [where] = await once(createInterface({ input: full.stdout }), 'line');
      expect(where === 'in front', `the window is ${where}`);
      await page.report((r) => r.fullScreen);
    } finally {
      full.kill();
    }
    await page.report((r) => !r.fullScreen);
    return 'counts as full screen, and no longer once it is closed';
  });

  await check('icon, a second one', async () => {
    const code = await codeOf(start());
    expect(code === 0 && icons().join() === String(first.pid), `exit code ${code}, icons ${icons().join(', ')} instead of ${first.pid}`);
    return 'ends at once, and the first one stays';
  });

  await check('icon, opening the page', async () => {
    const since = performance.now();
    const second = start('--open');
    const opened = await until('the browser to open the page', () => page.heard.find((h) => h.what === 'POST /local/open' && h.at > since), 60_000);
    expect(!opened.icon && page.isTicket(opened.body.replace('#ticket=', '')), `the page was opened with "${opened.body}"`);
    const code = await codeOf(second);
    expect(code === 0 && icons().join() === String(first.pid), `exit code ${code}, icons ${icons().join(', ')} instead of ${first.pid}`);
    return `with a ticket, after ${Math.round(opened.at - since)} ms, and no second icon stays`;
  });

  await check('icon, a ticket for the one without the rights', async () => {
    const name = `VibeWorkerTray.Ticket.${randomBytes(16).toString('hex')}`;
    let said = '';
    const pipe = net.createServer((line) => line.on('data', (d) => (said += d)).on('error', () => {}));
    pipe.listen(`\\\\.\\pipe\\${name}`);
    await once(pipe, 'listening');
    try {
      const code = await codeOf(start('--ticket', name));
      await until('the address', () => said.endsWith('\n'));
      const [, port, ticket] = /^http:[/][/]127[.]0[.]0[.]1:(\d+)[/]#ticket=(\S+)\r?\n$/.exec(said) ?? [];
      expect(code === 0 && Number(port) === page.port && page.isTicket(ticket), `exit code ${code}, "${said}"`);
    } finally {
      pipe.close();
    }
    const other = await codeOf(start('--ticket', 'another'));
    expect(other === 2, `for another name: exit code ${other}`);
    return 'is given over the line that it was started for';
  });

  /** Somebody presses "Change settings…". (On GitHub's machine Windows permits it without a question.) */
  const settings = async (how) => {
    const its = spawn(inside, ['settings'], { stdio: 'ignore', cwd: own });
    try {
      return await how(its, performance.now());
    } finally {
      its.kill();
      page.proofs = Infinity;
      page.says();
    }
  };
  await check('icon, "Change settings…" while the worker is just starting', () => (fs.rmSync(path.join(PAGE, 'page.json')), settings(async (its, since) => {
    await until('"Starting"', () => /^Vibe Worker [|] Starting[.]$/m.test(inFront(folder, its.pid)));
    await sleep(2000);
    page.says();
    const opened = await until('the browser to open the page', () => page.heard.find((h) => h.what === 'POST /local/open' && h.at > since), 60_000);
    expect(page.isTicket(opened.body.replace('#ticket=', '')), `the page was opened with "${opened.body}"`);
    return 'waits for it, and opens the page with a ticket';
  })));
  await check('icon, "Change settings…" when the worker goes meanwhile', () => settings(async (its, since) => {
    page.proofs = 1; // it is there before Windows asks, and no longer afterwards
    const seen = await until('that nobody answers', () => /^Vibe Worker [|] .*Vibe Worker didn't answer.*/m.exec(inFront(folder, its.pid))?.[0], 20_000);
    expect(seen.includes('Open logs') && !page.heard.some((h) => h.what === 'POST /local/open' && h.at > since), seen);
    return `says so: ${seen}`;
  }));
  await check('icon, "Change settings…" and somebody says no to Windows', async () => {
    const its = spawn(inside, ['refused'], { stdio: 'ignore', cwd: own });
    try {
      const code = await codeOf(its);
      expect(code === 0, `exit code ${code}`);
    } finally {
      its.kill();
    }
    return 'nothing more comes';
  });

  await check('icon, before a shutdown', async () => {
    const level = Number(run(path.join(own, 'inside.exe'), ['level']));
    expect(level > 0 && level < 0x280, `it is told at ${level}, before other programs`);
    const since = performance.now();
    // (Not with "run", which holds up the page as well.)
    const send = async (bits) => {
      const p = spawn(path.join(folder, 'send.exe'), [String(first.pid), String(bits)], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
      return Number((await once(createInterface({ input: p.stdout }), 'line'))[0]);
    };
    const ms = await send(SIGN_OUT);
    expect(ms >= 0 && !page.heard.some((h) => h.at > since && h.body.includes('going')), 'somebody who signs out was taken for a shutdown');
    const took = await send(SHUTDOWN);
    const { going } = await page.report((r) => r.going, since);
    expect(going === 'shutdown' && took >= 0 && took < 1500, `it says "${going}" after ${took} ms`);
    return `it says so, and Windows waits ${took} ms`;
  });

  const quit = async () => {
    const before = icons();
    const code = await codeOf(start('--quit'));
    expect(code === 0 && before.length === 1 && icons().length === 0, `exit code ${code}, icons ${before.join(', ')} before and ${icons().join(', ')} after`);
  };
  await check('icon, told to quit while Windows answers nothing', async () => {
    const its = spawn(inside, ['stuck'], { stdio: ['ignore', 'pipe', 'inherit'], cwd: own });
    let said = '';
    its.stdout.on('data', (d) => (said += d));
    const since = performance.now();
    try {
      await codeOf(its, 15_000);
    } finally {
      its.kill();
    }
    const took = Math.round(performance.now() - since);
    // (With the start of this program. After 10 s --quit gives up.)
    expect(took < 9800 && said.trim() === 'a script', `gone after ${took} ms, and left "${said.trim()}"`);
    return `it is gone after ${took} ms, and has left its script`;
  });
  await check('icon, told to quit for an update', async () => {
    startAs(LOCAL_SERVICE, 'powershell.exe', '-NoProfile -Command Start-Sleep 120', UPDATER);
    await until('the task to run', () => powershell(`(Get-ScheduledTask -TaskName '${UPDATER}').State`) === 'Running', 20_000);
    // Several times: each leaves something behind that waits for the task, and only one icon is to come of it.
    const took = [];
    while (took.length < 4) {
      if (took.length) {
        start();
        await page.report();
      }
      const told = performance.now();
      const over = once(start('--quit'), 'exit');
      let gone = false;
      const waits = sleep(3000, null, { ref: false }).then(() => gone || tell('INFO', 'icon, still there after 3 s, and what it leaves behind',
        powershell("(Get-CimInstance Win32_Process -Filter \"Name='powershell.exe'\").CommandLine -match 'EncodedCommand' | ForEach-Object { $_.Length }")));
      await until('the icon to go', () => icons().length === 0, 40_000);
      gone = true;
      took.push(Math.round(performance.now() - told));
      expect((await over)[0] === 0, `gone after ${took.at(-1)} ms, exit code ${(await over)[0]}`);
      if (took.at(-1) > 3000) await waits;
    }
    tell('INFO', 'icon, gone for an update', `after ${took.join(', ')} ms`);
    await sleep(8000);
    expect(icons().length === 0, 'an icon is there while the task still runs');
    powershell(`Stop-ScheduledTask -TaskName '${UPDATER}'`);
    const begun = performance.now();
    await until('the icon to come back', () => icons().length > 0, 20_000);
    const back = Math.round(performance.now() - begun);
    const { session } = await page.report();
    // (What was left looks once a second and then starts an icon each, within about a second. All but the first end at once.)
    await sleep(5000);
    const stay = icons();
    expect(session === person && stay.length === 1, `session ${session} instead of ${person}, icons ${stay.join(', ')}`);
    return `it is back ${back} ms after the task has ended, not before, and is the only one`;
  });
  await check('icon, told to quit', async () => {
    await quit();
    await sleep(8000);
    expect(icons().length === 0, 'it is there again');
    return 'it goes, and stays away';
  });

  await tryTrayApp({ folder, own, page, start, quit });

  const another = await pageProgram((what) => (what === 'GET /' ? 'Hello' : { ...QUIET, proof: 'none' }));
  await check('icon, another program at the port of the page', async () => {
    page.says(another.port);
    const since = performance.now();
    const its = start('--open');
    await until('"Starting"', () => /^Vibe Worker [|] Starting[.]$/m.test(inFront(folder, its.pid)));
    const asked = () => another.heard.filter((h) => h.what === 'GET /local/hello');
    if (SHORT) await until('it to be asked who it is, again and again', () => asked().length >= 3, 30_000);
    else await until("that nobody answers", () => /^Vibe Worker [|] .*Vibe Worker didn't answer/m.test(inFront(folder, its.pid)), 80_000);
    const took = performance.now() - since;
    const seen = inFront(folder, its.pid);
    expect(SHORT || (took > 58_000 && took < 70_000 && seen.includes('Open logs')), `"${seen}" after ${Math.round(took)} ms`);
    expect(asked().length > 0, 'it was never asked who it is');
    const told = another.heard.filter((h) => `${h.url}${h.body}`.includes('t1.') || ['GET /', 'POST /local/open'].includes(h.what));
    expect(told.length === 0, `it got ${told.map((h) => h.what).join(', ')}`);
    return `gets no ticket and no browser, and after ${Math.round(took / 1000)} s it says: ${seen}`;
  });
  await check('icon, told to quit with a window open', async () => (await quit(), 'it goes'));
  another.close();
  page.close();
}

/** As a tray app the icon has the worker. No icon runs before this, and none after it. */
async function tryTrayApp({ folder, own, page, start, quit }) {
  const me = /S-1-5-21-[\d-]+/.exec(run('whoami.exe', ['/user', '/fo', 'csv', '/nh']))[0];
  const chosen = (tray, person = me) => {
    reg('add', REGISTRY, '/v', 'ServiceMode', '/t', 'REG_DWORD', '/d', tray ? '0' : '1', '/f');
    reg('add', REGISTRY, '/v', 'TrayUser', '/t', 'REG_SZ', '/d', person, '/f');
  };
  const startsAtSignIn = () => reg('query', SIGN_IN, '/v', 'Vibe Worker').status === 0;
  const linesOf = (name) => (fs.existsSync(path.join(own, name)) ? fs.readFileSync(path.join(own, name), 'utf8').split(/\r?\n/).filter(Boolean) : []);
  const put = (name, there) => (there ? fs.writeFileSync(path.join(own, name), '') : fs.rmSync(path.join(own, name), { force: true }));
  /** What the stand-ins have noted since then. */
  const from = () => {
    const [worker, script] = [linesOf('worker.txt').length, linesOf('script.txt').length];
    return {
      worker: () => linesOf('worker.txt').slice(worker),
      starts: () => linesOf('worker.txt').slice(worker).flatMap((line) => (line.startsWith('--tray ') ? [Number(line.slice(7))] : [])),
      script: () => linesOf('script.txt').slice(script),
    };
  };
  /** An icon, and the worker that it has started. */
  const both = async () => {
    const noted = from();
    const icon = start();
    const pid = await until('the worker', () => noted.starts()[0], 20_000);
    return { ...noted, icon, pid };
  };
  const goesWell = async ({ worker, pid }, ms = 10_000) => {
    await until('its goodbye', () => worker().at(-1) === 'goodbye', ms);
    await until('its end', () => isGone(pid));
  };
  const setAside = async () => {
    page.more = {};
    page.says();
    put('ends', false);
    put('fails', false);
    for (const pid of icons()) spawnSync('taskkill.exe', ['/F', '/PID', String(pid)]);
    await until('the icons to go', () => icons().length === 0);
  };
  const checkTray = (name, how) => check(`tray app, ${name}`, async () => {
    try {
      return await how();
    } finally {
      await setAside();
    }
  });

  try {
    await checkTray('the menu', () => {
      const items = (tray, person) => {
        chosen(tray, person);
        const [is] = JSON.parse(run(path.join(own, 'inside.exe'), ['menu'], 'null\n').trim());
        return [is[0], is[4], is.at(-1)].join(' ');
      };
      const is = [items(true), items(false), items(true, SOMEBODY)];
      const wanted = ['(Starting…) Run in the background… Exit', '(Starting…) Run as a tray app… Close this icon', '(Not running) Run in the background… Close this icon'];
      expect(is.join('; ') === wanted.join('; '), is.join('; '));
      return 'says Exit only where the worker goes with it';
    });
    await checkTray('the icon has the worker', async () => {
      chosen(true);
      const its = await both();
      process.kill(its.pid);
      const again = await until('the worker again', () => its.starts()[1], 20_000);
      const log = path.join(PAGE, 'logs', 'worker-console.log');
      await until('what it says', () => fs.existsSync(log) && ['it runs', 'and it complains'].every((said) => fs.readFileSync(log, 'utf8').split(said).length > 2));
      await quit();
      await until('its end', () => isGone(again));
      expect(its.worker().at(-1) === 'goodbye', `it noted ${its.worker()}`);
      await sleep(3000);
      expect(its.starts().length === 2, 'it was started after the icon was told to quit');
      return 'it starts it, again when it ends, keeps what it says, and takes it along when it quits';
    });
    await checkTray('the icon is ended hard', async () => {
      const its = await both();
      spawnSync('taskkill.exe', ['/F', '/PID', String(its.icon.pid)]);
      await goesWell(its);
      return 'the worker can say goodbye all the same, and ends';
    });
    await checkTray('somebody signs out', async () => {
      const its = await both();
      run(path.join(folder, 'send.exe'), [String(its.icon.pid), String(SIGN_OUT)]);
      expect(its.worker().at(-1) === 'goodbye', `Windows went on while the worker had noted ${its.worker()}`);
      return 'Windows waits until the worker has said goodbye';
    });
    if (!SHORT) await checkTray('a shutdown that is cancelled', async () => {
      const its = await both();
      const end = () => run(path.join(folder, 'send.exe'), [String(its.icon.pid), String(SHUTDOWN)]);
      end();
      const since = performance.now();
      expect(its.worker().at(-1) === 'goodbye', `Windows went on while the worker had noted ${its.worker()}`);
      await sleep(15_000);
      expect(its.starts().length === 1, 'the worker was started while Windows could still be shutting down');
      const again = await until('the worker again', () => its.starts()[1], 40_000);
      const took = Math.round((performance.now() - since) / 1000);
      end();
      await goesWell({ ...its, pid: again });
      // (No page is there then, so no browser is opened.)
      fs.rmSync(path.join(PAGE, 'page.json'));
      start('--open');
      await until('the worker, once somebody opens it', () => its.starts()[2], 5000);
      expect(its.icon.exitCode === null && icons().length > 0, 'the icon has ended');
      return `the worker is there again after ${took} s, and at once when somebody opens it`;
    });
    if (!SHORT) await checkTray('a worker that ends again and again', async () => {
      put('ends', true);
      const its = await both();
      await until('five ends', () => its.starts().length === 5, 25_000);
      await sleep(8000);
      expect(its.starts().length === 5, `it was started ${its.starts().length} times`);
      put('ends', false);
      // (From the Start menu. No page is there yet, so no browser is opened.)
      fs.rmSync(path.join(PAGE, 'page.json'));
      start('--open');
      const pid = await until('the worker, once somebody opens it', () => its.starts()[5], 20_000);
      await sleep(3000);
      expect(its.starts().length === 6 && !isGone(pid) && its.icon.exitCode === null, `it was started ${its.starts().length} times`);
      return 'is given up after the fifth time, until somebody opens it from the Start menu';
    });

    await checkTray('for somebody else', async () => {
      chosen(true, SOMEBODY);
      const its = from();
      const since = performance.now();
      const icon = start();
      page.choose('background');
      page.more.tryCards = true;
      await page.report(undefined, (await page.report(undefined, since)).at);
      await sleep(2000);
      expect(!its.worker().length && !its.script().length && !page.heard.some((h) => h.at > since && h.what === 'POST /local/cards'), `it did ${[...its.worker(), ...its.script()]}`);
      fs.rmSync(path.join(PAGE, 'page.json'));
      const second = start('--open');
      const seen = await until('that nobody answers', () => /^Vibe Worker [|] .*signed in[.].*/m.exec(inFront(folder, second.pid))?.[0], 30_000);
      page.says();
      expect(seen.startsWith('Vibe Worker | Vibe Worker runs here only while the person who set it up is signed in.') && !seen.includes('Open logs'), seen);
      second.kill();
      expect(icon.exitCode === null, 'the icon has ended');
      return 'the icon starts nothing and switches nothing, and says why nobody answers';
    });

    await checkTray('somebody switches on the page', async () => {
      chosen(false);
      const its = from();
      start();
      await page.report();
      expect(!its.worker().length && !startsAtSignIn(), 'in the background the icon has started something');
      page.choose('tray');
      await until('the worker', () => its.starts()[0], 40_000);
      expect(its.script().join() === `tray ${me}` && startsAtSignIn(), `the script was asked for "${its.script()}", at sign-in: ${startsAtSignIn()}`);
      page.more = {};
      await page.report();
      page.choose('background');
      await until('the script', () => its.script().length === 2, 40_000);
      await goesWell({ ...its, pid: its.starts()[0] });
      await sleep(3000);
      expect(its.script()[1] === `background ${me}` && !startsAtSignIn() && its.starts().length === 1, `the script was asked for "${its.script()}", at sign-in: ${startsAtSignIn()}, starts: ${its.starts().length}`);
      return 'Windows is asked once each time, and only as a tray app is there an entry of this person, and a worker of the icon';
    });
    await checkTray('a switch that comes to nothing', async () => {
      chosen(false);
      put('fails', true);
      const its = from();
      const since = performance.now();
      start();
      page.choose('tray');
      const toldBack = () => page.heard.filter((h) => h.what === 'POST /local/do/mode' && h.at > since);
      const back = await until('the page to hear it', () => toldBack()[0], 40_000);
      expect(back.body === '{"mode":"background"}' && back.tab === 'of a tab' && back.icon, JSON.stringify(back));
      if (SHORT) return 'the page has its mode from before';
      // The same once more, before the icon has heard that nothing is chosen any more.
      page.choose('tray');
      await until('the page to hear it once more', () => toldBack().length === 2, 40_000);
      await page.report(undefined, (await page.report()).at);
      expect(its.script().length === 2 && !startsAtSignIn() && !its.worker().length, `script: ${its.script()}, worker: ${its.worker()}, at sign-in: ${startsAtSignIn()}`);
      // And when the page refuses that at first.
      page.refuses = 2;
      page.choose('tray');
      await until('the page to be told until it takes it', () => toldBack().length === 5, 60_000);
      await page.report(undefined, (await page.report()).at);
      expect(toldBack().length === 5 && toldBack().every((h) => h.body === back.body) && its.script().length === 3, `${toldBack().map((h) => h.body)}; script: ${its.script()}`);
      // Somebody who chooses anew meanwhile counts, and not what came to nothing before.
      page.refuses = Infinity;
      page.choose('tray');
      await until('the page to be told', () => toldBack().length === 6, 40_000);
      page.refuses = 0;
      page.more = {};
      await page.report(undefined, (await page.report()).at);
      expect(toldBack().length <= 7, `the page was told ${toldBack().length} times`);
      chosen(true);
      const tray = await both();
      page.choose('background');
      await until('the worker again', () => tray.starts()[1], 40_000);
      expect(tray.worker().includes('goodbye') && tray.script().join() === `background ${me}`, `${tray.worker()}; ${tray.script()}`);
      return 'the page has its mode from before, also when it takes it only later, Windows asks again only when somebody chooses anew, and the worker of a tray app is started again';
    });

    await checkTray('a card that fails in the background', async () => {
      chosen(false);
      const cards = JSON.stringify({ cards: [{ key: 'pnp:x', name: 'A card', works: true, error: null }] });
      fs.writeFileSync(path.join(own, 'cards.json'), cards);
      const its = from();
      const since = performance.now();
      start();
      page.more = { tryCards: true };
      const told = await until('what the cards do here', () => page.heard.find((h) => h.what === 'POST /local/cards' && h.at > since), 30_000);
      expect(told.body === cards && page.isTicket(told.ticket) && told.icon, JSON.stringify(told));
      await page.report(undefined, (await page.report()).at);
      expect(its.worker().join() === 'cards', `it noted ${its.worker()}`);
      return 'is tried in this session, once, and the page hears of it';
    });
    await checkTray('a test of the cards that hangs', async () => {
      chosen(false);
      put('hangs', true);
      // One that was broken off long ago, one that can still be at work, and what isn't of such a test.
      const temp = os.tmpdir();
      const [old, young, another] = ['vibe-worker-cards-old', 'vibe-worker-cards-young', 'vibe-worker-check-old'].map((name) => path.join(temp, name));
      const its = from();
      const since = performance.now();
      try {
        for (const dir of [old, young, another]) fs.mkdirSync(path.join(dir, 'its-own'), { recursive: true });
        for (const dir of [old, another]) fs.utimesSync(dir, new Date(Date.now() - 3_600_000), new Date(Date.now() - 3_600_000));
        const tries = spawn(path.join(own, 'inside.exe'), ['cards'], { stdio: 'ignore', windowsHide: true });
        await until('it to give up', () => tries.exitCode !== null, 40_000);
        const [, worker, converter, dir] = /^hangs (\d+) (\d+) (.+)$/.exec(its.worker()[0]) ?? [];
        expect(dir, `it noted ${its.worker()}`);
        const left = [isGone(Number(worker)), isGone(Number(converter)), fs.existsSync(dir), ...[old, young, another].map((one) => fs.existsSync(one))];
        if (!left[1]) process.kill(Number(converter));
        expect(left.join() === 'true,true,false,false,true,true', `worker and converter gone, its folder, an old one, a young one and another there: ${left}`);
        const told = page.heard.find((h) => h.what === 'POST /local/cards' && h.at > since);
        expect(told?.body === '{"cards":[]}', JSON.stringify(told));
      } finally {
        put('hangs', false);
        for (const dir of [old, young, another]) fs.rmSync(dir, { recursive: true, force: true });
      }
      return 'is ended with its converter, its folder goes, and so do old ones of others that were broken off';
    });
  } finally {
    await setAside();
    reg('delete', REGISTRY, '/f');
    reg('delete', SIGN_IN, '/v', 'Vibe Worker', '/f');
  }
}

async function tryLocked(folder, person) {
  const both = [await newWorker('person', startHere, folder), await newWorker('service', (...a) => startAs(LOCAL_SERVICE, ...a), folder)];
  await check('a locked session', async () => {
    run('rundll32.exe', ['user32.dll,LockWorkStation']);
    for (const w of both) await stateLike(w, `locked, for ${w.name}`, (s) => s.sessions.some(([id, locked]) => id === person && locked === true));
    return 'both say that it is locked';
  });
  await Promise.all(both.map(closeInput));
}

const startHere = (program, args) => spawn(program, args.split(' '), { stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true });

async function main() {
  const program = process.argv[process.argv.indexOf('--program') + 1];
  if (process.platform !== 'win32' || !process.argv.includes('--program')) throw new Error('usage, on Windows: worker-tray-check.mjs --program <VibeWorkerTray.exe>');
  const folder = path.join(process.env.PUBLIC, 'vibe-worker-tray-check');
  const elsewhere = path.join(folder, 'elsewhere');
  const own = path.join(folder, "it's $its own");
  const hadPage = fs.existsSync(PAGE);
  try {
    fs.mkdirSync(folder, { recursive: true });
    run('icacls.exe', [folder, '/grant', '*S-1-1-0:(OI)(CI)RX']);
    fs.mkdirSync(elsewhere, { recursive: true });
    const compile = (name, code, ...more) => {
      fs.writeFileSync(path.join(folder, `${name}.cs`), code);
      run(path.join(process.env.WINDIR, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', `/out:${path.join(folder, `${name}.exe`)}`, path.join(folder, `${name}.cs`), ...more]);
    };
    compile('send', SEND);
    compile('session', SESSION);
    compile('inside', INSIDE, '/main:Vibe.WorkerTray.Inside', path.join(import.meta.dirname, '..', 'packaging', 'windows-worker', 'VibeWorkerTray.cs'));
    fs.mkdirSync(own, { recursive: true });
    fs.copyFileSync(program, path.join(own, 'VibeWorkerTray.exe'));
    fs.copyFileSync(path.join(folder, 'inside.exe'), path.join(own, 'inside.exe'));
    compile('worker', WORKER);
    fs.copyFileSync(path.join(folder, 'worker.exe'), path.join(own, 'vibe-worker.exe'));
    fs.writeFileSync(path.join(own, 'vibe-worker-setup.ps1'), SCRIPT);
    for (const to of [folder, elsewhere]) {
      fs.copyFileSync(program, path.join(to, 'VibeWorkerTray.exe'));
      fs.copyFileSync(process.execPath, path.join(to, 'vibe-worker.exe'));
      fs.copyFileSync(import.meta.filename, path.join(to, 'check.mjs'));
    }
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const person = Number(powershell('[Diagnostics.Process]::GetCurrentProcess().SessionId'));
    tell('INFO', 'signed in', `session ${person}`);

    // (Its first sign-in takes Windows many seconds. Now they pass beside what doesn't need it yet.)
    const account = newAccount('vibetray');
    startAs(account, 'cmd.exe', '/c exit');
    await tryWatch('person', startHere, folder, { session: person, person, sleepAfterS: 1800 });
    await tryWatch('service', (...a) => startAs(LOCAL_SERVICE, ...a), folder, { session: 0, person, sleepAfterS: 0 });
    await tryQuit(folder, elsewhere, account);
    await tryIcon(folder, own, person, account);
    await tryLocked(folder, person);
  } catch (e) {
    failed++;
    tell('FAIL', 'the check itself', e.stack);
  } finally {
    await cleanUp('its programs', () => {
      for (const w of workers.values()) if (!isGone(w.worker)) spawnSync('taskkill.exe', ['/F', '/T', '/PID', String(w.worker)]);
      for (const pid of icons()) spawnSync('taskkill.exe', ['/F', '/PID', String(pid)]);
    });
    await cleanUp('its page', () => hadPage || fs.rmSync(PAGE, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 }));
    await cleanUp('what it has kept', () => reg('delete', KEPT, '/f'));
    await cleanUp('its account', () => accounts.forEach((name) => run('net.exe', ['user', name, '/delete'])));
    // (Each on its own as well, but all in one PowerShell, which takes a second to start.)
    await cleanUp('its tasks', () => tasks.length && powershell(`$its = Get-ScheduledTask | Where-Object TaskName -in ${tasks.map((t) => `'${t}'`).join(', ')}
      $left = foreach ($task in $its) { try { $task | Unregister-ScheduledTask -Confirm:$false } catch { $task.TaskName + ': ' + $_.Exception.Message } }
      if ($left) { throw ($left -join '; ') }`));
    await cleanUp('its folder', () => fs.rmSync(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 }));
    server.close();
  }
  console.log(failed ? `${failed} failed` : 'All as it should be');
  process.exitCode = failed ? 1 : 0;
}

if (process.argv[2] === '--worker') await standIn(process.argv[3], process.argv[4]);
else await main();
