/**
 * Why a library radio or random play could not start (useMusic().startRadio / playRandom), for the caller to show.
 * Null when the server found no music for the choices (POST /dj/mix, 400 "No music matches those filters"): that is
 * not a failure, and the caller says "not enough music" in the viewer's language (the server's text is English).
 * Anything else (network, server) is a real failure and keeps its own message.
 */
import { ApiError } from '@/api/client';
import { t as tx } from '@/i18n';
import { isNothingMatched } from './djPresets';

export function radioFailure(e: unknown): string | null {
  if (e instanceof ApiError && e.status === 400 && isNothingMatched(e)) return null;
  return e instanceof Error && e.message ? e.message : tx('app.music.couldNotStartThe');
}
