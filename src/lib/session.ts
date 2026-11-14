import { getIronSession, type IronSession } from 'iron-session';
import { cookies } from 'next/headers';
import { getSessionSecret } from '@/lib/session-secret';

export interface SessionData {
  adminToken?: string;
}

/**
 * Build the iron-session options for the legacy admin-token session.
 *
 * The password is resolved here rather than at module load so a missing or short
 * SESSION_SECRET fails with a clear message on first use instead of surfacing as a
 * generic cookie error.
 */
export function getSessionOptions() {
  return {
    password: getSessionSecret(),
    cookieName: 'admin-session',
    cookieOptions: {
      secure: process.env.NODE_ENV === 'production',
    },
  };
}

export async function getSession(): Promise<IronSession<SessionData>> {
  const session = await getIronSession<SessionData>(await cookies(), getSessionOptions());
  return session;
}
