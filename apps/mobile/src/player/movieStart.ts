// A growing EVENT may open at the live edge even after sourceLoad reported zero.
// For a remux, the server has already applied the resume offset to the stream.
export function movieStartGuard(isVodHls: boolean, startMs: number | null, streamStartMs = 0) {
  if (!isVodHls || (startMs ?? 0) !== streamStartMs) return null;
  let retried = false;
  return (ready: boolean, seconds: number): 'wait' | 'rewind' | 'done' => {
    // A placeholder zero isn't evidence of playback. Allow one retry on a
    // real time update, then release the guard even if a player refuses it.
    if (!ready || !Number.isFinite(seconds) || seconds <= 0) return 'wait';
    if (seconds <= 2.5 || retried) return 'done';
    retried = true;
    return 'rewind';
  };
}
