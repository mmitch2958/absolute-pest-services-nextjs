import { getIronSession } from 'iron-session';
import { cookies } from 'next/headers';

/**
 * Customer portal session.
 *
 * Deliberately separate from the admin (`aps_admin_session`) and field
 * (`aps_field_session`) cookies so that signing into one portal never grants
 * access to another. Only the user id is stored; the linked client record is
 * resolved from the database on every request so that unlinking an account
 * takes effect immediately instead of living until the cookie expires.
 */
export interface PortalSessionData {
  userId?: number;
  email?: string;
}

export const PORTAL_SESSION_COOKIE = 'aps_portal_session';

export async function getPortalSession() {
  return getIronSession<PortalSessionData>(await cookies(), {
    password: process.env.SESSION_SECRET!,
    cookieName: PORTAL_SESSION_COOKIE,
    cookieOptions: {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
    },
  });
}
