/**
 * Session secret resolution.
 *
 * iron-session signs every admin and field cookie with this secret. A missing
 * or short secret used to fail late, inside a request, with an opaque iron-session
 * error, which made a broken deployment look like a random login bug.
 *
 * Rules:
 *  - Production must provide SESSION_SECRET of at least 32 characters.
 *  - A short secret is always rejected: iron-session requires 32+ characters and
 *    a truncated secret produces cookies that cannot be read back.
 *  - Development keeps a documented local fallback so `npm run dev` works without
 *    a local .env file. The fallback is never used when NODE_ENV is production.
 *
 * The check runs when a session is first read, not at module load, so `next build`
 * does not require the runtime secret.
 */

export const MIN_SESSION_SECRET_LENGTH = 32;

const DEV_SESSION_SECRET = 'dev-only-session-secret-not-for-production-32ch';

let cachedSecret: string | null = null;

/**
 * Resolve the session secret from an environment-like object.
 *
 * `env` is injectable so tests never need to mutate the real process environment.
 */
export function resolveSessionSecret(env: NodeJS.ProcessEnv = process.env): string {
  const secret = (env.SESSION_SECRET ?? '').trim();
  const isProduction = env.NODE_ENV === 'production';

  if (!secret) {
    if (isProduction) {
      throw new Error(
        'SESSION_SECRET is missing or empty. Refusing to serve sessions in production. ' +
          `Set a random SESSION_SECRET of at least ${MIN_SESSION_SECRET_LENGTH} characters and restart the server.`,
      );
    }
    return DEV_SESSION_SECRET;
  }

  if (secret.length < MIN_SESSION_SECRET_LENGTH) {
    throw new Error(
      `SESSION_SECRET is too short (${secret.length} characters). ` +
        `iron-session requires at least ${MIN_SESSION_SECRET_LENGTH} characters; ` +
        'generate a new random secret and restart the server.',
    );
  }

  return secret;
}

/**
 * Return the resolved secret, cached after the first successful read.
 *
 * Throws a descriptive error instead of letting iron-session fail with a generic
 * message during cookie handling.
 */
export function getSessionSecret(): string {
  if (cachedSecret) return cachedSecret;
  cachedSecret = resolveSessionSecret();
  return cachedSecret;
}

/** Test-only helper: clear the cached secret after environment changes. */
export function resetSessionSecretCache(): void {
  cachedSecret = null;
}
