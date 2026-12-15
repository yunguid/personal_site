import { randomUUID, timingSafeEqual } from 'node:crypto';
import { HeadObjectCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import staticCatalog from '../src/data/yng-music.json' with { type: 'json' };

export const BUCKET = process.env.YNG_MUSIC_BUCKET || 'yng-music-archive';
export const REGION = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || 'us-east-1';
export const PREFIX = process.env.YNG_MUSIC_PREFIX || 'tracks/render-project';
export const PUBLIC_BASE_URL = `https://${BUCKET}.s3.${REGION}.amazonaws.com`;
export const CATALOG_KEY = `${PREFIX}/catalog.json`;
export const FAVORITES_KEY = `${PREFIX}/favorites.json`;
export const MAX_UPLOAD_BYTES = 500 * 1024 * 1024;
export const MAX_JSON_BODY_BYTES = 1024 * 1024;

export class HttpError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

export function sendError(response, error, fallbackMessage) {
  const statusCode = Number.isInteger(error?.statusCode) ? error.statusCode : 500;
  return sendJson(response, statusCode, { error: error?.message || fallbackMessage });
}

const UPLOAD_FORMATS = {
  mp3: {
    extension: 'mp3',
    contentTypes: new Set(['audio/mpeg', 'audio/mp3', 'application/octet-stream']),
    defaultContentType: 'audio/mpeg',
  },
  wav: {
    extension: 'wav',
    contentTypes: new Set(['audio/wav', 'audio/wave', 'audio/x-wav', 'audio/vnd.wave', 'application/octet-stream']),
    defaultContentType: 'audio/wav',
  },
  wave: {
    extension: 'wav',
    contentTypes: new Set(['audio/wav', 'audio/wave', 'audio/x-wav', 'audio/vnd.wave', 'application/octet-stream']),
    defaultContentType: 'audio/wav',
  },
};

const s3 = new S3Client({ region: REGION });

export function sendJson(response, statusCode, data, options = {}) {
  response.statusCode = statusCode;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', options.cacheControl || 'no-store');
  response.end(JSON.stringify(data));
}

export function publicCatalog(catalog) {
  return {
    ...catalog,
    tracks: (catalog.tracks || []).map(({ sha256, s3Key, ...track }) => track),
  };
}

function parseJsonText(raw) {
  if (!raw) return {};
  if (Buffer.byteLength(raw, 'utf8') > MAX_JSON_BODY_BYTES) {
    throw new HttpError(413, 'Request body is too large.');
  }
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new HttpError(400, 'Request body must be a JSON object.');
    }
    return parsed;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, 'Invalid JSON body.');
  }
}

export async function readJsonBody(request) {
  if (typeof request.text === 'function') {
    return parseJsonText(await request.text());
  }
  if (request.body !== undefined) {
    if (typeof request.body === 'string') {
      return parseJsonText(request.body);
    }
    if (request.body && typeof request.body === 'object' && typeof request.body.getReader === 'function') {
      // Fall through to stream reading when body is a ReadableStream without request.text().
    } else if (
      request.body
      && typeof request.body === 'object'
      && !Array.isArray(request.body)
      && !Buffer.isBuffer(request.body)
    ) {
      return request.body;
    } else {
      throw new HttpError(400, 'Request body must be a JSON object.');
    }
  }

  const chunks = [];
  let totalBytes = 0;
  for await (const chunk of request) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > MAX_JSON_BODY_BYTES) {
      throw new HttpError(413, 'Request body is too large.');
    }
    chunks.push(buf);
  }
  return parseJsonText(Buffer.concat(chunks).toString('utf8'));
}

function requireMusicKey(request, expected, missingMessage) {
  if (!expected) {
    return { ok: false, statusCode: 503, message: missingMessage };
  }

  const provided = String(
    (typeof request.headers?.get === 'function'
      ? request.headers.get('x-yng-upload-key')
      : request.headers?.['x-yng-upload-key']) ?? '',
  );
  const expectedBuffer = Buffer.from(expected);
  const providedBuffer = Buffer.from(provided);
  const matches = expectedBuffer.length === providedBuffer.length
    && timingSafeEqual(expectedBuffer, providedBuffer);

  return matches
    ? { ok: true }
    : { ok: false, statusCode: 401, message: 'Music key required.' };
}

export function requireUploadKey(request) {
  return requireMusicKey(
    request,
    process.env.YNG_MUSIC_UPLOAD_KEY,
    'Music uploads are not configured.',
  );
}

export function requireFavoriteKey(request) {
  return requireMusicKey(
    request,
    process.env.YNG_MUSIC_FAVORITES_KEY || process.env.YNG_MUSIC_UPLOAD_KEY,
    'Favorite syncing is not configured.',
  );
}

