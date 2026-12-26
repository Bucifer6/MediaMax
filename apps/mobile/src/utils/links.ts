/**
 * Account links opened in the app (`kinora://invite/<code>?s=<server>`, `kinora://set-password/<token>?s=<server>`):
 * which server a link is for, and the password rules of the web Invite / SetPassword pages.
 */

/** The `s` (server address) parameter of a link: the first value, trimmed; '' when there is none. */
export function linkServer(param: string | string[] | undefined): string {
  const v = Array.isArray(param) ? param[0] : param;
  return typeof v === 'string' ? v.trim() : '';
}

const bare = (url: string) =>
  url
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, '')
    .replace(/\/+$/, '');

/** Whether two server addresses name the same server (scheme, case and trailing slashes ignored). */
export const sameServer = (a: string, b: string) => !!a && !!b && bare(a) === bare(b);

/** The new-password checks of the web pages: at least 8 characters, typed the same twice. */
export function passwordCheck(password: string, confirm: string) {
  const tooShort = password.length > 0 && password.length < 8;
  const mismatch = confirm.length > 0 && confirm !== password;
  return { tooShort, mismatch, ok: password.length >= 8 && password === confirm };
}

/** Whether an address from outside (a plugin catalogue, a download manager) is a web page: nothing else is opened. */
export const isWebLink = (url: unknown): url is string => typeof url === 'string' && /^https?:\/\//i.test(url);
