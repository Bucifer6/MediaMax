// Loaded before every test file (each runs in its own process): give each process a fresh private data dir,
// so parallel test files never open the same SQLite database at once, and a reused PID never inherits the
// database of an earlier run (fixed-id inserts would then fail with UNIQUE constraint errors).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// Deezer is a keyless provider that is on by default: never reach the real service from tests (connection refused).
process.env.MEDIAMAX_DEEZER_API_BASE ??= 'http://127.0.0.1:9';
// Nor Apple's chart feeds (weekly charts).
process.env.MEDIAMAX_APPLECHARTS_API_BASE ??= 'http://127.0.0.1:9';
// Nor Jellyfin's website archive (downloaded when an admin turns Jellyfin apps on).
process.env.MEDIAMAX_JELLYFIN_WEB_URL ??= 'http://127.0.0.1:9/jellyfin_12.4.tar.gz';
// Nor GitHub, where the server looks for the download of Vibe Worker as soon as an admin sees who asks to join.
process.env.MEDIAMAX_UPDATE_API ??= 'http://127.0.0.1:9';
if (!process.env.KINORA_DATA && !process.env.MEDIAMAX_DATA) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `kinora-test-${process.pid}-`));
  process.env.MEDIAMAX_DATA = dir;
  process.on('exit', () => {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* best effort */
    }
  });
}
