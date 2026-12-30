/**
 * A line that a script holds in its hands: it passes on what a worker and its server say to each other, as fast as it is told to, and can be broken. For
 * worker-drops.mjs and sharing-evening.mjs.
 */
import { once } from 'node:events';
import net from 'node:net';
import { sleep } from '../screenshots/lib/server.mjs';

/** Never comes. */
const NEVER = new Promise(() => {});

/** Stands between a worker and its server. All of their connections go through here, and can be broken here. */
export class GoBetween {
  lines = new Set();
  /** While the line is silent: a promise that comes when it is mended. */
  silence = null;
  /** The line is broken, in whatever way. */
  broken = false;
  /** Of the break: how many lines were open then, and how many bytes got through all the same. */
  drop = { open: 0, passed: 0 };

  /**
   * `bytesPerSecond`: what passes from the server in each connection; nothing holds up what the worker sends. `together`: what passes each way in all of them
   * together, as on a real line. It can be changed at any time.
   */
  constructor(serverPort, bytesPerSecond, { together = false } = {}) {
    Object.assign(this, { serverPort, bytesPerSecond });
    if (together) this.whole = { there: this.pace(), back: this.pace() };
  }

  /** `free`: when the next bytes may pass that go by it. */
  pace(rate = () => this.bytesPerSecond) {
    return { free: performance.now(), rate };
  }

  async listen(port = 0) {
    this.listener = net.createServer({ allowHalfOpen: true }, (worker) => void this.connect(worker));
    this.listener.listen(port, '127.0.0.1');
    await once(this.listener, 'listening');
    this.port = this.listener.address().port;
  }

  async connect(worker) {
    const line = { worker, server: null, cut: false };
    this.lines.add(line);
    worker.setNoDelay(true).on('error', () => {});
    await this.open(line);
    line.server = net.connect({ port: this.serverPort, host: '127.0.0.1', allowHalfOpen: true });
    line.server.setNoDelay(true).on('error', () => {});
    // A side that is gone in the middle of something takes the other one along: what is on its way to it would wait for ever, and the other side with it.
    const takesAlong = (one, other) => one.once('close', (inTheMiddle) => inTheMiddle && void this.open(line).then(() => other.resetAndDestroy()));
    takesAlong(worker, line.server);
    takesAlong(line.server, worker);
    const { there, back } = this.whole ?? { there: this.pace(), back: this.pace(() => Infinity) };
    await Promise.all([this.pass(line, worker, line.server, back), this.pass(line, line.server, worker, there)]);
    this.lines.delete(line);
  }

  /** Comes when something can pass: at once, when the line is mended, or never. */
  async open(line) {
    while (this.silence) await this.silence;
    if (line.cut) await NEVER;
  }

  /** Whatever one side does, also closing its end, reaches the other only while the line is open. */
  async pass(line, from, to, pace) {
    try {
      for await (const data of from) {
        await this.open(line);
        if (this.broken && !to.destroyed) this.drop.passed += data.length;
        if (!to.write(data)) await once(to, 'drain');
        pace.free = Math.max(pace.free, performance.now() - 100) + (data.length / pace.rate()) * 1000;
        const early = pace.free - performance.now();
        if (early > 0) await sleep(early);
      }
      await this.open(line);
      to.end();
    } catch {
      await this.open(line);
      from.destroy();
      to.destroy();
    }
  }

  /** `how`: closed, silent or closed-worker (worker-drops.mjs says what that is). `bytesPerSecond`: from now on. */
  break(how, bytesPerSecond) {
    this.broken = true;
    this.drop.open = [...this.lines].filter(({ worker, server }) => server && !worker.destroyed && !server.destroyed).length;
    this.bytesPerSecond = bytesPerSecond;
    if (how === 'silent') {
      this.silence = new Promise((mended) => (this.mended = mended));
      return;
    }
    this.listener.close();
    for (const line of this.lines) {
      if (how === 'closed-worker') line.cut = true;
      else line.server?.resetAndDestroy();
      line.worker.resetAndDestroy();
    }
  }

  async mend() {
    this.broken = false;
    if (!this.silence) return this.listen(this.port);
    this.silence = null;
    this.mended();
  }

  close() {
    this.listener.close();
    for (const { worker, server } of this.lines) {
      worker.destroy();
      server?.destroy();
    }
  }
}

