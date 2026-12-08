/**
 * Single sign-on from the app (OpenID Connect through the server). Any app on the phone can register the app's URL
 * scheme, so the server never puts a session token in that redirect: the app sends a PKCE challenge to
 * /auth/oidc/start, the browser comes back to `kinora://oidc#code=…`, and the app redeems that one-time code with
 * the verifier behind the challenge (POST /auth/oidc/exchange). Pure helpers; login.tsx supplies the randomness
 * and SHA-256 (expo-crypto).
 */

/** What the server accepts as an app challenge: SHA-256 in base64url, 43 characters. */
export const PKCE_CHALLENGE_PATTERN = /^[\w-]{43}$/;

const VERIFIER_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** A verifier of [A-Za-z0-9_-], one character per random byte (64 symbols, so every one is equally likely). */
export function pkceVerifier(random: Uint8Array): string {
  if (random.length < 43) throw new Error('A PKCE verifier needs at least 43 random bytes');
  return Array.from(random, (b) => VERIFIER_ALPHABET[b & 63]).join('');
}

/** Standard base64 (what expo-crypto's digest returns) to unpadded base64url. */
export function base64Url(base64: string): string {
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Read `code` / `error` from the redirect's `#fragment` (no URLSearchParams: RN's is incomplete). */
export function parseRedirectFragment(url: string): Record<string, string> {
  const out: Record<string, string> = {};
  const frag = url.split('#')[1] ?? '';
  for (const part of frag.split('&')) {
    if (!part) continue;
    const [k, ...v] = part.split('=');
    try {
      out[decodeURIComponent(k)] = decodeURIComponent(v.join('=').replace(/\+/g, ' '));
    } catch {
      out[k] = v.join('=');
    }
  }
  return out;
}
