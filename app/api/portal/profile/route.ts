import { NextRequest, NextResponse } from 'next/server';
import { requirePortalAccount } from '@/lib/portal-auth';
import { loadProfile, updateProfile } from '@/lib/portal-data';
import { validateProfileInput } from '@/lib/portal-requests';

export async function GET() {
  const account = await requirePortalAccount();
  if (account instanceof NextResponse) return account;

  try {
    const profile = await loadProfile(account);
    if (!profile) {
      return NextResponse.json({ error: 'Profile not found.' }, { status: 404 });
    }
    return NextResponse.json(
      { profile },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    console.error('[portal/profile] GET error:', err);
    return NextResponse.json({ error: 'Could not load your profile.' }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  const account = await requirePortalAccount();
  if (account instanceof NextResponse) return account;

  try {
    const parsed = validateProfileInput(await request.json().catch(() => null));
    if (!parsed.ok) {
      return NextResponse.json(
        { error: parsed.error, ...(parsed.field ? { field: parsed.field } : {}) },
        { status: 400 },
      );
    }

    const profile = await updateProfile(account, parsed.value);
    if (!profile) {
      return NextResponse.json({ error: 'Profile not found.' }, { status: 404 });
    }

    return NextResponse.json(
      { success: true, profile },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    console.error('[portal/profile] PUT error:', err);
    return NextResponse.json({ error: 'Could not save your profile.' }, { status: 500 });
  }
}
