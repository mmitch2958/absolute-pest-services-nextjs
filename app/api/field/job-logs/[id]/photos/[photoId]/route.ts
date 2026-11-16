import { NextRequest, NextResponse } from 'next/server';
import { getFieldSession } from '@/lib/field-session';
import { deletePhoto, findJobLogOwner } from '@/lib/job-photo-queries';

function parseId(value: string): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

/**
 * Remove a photo reference from a job log. The stored object is left in place:
 * object cleanup is a storage lifecycle task, and deleting the row first keeps
 * the screen correct even if storage is unreachable.
 */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; photoId: string }> },
) {
  const session = await getFieldSession();
  if (!session.employeeId) {
    return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
  }

  const resolved = await params;
  const logId = parseId(resolved.id);
  const photoId = parseId(resolved.photoId);
  if (logId === null || photoId === null) {
    return NextResponse.json({ success: false, message: 'Photo not found' }, { status: 404 });
  }

  try {
    const log = await findJobLogOwner(logId);
    if (!log || log.employee_id !== session.employeeId) {
      return NextResponse.json({ success: false, message: 'Photo not found' }, { status: 404 });
    }

    const removed = await deletePhoto(photoId, logId);
    if (!removed) {
      return NextResponse.json({ success: false, message: 'Photo not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('[field/job-logs/photos] DELETE error:', error);
    return NextResponse.json({ success: false, message: 'Internal server error' }, { status: 500 });
  }
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
