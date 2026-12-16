/** iOS may move Documents when the app is upgraded. Only rebase a download
 * owned by this record. Older, claimed records used the server folder. */
const segment = (id: string) => id.replace(/[^A-Za-z0-9_-]/g, '_') || '_';

type LocalRecord = { id: string; serverId: string; userId?: string | null; legacy?: boolean; fileUri: string | null };

export function currentDownloadUri(
  record: LocalRecord,
  documents: string,
): string | null {
  const uri = record.fileUri;
  if (!uri?.startsWith('file://')) return null;
  const name = uri.slice(uri.lastIndexOf('/') + 1);
  if (!/^[a-z0-9_-]+\.[a-z0-9]{2,5}$/i.test(name) || name.split('.')[0] !== segment(record.id)) return null;
  return ownedUri(record, documents, uri, name);
}

function ownedUri(record: LocalRecord, documents: string, uri: string, name: string) {
  const base = '/downloads/' + segment(record.serverId) + '/';
  const suffix = base + (record.userId ? segment(record.userId) + '/' : '') + name;
  const root = documents.replace(/\/+$/, '');
  if (uri.endsWith(suffix)) return root + suffix;
  if (record.legacy && uri.endsWith(base + name)) return root + base + name;
  return null;
}

export function currentArtworkUri(record: LocalRecord, documents: string, kind: 'poster' | 'backdrop', uri: string | null) {
  if (!uri?.startsWith('file://')) return null;
  return ownedUri(record, documents, uri, `${segment(record.id)}.${kind}.jpg`);
}

export function localArtwork(record?: { posterUri: string | null; backdropUri: string | null }) {
  return record?.posterUri || record?.backdropUri || null;
}

export async function saveCover(item: { posterUrl: string | null; thumbUrl: string | null; backdropUrl: string | null }, save: (path: string) => Promise<string | null>) {
  for (const path of new Set([item.posterUrl, item.thumbUrl, item.backdropUrl])) {
    if (!path) continue;
    const uri = await save(path).catch(() => null);
    if (uri) return uri;
  }
  return null;
}

export function validAudioFile(file: { exists: boolean; size: number }, bytes: number) {
  return file.exists && file.size > 0 && (!bytes || file.size === bytes);
}

/** A failed item can stay unloaded forever without throwing from replace().
 * Stop watching once the item loads or is superseded. */
export const LOCAL_LOAD_TIMEOUT_MS = 8000;
export function localLoadState(loaded: boolean, elapsed: number, failed = false) {
  if (failed) return 'failed';
  if (loaded) return 'ready';
  return elapsed >= LOCAL_LOAD_TIMEOUT_MS ? 'failed' : 'waiting';
}
