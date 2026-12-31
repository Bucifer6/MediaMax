/**
 * Packs a part of server/src as a program of its own: one file with every module (esbuild), put into a copy of Node (a
 * Node single executable application, "SEA"). For the server (scripts/package.mjs) and for Vibe Worker
 * (scripts/package-worker.mjs).
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SEA_FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';

export function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) throw new Error(`Unexpected argument ${a}`);
    const [k, v] = a.includes('=') ? a.slice(2).split(/=(.*)/s) : [a.slice(2), argv[++i]];
    if (v === undefined) throw new Error(`Missing value for --${k}`);
    out[k] = v;
  }
  return out;
}

export function hostTarget() {
  const os = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : process.platform;
  return `${os}-${process.arch}`;
}

export function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: 'inherit', ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed (${r.error?.message ?? `exit ${r.status}`})`);
}

/**
 * Removes the Authenticode signature from a PE file (what `signtool remove /s` does). node.exe is signed by
 * the Node.js project; injecting the app would leave a broken signature, which Windows treats worse than
 * none. The certificate table is always the last thing in the file, so drop it and clear its directory entry.
 */
export function stripAuthenticode(file) {
  const buf = fs.readFileSync(file);
  const pe = buf.readUInt32LE(0x3c);
  if (buf.toString('latin1', pe, pe + 4) !== 'PE\0\0') throw new Error(`${file} is not a PE file`);
  const opt = pe + 24;
  const magic = buf.readUInt16LE(opt);
  const dirs = opt + (magic === 0x20b ? 112 : 96); // PE32+ : PE32
  const entry = dirs + 4 * 8; // IMAGE_DIRECTORY_ENTRY_SECURITY
  const offset = buf.readUInt32LE(entry);
  const size = buf.readUInt32LE(entry + 4);
  if (!offset || !size) return false;
  if (offset + size !== buf.length) throw new Error('Unexpected PE layout: the signature is not at the end of the file');
  buf.writeUInt32LE(0, entry);
  buf.writeUInt32LE(0, entry + 4);
  buf.writeUInt32LE(0, opt + 64); // header checksum: optional for user-mode programs
  fs.writeFileSync(file, buf.subarray(0, offset));
  return true;
}

/** config.ts with this version in place of its own: a trial version says what it is, though the files still have the last release's. */
export function withVersion(config, version) {
  const line = /^( +version: )'[^']*'(?=,\r?$)/gm;
  if (config.match(line)?.length !== 1) throw new Error('server/src/config.ts has no line with its version any more');
  return config.replace(line, (_, name) => `${name}'${version}'`);
}

/**
 * One CommonJS file of a program, with every module it needs. `entry`: the file it begins with; `version`: what it says of itself. Returns its modules, by
 * their place in the repository.
 */
export async function bundle(outFile, { entry, version }) {
  const esbuild = await import('esbuild');
  const shared = path.join(root, 'shared', 'dist', 'types.js');
  if (!fs.existsSync(shared)) throw new Error('shared/dist is missing: run `npm run build` first');
  let named = false;
  const result = await esbuild.build({
    absWorkingDir: root,
    entryPoints: [entry],
    outfile: outFile,
    bundle: true,
    platform: 'node',
    target: 'node22',
    // Node 22 single executables run a CommonJS main script.
    format: 'cjs',
    // import.meta.url has no CJS equivalent; config.ts only uses it outside the executable, but it must resolve.
    define: { 'import.meta.url': '__mediamax_import_meta_url' },
    banner: {
      js: [
        "var __mediamax_import_meta_url = require('node:url').pathToFileURL(typeof __filename === 'string' ? __filename : process.execPath).href;",
        // Same effect as `--disable-warning=ExperimentalWarning` in `npm start` (node:sqlite is still flagged experimental).
        "{ const emit = process.emitWarning; process.emitWarning = function (w, o, ...rest) { const type = typeof o === 'string' ? o : o && o.type; if (type === 'ExperimentalWarning' || (w && w.name === 'ExperimentalWarning')) return; return emit.call(this, w, o, ...rest); }; }",
      ].join('\n'),
    },
    // ws' optional native speed-ups: loaded in try/catch, absent at runtime.
    external: ['bufferutil', 'utf-8-validate'],
    legalComments: 'eof',
    logLevel: 'warning',
    metafile: true,
    plugins: [{
      name: 'version',
      setup: (build) => build.onLoad({ filter: /[\\/]server[\\/]src[\\/]config\.ts$/ }, ({ path: file }) => {
        const contents = withVersion(fs.readFileSync(file, 'utf8'), version);
        named = true;
        return { contents, loader: 'ts' };
      }),
    }],
  });
  if (!named) throw new Error(`${entry} brings no server/src/config.ts along, so the program would not know its version`);
  return Object.keys(result.metafile.inputs);
}

/** The folder of a page that the web build has made, for the program that shows it. Without the page nothing is packed. */
export function builtPage(folder) {
  if (!fs.existsSync(path.join(folder, 'index.html'))) throw new Error(`${path.relative(root, folder)} has no index.html: run \`npm run build\` first`);
  return folder;
}

/**
 * Makes the program `exePath`: a copy of `nodeBin`, made for the system `platform`, with the bundle `main` in it. `work`: a folder for what is only needed on the way.
 * `options`: laid over Node's settings for such a program. The blob must be generated by the same Node version as the binary it goes into.
 */
export async function makeProgram(exePath, { main, nodeBin, platform, work, options = {}, log }) {
  const blob = path.join(work, 'sea-prep.blob');
  const seaConfig = path.join(work, 'sea-config.json');
  fs.writeFileSync(seaConfig, JSON.stringify({ main, output: blob, disableExperimentalSEAWarning: true, useSnapshot: false, useCodeCache: false, ...options }, null, 2));
  run(process.execPath, ['--experimental-sea-config', seaConfig], { cwd: work });

  const isMac = platform === 'darwin';
  fs.copyFileSync(nodeBin, exePath);
  fs.chmodSync(exePath, 0o755);
  if (platform === 'win32' && stripAuthenticode(exePath)) log('removed the Node.js signature from the copy (the result is unsigned)');
  // macOS: Node's own signature must go before the blob is injected, and the result needs a signature again (an
  // ad-hoc one here) or Apple Silicon refuses to run it. Notarised Developer ID signing can replace this later.
  if (isMac) run('codesign', ['--remove-signature', exePath]);
  const { inject } = require('postject');
  await inject(exePath, 'NODE_SEA_BLOB', fs.readFileSync(blob), { sentinelFuse: SEA_FUSE, ...(isMac ? { machoSegmentName: 'NODE_SEA' } : {}) });
  if (isMac) run('codesign', ['--sign', '-', '--force', exePath]);
  log(`built ${path.basename(exePath)} (${Math.round(fs.statSync(exePath).size / 1048576)} MB, from Node ${process.version})`);
}