export function titleFromFilename(fileName) {
  return fileName
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() || 'Untitled';
}

export function slugify(value) {
  const slug = value
    .normalize('NFKD')
    .replace(/[^\w\s.-]/g, '')
    .trim()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .toLowerCase();

  return slug || 'untitled';
}

export function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  const rounded = Math.round(seconds);
  const minutes = Math.floor(rounded / 60);
  const secs = String(rounded % 60).padStart(2, '0');
  return `${minutes}:${secs}`;
}

export function publicUrlForKey(key) {
  return `${PUBLIC_BASE_URL}/${encodeURI(key).replace(/%2F/g, '/')}`;
}

export function uploadFormatFromFilename(fileName) {
  const extension = String(fileName || '').split('.').pop()?.toLowerCase() || '';
  return UPLOAD_FORMATS[extension] || null;
}

export function uploadContentType(fileName, contentType) {
  const format = uploadFormatFromFilename(fileName);
  if (!format) return '';

  const normalized = String(contentType || format.defaultContentType).toLowerCase();
  return format.contentTypes.has(normalized) ? normalized : '';
}

export function buildTrack(input) {
  const fileName = String(input.fileName || '').trim();
  const sha256 = String(input.sha256 || '').toLowerCase();
  const title = String(input.title || titleFromFilename(fileName)).trim() || 'Untitled';
  const groupTitle = String(input.groupTitle || '').trim();
  const sizeBytes = Number(input.sizeBytes);
  const durationSeconds = Number(input.durationSeconds) || 0;
  const safeId = sha256 ? sha256.slice(0, 16) : randomUUID().replace(/-/g, '').slice(0, 16);
  const format = uploadFormatFromFilename(fileName);
  const extension = format?.extension || 'mp3';
  const key = `${PREFIX}/${slugify(title)}-${safeId.slice(0, 12)}.${extension}`;
  const uploadedAt = new Date().toISOString();

  return {
    id: safeId,
    title,
    ...(groupTitle ? { groupTitle } : {}),
    fileName,
    format: extension,
    sizeBytes,
    uploadedAt,
    modifiedAt: uploadedAt,
    durationSeconds,
    duration: formatDuration(durationSeconds),
    sha256,
    s3Key: key,
    url: publicUrlForKey(key),
  };
}

export function validateUpload(input) {
  const fileName = String(input.fileName || '').trim();
  const sizeBytes = Number(input.sizeBytes);
  const sha256 = String(input.sha256 || '').toLowerCase();
  const format = uploadFormatFromFilename(fileName);
  const contentType = uploadContentType(fileName, input.contentType);

  if (!format) return 'Only .mp3 and .wav uploads are supported here.';
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) return 'Upload size is invalid.';
  if (sizeBytes > MAX_UPLOAD_BYTES) return 'Upload is too large.';
  if (!/^[a-f0-9]{64}$/.test(sha256)) return 'Upload checksum is invalid.';
  if (!contentType) return 'Upload must be an MP3 or WAV file.';
  if (input.durationSeconds !== undefined && input.durationSeconds !== null && input.durationSeconds !== '') {
    const durationSeconds = Number(input.durationSeconds);
    if (!Number.isFinite(durationSeconds) || durationSeconds < 0) {
      return 'Upload duration is invalid.';
    }
  }

  return '';
}

