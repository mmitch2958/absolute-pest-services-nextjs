import { NextRequest, NextResponse } from 'next/server';
import { getFieldSession } from '@/lib/field-session';
import { getAdminSession } from '@/lib/admin-session';
import { PHOTO_URL_PREFIX, parsePhotoUrl, photoContentType } from '@/lib/photo-rules';
import { isPhotoStorageConfigured, readPhotoBytes } from '@/lib/job-photo-storage';
import { findJobLogOwner } from '@/lib/job-photo-queries';

/**
 * Serve a stored job-log photo.
 *
 * Photos show a customer's property, so they are not public: a technician or
 * an office user must be signed in. The browser sends the session cookie with
 * the image request because the route is on the same origin.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const fieldSession = await getFieldSession();
  const fieldEmployeeId = fieldSession.employeeId ?? null;
  let adminSignedIn = false;
  if (!fieldEmployeeId) {
    const adminSession = await getAdminSession();
    adminSignedIn = Boolean(adminSession.userId);
  }
  if (!fieldEmployeeId && !adminSignedIn) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const segments = (await params).path;
  if (!Array.isArray(segments) || segments.length !== 2) {
    return NextResponse.json({ error: 'Image not found' }, { status: 404 });
  }

  const parsed = parsePhotoUrl(`${PHOTO_URL_PREFIX}${segments[0]}/${segments[1]}`);
  if (!parsed) {
    return NextResponse.json({ error: 'Image not found' }, { status: 404 });
  }

  // A technician sees only photos on their own job logs. Office users see all.
  if (!adminSignedIn && fieldEmployeeId) {
    try {
      const log = await findJobLogOwner(parsed.jobLogId);
      if (!log || log.employee_id !== fieldEmployeeId) {
        return NextResponse.json({ error: 'Image not found' }, { status: 404 });
      }
    } catch (error) {
      console.error('[job-photos] ownership check failed:', error);
      return NextResponse.json({ error: 'Unable to load image' }, { status: 500 });
    }
  }

  if (!isPhotoStorageConfigured()) {
    return NextResponse.json(
      { error: 'Photo storage is not configured.' },
      { status: 503 },
    );
  }

  try {
    const bytes = await readPhotoBytes(parsed.objectName);
    if (!bytes) {
      return NextResponse.json({ error: 'Image not found' }, { status: 404 });
    }

    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        'Content-Type': photoContentType(parsed.extension) ?? 'application/octet-stream',
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': 'inline',
      },
    });
  } catch (error) {
    console.error('[job-photos] download failed:', error);
    return NextResponse.json({ error: 'Unable to load image' }, { status: 500 });
  }
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
