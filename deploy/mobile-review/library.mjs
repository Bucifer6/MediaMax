// Run inside the isolated review container, before scanning its libraries.
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { randomUUID } from 'node:crypto';

// Several official mirrors per work, tried in order: the first that downloads and checks out is kept. If they all fail,
// put the file at the path in the error yourself (any H.264/AAC copy of the same work) and run start.sh again.
const blender = 'https://download.blender.org/';
const archive = 'https://archive.org/download/';
const music = 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/';
const catalogue = [
  ['Big Buck Bunny', [blender + 'peach/bigbuckbunny_movies/BigBuckBunny_640x360.m4v',
    archive + 'BigBuckBunny_124/Content/big_buck_bunny_720p_surround.mp4'], 'video', 500],
  ['Sintel', [blender + 'durian/movies/sintel-1024-surround.mp4',
    archive + 'Sintel/sintel-2048-surround.mp4'], 'video', 800],
  ['Carefree', [music + 'Carefree.mp3'], 'audio', 100],
  ['Monkeys Spinning Monkeys', [music + 'Monkeys%20Spinning%20Monkeys.mp3'], 'audio', 100],
];

function validate(file, type, minimumSeconds) {
  const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries',
    'stream=codec_type:format=duration', '-of', 'json', file], { encoding: 'utf8' }));
  if (!(Number(info.format.duration) >= minimumSeconds) ||
      !info.streams.some(stream => stream.codec_type === type)) {
    throw new Error('Unexpected media format or duration: ' + file);
  }
}

async function download(title, url, file, type, minimum) {
  const partial = file + '.' + randomUUID() + '.partial';
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(900000), headers: { 'accept-encoding': 'identity' } });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    await pipeline(response.body, createWriteStream(partial, { flags: 'wx' }));
    const length = response.headers.get('content-length');
    if (length && (await stat(partial)).size !== Number(length)) throw new Error('incomplete download');
    validate(partial, type, minimum);
    await rename(partial, file);
  } finally {
    await rm(partial, { force: true });
  }
}

for (const [title, urls, type, minimum] of catalogue) {
  const folder = type === 'video' ? '/review-media' : '/review-music/Kevin MacLeod/Royalty Free Music';
  const file = folder + '/' + title + (type === 'video' ? '.mp4' : '.mp3');
  await mkdir(folder, { recursive: true });
  if (await stat(file).catch(error => { if (error.code !== 'ENOENT') throw error; })) {
    validate(file, type, minimum);
    continue;
  }
  const failures = [];
  for (const url of urls) {
    try {
      await download(title, url, file, type, minimum);
      console.log('Installed ' + title + ' from ' + url);
      break;
    } catch (error) {
      failures.push(url + ': ' + error.message);
    }
  }
  if (failures.length === urls.length) {
    throw new Error('Could not download ' + title + '.\n  ' + failures.join('\n  ') +
      '\nCopy it into the container yourself (docker compose cp <file> "review:' + file + '") and run start.sh again.');
  }
}

// Each film's poster, backdrop and NFO (title, year, plot with its licence), so the library shows artwork and credits
// without fetching anything from metadata services. Re-run safely: existing files are kept.
const about = {
  'Big Buck Bunny': [2008, 'A giant rabbit takes on three bullying rodents. An open movie by the Blender Institute. © 2008 Blender Foundation, peach.blender.org. Licensed under Creative Commons Attribution 3.0.'],
  'Sintel': [2010, 'A young woman searches the world for the baby dragon she once rescued. An open movie by the Blender Institute. © 2010 Blender Foundation, durian.blender.org. Licensed under Creative Commons Attribution 3.0.'],
  'Vibe Playback': [2026, 'A 20-second test pattern and tone for checking that video and sound play.'],
};
const xml = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const exists = (file) => stat(file).then(() => true, () => false);
for (const [title, [year, plot]] of Object.entries(about)) {
  const film = '/review-media/' + title + '.mp4';
  if (!(await exists(film))) continue;
  const frame = (out, filter) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-ss', title === 'Vibe Playback' ? '5' : '120',
    '-i', film, '-frames:v', '1', ...filter, '-q:v', '3', out]);
  if (!(await exists('/review-media/' + title + '-fanart.jpg'))) frame('/review-media/' + title + '-fanart.jpg', ['-vf', 'scale=1280:-2']);
  if (!(await exists('/review-media/' + title + '-poster.jpg'))) frame('/review-media/' + title + '-poster.jpg', ['-vf', 'crop=ih*2/3:ih,scale=600:-2']);
  await writeFile('/review-media/' + title + '.nfo', '<?xml version="1.0" encoding="UTF-8"?>\n<movie>\n  <title>' + xml(title) +
    '</title>\n  <year>' + year + '</year>\n  <plot>' + xml(plot) + '</plot>\n' +
    (title === 'Vibe Playback' ? '' : '  <studio>Blender Foundation</studio>\n  <genre>Animation</genre>\n') + '</movie>\n');
}
console.log('Artwork and NFO files ready');
