/**
 * Hiding secrets in text that reaches logs, the dashboard or players: URLs are cut down to scheme + host (+ port).
 * Their user:password, path and query go, because IPTV and tuner URLs carry credentials there (TVHeadend and Enigma2
 * as user:pass@host, Xtream in the path, tokens in the query). The diagnostics ZIP (services/diagnostics.ts), live
 * TV's ffmpeg error lines (services/transcoder.ts) and recordings' error text (services/dvr.ts) use it; it lives here so
 * the transcoder needn't import diagnostics (which imports the transcoder through hwdetect and playback).
 */

export const REDACTED = '[redacted]';

/** Scheme + host (+ port) of every URL in `value`; path and query are hidden (they often carry tokens or IPTV credentials). */
export function redactUrl(value: string): string {
  return value.replace(/\b([a-z][a-z0-9+.-]{1,15}):\/\/([^\s"'<>]+)/gi, (_whole, scheme: string, rest: string) => {
    const end = rest.search(/[/?#]/);
    let authority = end < 0 ? rest : rest.slice(0, end);
    const tailPart = end < 0 ? '' : rest.slice(end);
    let user = '';
    const at = authority.lastIndexOf('@');
    if (at >= 0) {
      user = `${REDACTED}@`;
      authority = authority.slice(at + 1);
    }
    return `${scheme}://${user}${authority}${tailPart && tailPart !== '/' ? '/…' : tailPart}`;
  });
}
