export class HttpError extends Error {
  /** Seconds until the client may retry (sent as the Retry-After header and `retryAfter` in the body). */
  retryAfter?: number;
  constructor(public statusCode: number, message: string, public code = 'error') {
    super(message);
  }
}
/** An HttpError that says when to retry (lockouts, rate limits): clients show the wait in their own language. */
export function retryLater(statusCode: number, message: string, code: string, retryAfterSeconds: number): HttpError {
  const e = new HttpError(statusCode, message, code);
  e.retryAfter = Math.max(1, Math.ceil(retryAfterSeconds));
  return e;
}
export const badRequest = (m: string) => new HttpError(400, m, 'bad_request');
export const unauthorized = (m = 'Authentication required') => new HttpError(401, m, 'unauthorized');
export const forbidden = (m = 'Not allowed') => new HttpError(403, m, 'forbidden');
export const notFound = (m = 'Not found') => new HttpError(404, m, 'not_found');
export const conflict = (m: string) => new HttpError(409, m, 'conflict');
