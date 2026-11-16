import { NextRequest, NextResponse } from 'next/server';
import { getFieldSession } from '@/lib/field-session';
import {
  MAX_PHOTOS_PER_LOG,
  captionError,
  normalizeCaption,
  photoLimitMessage,
  photoObjectName,
  photoUrl,
  serializePhotos,
  validatePhotoFile,
} from '@/lib/photo-rules';
import { isValidLocalId } from '@/lib/offline-queue';
import {
  countPhotosForLog,
  findJobLogOwner,
  findPhotoByUrl,
  insertPhoto,
  listPhotosForLog,
} from '@/lib/job-photo-queries';
import { isPhotoStorageConfigured, savePhotoBytes } from '@/lib/job-photo-storage';

function parseLogId(value: string): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

/**
 * Photos for one job log, as seen by the technician who wrote it.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getFieldSession();
  if (!session.employeeId) {
    return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
  }

  const logId = parseLogId((await params).id);
  if (logId === null) {
    return NextResponse.json({ success: false, message: 'Job log not found' }, { status: 404 });
  }

  try {
    const log = await findJobLogOwner(logId);
    if (!log || log.employee_id !== session.employeeId) {
      return NextResponse.json({ success: false, message: 'Job log not found' }, { status: 404 });
    }

    const rows = await listPhotosForLog(logId);
    const photos = serializePhotos(rows);
    return NextResponse.json({
      success: true,
      photos,
      limit: MAX_PHOTOS_PER_LOG,
      remaining: Math.max(0, MAX_PHOTOS_PER_LOG - photos.length),
    });
  } catch (error) {
    console.error('[field/job-logs/photos] GET error:', error);
    return NextResponse.json({ success: false, message: 'Internal server error' }, { status: 500 });
  }
}

/**
 * Attach one photo to a job log. The browser sends the compressed file; the
 * object name comes from the log id and the device photo id, so retrying the
 * same photo replaces the same object instead of adding a second row.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getFieldSession();
  if (!session.employeeId) {
    return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
  }

  const logId = parseLogId((await params).id);
  if (logId === null) {
    return NextResponse.json({ success: false, message: 'Job log not found' }, { status: 404 });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json(
      { success: false, code: 'INVALID_BODY', message: 'The photo upload is not readable.' },
      { status: 400 },
    );
  }

  const file = form.get('file');
  if (!(file instanceof File)) {
    return NextResponse.json(
      { success: false, code: 'MISSING_FILE', message: 'Choose a photo to upload.' },
      { status: 400 },
    );
  }

  const localId = form.get('localId');
  if (!isValidLocalId(localId)) {
    return NextResponse.json(
      {
        success: false,
        code: 'INVALID_PHOTO_ID',
        message: 'The photo identifier is not valid.',
      },
      { status: 400 },
    );
  }

  const fileCheck = validatePhotoFile({ type: file.type, size: file.size });
  if (!fileCheck.ok) {
    return NextResponse.json(
      { success: false, code: 'INVALID_PHOTO', message: fileCheck.issue.message },
      { status: 400 },
    );
  }

  const captionIssue = captionError(form.get('caption'));
  if (captionIssue) {
    return NextResponse.json(
      { success: false, code: 'INVALID_CAPTION', message: captionIssue },
      { status: 400 },
    );
  }
  const caption = normalizeCaption(form.get('caption'));

  try {
    const log = await findJobLogOwner(logId);
    if (!log || log.employee_id !== session.employeeId) {
      return NextResponse.json({ success: false, message: 'Job log not found' }, { status: 404 });
    }

    const objectName = photoObjectName(logId, localId, fileCheck.extension);
    const url = photoUrl(objectName);

    // A retry of the same photo is a success, not a sixth photo.
    const alreadySaved = await findPhotoByUrl(logId, url);
    if (alreadySaved) {
      return NextResponse.json({
        success: true,
        duplicate: true,
        photo: serializePhotos([{ ...alreadySaved, caption: caption ?? alreadySaved.caption }])[0] ?? null,
      });
    }

    const existingCount = await countPhotosForLog(logId);
    if (existingCount >= MAX_PHOTOS_PER_LOG) {
      return NextResponse.json(
        { success: false, code: 'PHOTO_LIMIT', message: photoLimitMessage() },
        { status: 422 },
      );
    }

    if (!isPhotoStorageConfigured()) {
      return NextResponse.json(
        {
          success: false,
          code: 'PHOTO_STORAGE_UNCONFIGURED',
          message: 'Photo storage is not configured, so the photo was not saved.',
        },
        { status: 503 },
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    if (buffer.byteLength === 0) {
      return NextResponse.json(
        { success: false, code: 'EMPTY_FILE', message: 'This photo file is empty.' },
        { status: 400 },
      );
    }
    if (buffer.byteLength > fileCheck.size + 1024) {
      return NextResponse.json(
        { success: false, code: 'INVALID_PHOTO', message: 'This photo file is larger than expected.' },
        { status: 400 },
      );
    }

    try {
      await savePhotoBytes(objectName, buffer);
    } catch (error) {
      console.error('[field/job-logs/photos] storage error:', error);
      return NextResponse.json(
        {
          success: false,
          code: 'PHOTO_STORAGE_FAILED',
          message: 'The photo could not be stored. It stays on the device and can be sent again.',
        },
        { status: 502 },
      );
    }

    const inserted = await insertPhoto({ jobLogId: logId, url, caption });
    return NextResponse.json(
      { success: true, photo: serializePhotos([inserted])[0] ?? null },
      { status: 201 },
    );
  } catch (error) {
    console.error('[field/job-logs/photos] POST error:', error);
    return NextResponse.json({ success: false, message: 'Internal server error' }, { status: 500 });
  }
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';