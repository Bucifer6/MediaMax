/** Level of a server log line, as server/src/util/log.ts writes it: `<ISO time> [LEVEL] scope: message`. */
export type LogLineLevel = 'debug' | 'info' | 'warn' | 'error';

const TAG = /^\S+ \[(DEBUG|INFO|WARN|ERROR|FATAL)\] /;

/**
 * The level from the line's tag only, never from words in the message: an INFO line that mentions an error ("364
 * error(s)", "Error opening input") is not an error. Null for a line without a tag. (Same helper in the phone app:
 * apps/mobile/src/utils/logLevel.ts.)
 */
export function logLineLevel(line: string): LogLineLevel | null {
  const m = TAG.exec(line);
  if (!m) return null;
  return m[1] === 'FATAL' ? 'error' : (m[1].toLowerCase() as LogLineLevel);
}
