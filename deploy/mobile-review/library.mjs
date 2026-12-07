// Run inside the isolated review container, before scanning its libraries.
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { randomUUID } from 'node:crypto';

const films = 'https://storage.googleapis.com/gtv-videos-bucket/sample/';
const music = 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/';
const catalogue = [
  ['Big Buck Bunny', films + 'BigBuckBunny.mp4', 'video', 500],
  ['Sintel', films + 'Sintel.mp4', 'video', 800],
  ['Carefree', music + 'Carefree.mp3', 'audio', 100],
  ['Monkeys Spinning Monkeys', music + 'Monkeys%20Spinning%20Monkeys.mp3', 'audio', 100],
];

function validate(file, type, minimumSeconds) {
  const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries',
    'stream=codec_type:format=duration', '-of', 'json', file], { encoding: 'utf8' }));
  if (!(Number(info.format.duration) >= minimumSeconds) ||
      !info.streams.some(stream => stream.codec_type === type)) {
    throw new Error('Unexpected media format or duration: ' + file);
  }
}

for (const [title, url, type, minimum] of catalogue) {
  const folder = type === 'video' ? '/review-media' : '/review-music/Kevin MacLeod';
  const file = folder + '/' + title + (type === 'video' ? '.mp4' : '.mp3');
  await mkdir(folder, { recursive: true });
  if (await stat(file).catch(error => { if (error.code !== 'ENOENT') throw error; })) {
    validate(file, type, minimum);
    continue;
  }
  const partial = file + '.' + randomUUID() + '.partial';
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(600000), headers: { 'accept-encoding': 'identity' } });
    if (!response.ok) throw new Error(title + ': HTTP ' + response.status);
    await pipeline(response.body, createWriteStream(partial, { flags: 'wx' }));
    const length = response.headers.get('content-length');
    if (length && (await stat(partial)).size !== Number(length)) throw new Error('Incomplete ' + title);
    validate(partial, type, minimum);
    await rename(partial, file);
    console.log('Installed ' + title);
  } finally {
    await rm(partial, { force: true });
  }
}
