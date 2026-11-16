import { NextRequest, NextResponse } from 'next/server';
import { getAdminSession } from '@/lib/admin-session';
import { MAX_PHOTOS_PER_LOG, serializePhotos } from '@/lib/photo-rules';
import { listPhotosForLog } from '@/lib/job-photo-queries';

function parseLogId(value: string): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

/** Office view of the photos attached to one job log. */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getAdminSession();
  if (!session.userId) {
    return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
  }

  const logId = parseLogId((await params).id);
  if (logId === null) {
    return NextResponse.json({ success: false, message: 'Job log not found' }, { status: 404 });
  }

  try {
    const rows = await listPhotosForLog(logId);
    const photos = serializePhotos(rows);
    return NextResponse.json({
      success: true,
      photos,
      limit: MAX_PHOTOS_PER_LOG,
    });
  } catch (error) {
    console.error('[admin/job-logs/photos] GET error:', error);
    return NextResponse.json({ success: false, message: 'Internal server error' }, { status: 500 });
  }
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