export async function createUpload(track, contentType) {
  const safeContentType = uploadContentType(track.fileName, contentType)
    || uploadFormatFromFilename(track.fileName)?.defaultContentType
    || 'application/octet-stream';
  const metadata = {
    sha256: track.sha256,
    filename: encodeURIComponent(track.fileName),
    title: encodeURIComponent(track.title),
    ...(track.groupTitle ? { groupTitle: encodeURIComponent(track.groupTitle) } : {}),
    durationSeconds: String(track.durationSeconds || 0),
  };

  const command = new PutObjectCommand({
    Bucket: BUCKET,
    Key: track.s3Key,
    ContentType: safeContentType,
    CacheControl: 'public, max-age=31536000, immutable',
    Metadata: metadata,
  });

  const uploadUrl = await getSignedUrl(s3, command, { expiresIn: 300 });

  return {
    uploadUrl,
    headers: {
      'Content-Type': safeContentType,
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  };
}

export async function verifyUploadedTrack(track) {
  const head = await s3.send(new HeadObjectCommand({
    Bucket: BUCKET,
    Key: track.s3Key,
  }));

  if (head.ContentLength !== track.sizeBytes) {
    throw new Error('Uploaded file size did not match.');
  }

  if (head.Metadata?.sha256 !== track.sha256) {
    throw new Error('Uploaded file checksum metadata did not match.');
  }

  return true;
}

export async function readCatalog() {
  let catalog;

  try {
    const object = await s3.send(new GetObjectCommand({
      Bucket: BUCKET,
      Key: CATALOG_KEY,
    }));
    catalog = sanitizeCatalog(JSON.parse(await object.Body.transformToString()));
  } catch {
    catalog = sanitizeCatalog(staticCatalog);
  }

  return sortCatalog({
    ...catalog,
    tracks: await tracksWithUploadedAt(catalog.tracks || []),
  });
}

export async function readFavorites() {
  try {
    const object = await s3.send(new GetObjectCommand({
      Bucket: BUCKET,
      Key: FAVORITES_KEY,
    }));
    const stored = JSON.parse(await object.Body.transformToString());
    return {
      trackIds: Array.isArray(stored.trackIds)
        ? [...new Set(stored.trackIds.filter(Boolean).map(String))]
        : [],
      updatedAt: String(stored.updatedAt || ''),
    };
  } catch (error) {
    if (error?.name === 'NoSuchKey' || error?.$metadata?.httpStatusCode === 404) {
      return { trackIds: [], updatedAt: '' };
    }
    throw error;
  }
}

export async function writeFavorites(trackIds) {
  const catalog = await readCatalog();
  const catalogTrackIds = new Set((catalog.tracks || []).map(track => String(track.id)));
  const favorites = {
    trackIds: [...new Set(trackIds.filter(Boolean).map(String))]
      .filter(trackId => catalogTrackIds.has(trackId)),
    updatedAt: new Date().toISOString(),
  };

  await s3.send(new PutObjectCommand({
    Bucket: BUCKET,
    Key: FAVORITES_KEY,
    Body: JSON.stringify(favorites, null, 2),
    ContentType: 'application/json; charset=utf-8',
    CacheControl: 'no-store',
  }));

  return favorites;
}

function sanitizeCatalog(catalog) {
  return {
    ...catalog,
    source: catalog.source?.startsWith('/') ? 'render-project' : catalog.source,
  };
}

async function tracksWithUploadedAt(tracks) {
  if (tracks.every(track => track.uploadedAt)) return tracks;

  try {
    const uploadedAtByKey = await listUploadedAtByKey();
    return tracks.map(track => ({
      ...track,
      uploadedAt: track.uploadedAt
        || uploadedAtByKey.get(track.s3Key)
        || track.modifiedAt,
    }));
  } catch {
    return tracks;
  }
}

async function listUploadedAtByKey() {
  const uploadedAtByKey = new Map();
  let continuationToken;

  do {
    const page = await s3.send(new ListObjectsV2Command({
      Bucket: BUCKET,
      Prefix: `${PREFIX}/`,
      ContinuationToken: continuationToken,
    }));

    for (const object of page.Contents || []) {
      if (object.Key && object.LastModified) {
        uploadedAtByKey.set(object.Key, object.LastModified.toISOString());
      }
    }

    continuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (continuationToken);

  return uploadedAtByKey;
}

function catalogTrackTimestamp(track) {
  const timestamp = Date.parse(track.uploadedAt || track.modifiedAt || '');
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function compareCatalogTrackTitle(a, b) {
  return String(a.title || '').localeCompare(String(b.title || ''), undefined, { sensitivity: 'base' })
    || String(a.fileName || '').localeCompare(String(b.fileName || ''), undefined, { sensitivity: 'base' })
    || String(a.id || '').localeCompare(String(b.id || ''));
}

function sortCatalog(catalog) {
  const sortedTracks = [...(catalog.tracks || [])].sort((a, b) => (
    catalogTrackTimestamp(b) - catalogTrackTimestamp(a)
    || compareCatalogTrackTitle(a, b)
  ));

  return {
    ...catalog,
    trackCount: sortedTracks.length,
    totalSizeBytes: sortedTracks.reduce((sum, track) => sum + Number(track.sizeBytes || 0), 0),
    tracks: sortedTracks,
  };
}

export async function writeCatalog(tracks) {
  const catalog = sortCatalog({
    generatedAt: new Date().toISOString(),
    source: 'web-upload',
    bucket: BUCKET,
    prefix: PREFIX,
    publicBaseUrl: PUBLIC_BASE_URL,
    tracks,
  });

  await s3.send(new PutObjectCommand({
    Bucket: BUCKET,
    Key: CATALOG_KEY,
    Body: JSON.stringify(catalog, null, 2),
    ContentType: 'application/json; charset=utf-8',
    CacheControl: 'no-store',
  }));

  return catalog;
}

export function mergeTrack(catalog, track) {
  return [
    track,
    ...(catalog.tracks || []).filter(existing => (
      existing.s3Key !== track.s3Key
      && existing.sha256 !== track.sha256
    )),
  ];
}
