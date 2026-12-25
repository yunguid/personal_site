import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { extname } from 'node:path';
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

const MAX_TITLE_LENGTH = 200;
const MAX_FILENAME_LENGTH = 240;
const MAX_GROUP_TITLE_LENGTH = 160;
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]+/g;

export class HttpError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

export function getHeader(request, name) {
  if (typeof request?.headers?.get === 'function') {
    return request.headers.get(name) ?? '';
  }
  const value = request?.headers?.[name.toLowerCase()];
  if (Array.isArray(value)) return value.join(', ');
  return value == null ? '' : String(value);
}

export function sendError(response, errorOrStatus, fallbackOrMessage) {
  if (typeof errorOrStatus === 'number') {
    const statusCode = Number.isInteger(errorOrStatus) ? errorOrStatus : 500;
    if (statusCode >= 500) {
      console.error('[music-api]', fallbackOrMessage);
      return sendJson(response, statusCode, { error: 'Internal server error' });
    }
    const clientMessage = typeof fallbackOrMessage === 'string' && fallbackOrMessage
      ? fallbackOrMessage
      : (fallbackOrMessage?.message || 'Request failed.');
    return sendJson(response, statusCode, { error: clientMessage });
  }

  const error = errorOrStatus;
  if (error instanceof HttpError) {
    const statusCode = Number.isInteger(error.statusCode) ? error.statusCode : 500;
    if (statusCode >= 500) {
      console.error('[music-api]', error);
      return sendJson(response, statusCode, { error: 'Internal server error' });
    }
    return sendJson(response, statusCode, { error: error.message || fallbackOrMessage || 'Request failed.' });
  }

  const upstreamStatus = Number.isInteger(error?.statusCode) && error.statusCode >= 500
    ? error.statusCode
    : (Number.isInteger(error?.$metadata?.httpStatusCode) && error.$metadata.httpStatusCode >= 500
      ? error.$metadata.httpStatusCode
      : 500);
  console.error('[music-api]', error);
  return sendJson(response, upstreamStatus, { error: 'Internal server error' });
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

function sanitizeText(value) {
  return String(value ?? '').replace(CONTROL_CHAR_PATTERN, '').trim();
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
  const contentLengthHeader = getHeader(request, 'content-length');
  if (contentLengthHeader) {
    const declaredBytes = Number(contentLengthHeader);
    if (Number.isFinite(declaredBytes) && declaredBytes > MAX_JSON_BODY_BYTES) {
      throw new HttpError(413, 'Request body is too large.');
    }
  }

  if (typeof request.text === 'function') {
    return parseJsonText(await request.text());
  }
  if (request.body !== undefined) {
    if (typeof request.body === 'string') {
      return parseJsonText(request.body);
    }
    if (request.body && typeof request.body === 'object' && typeof request.body.getReader === 'function') {
      const reader = request.body.getReader();
      const chunks = [];
      let totalBytes = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const buf = Buffer.isBuffer(value) ? value : Buffer.from(value);
        totalBytes += buf.length;
        if (totalBytes > MAX_JSON_BODY_BYTES) {
          await reader.cancel().catch(() => {});
          throw new HttpError(413, 'Request body is too large.');
        }
        chunks.push(buf);
      }
      return parseJsonText(Buffer.concat(chunks).toString('utf8'));
    }
    if (
      request.body
      && typeof request.body === 'object'
      && !Array.isArray(request.body)
      && !Buffer.isBuffer(request.body)
    ) {
      let serialized;
      try {
        serialized = JSON.stringify(request.body);
      } catch {
        throw new HttpError(400, 'Invalid JSON body.');
      }
      if (Buffer.byteLength(serialized || '', 'utf8') > MAX_JSON_BODY_BYTES) {
        throw new HttpError(413, 'Request body is too large.');
      }
      return request.body;
    }
    throw new HttpError(400, 'Request body must be a JSON object.');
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

  const provided = getHeader(request, 'x-yng-upload-key');
  const expectedDigest = createHash('sha256').update(String(expected), 'utf8').digest();
  const providedDigest = createHash('sha256').update(provided, 'utf8').digest();
  const matches = timingSafeEqual(expectedDigest, providedDigest);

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
  return sanitizeText(fileName)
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
  return `${PUBLIC_BASE_URL}/${String(key).split('/').map(encodeURIComponent).join('/')}`;
}

export function uploadFormatFromFilename(fileName) {
  const clean = sanitizeText(fileName);
  const ext = extname(clean).toLowerCase();
  if (!ext.startsWith('.')) return null;
  return UPLOAD_FORMATS[ext.slice(1)] || null;
}

export function uploadContentType(fileName, contentType) {
  const format = uploadFormatFromFilename(fileName);
  if (!format) return '';

  const normalized = String(contentType || format.defaultContentType).toLowerCase();
  return format.contentTypes.has(normalized) ? normalized : '';
}

export function buildTrack(input) {
  const fileName = sanitizeText(input.fileName);
  if (!fileName) {
    throw new HttpError(400, 'File name is required.');
  }
  if (fileName.length > MAX_FILENAME_LENGTH) {
    throw new HttpError(400, 'File name is too long.');
  }

  let title;
  if (input.title !== undefined && input.title !== null && String(input.title) !== '') {
    title = sanitizeText(input.title);
    if (!title) {
      throw new HttpError(400, 'Track title is invalid.');
    }
    if (title.length > MAX_TITLE_LENGTH) {
      throw new HttpError(400, 'Track title is too long.');
    }
  } else {
    title = sanitizeText(titleFromFilename(fileName)).slice(0, MAX_TITLE_LENGTH).trim() || 'Untitled';
  }

  let groupTitle = '';
  if (input.groupTitle !== undefined && input.groupTitle !== null && String(input.groupTitle) !== '') {
    groupTitle = sanitizeText(input.groupTitle);
    if (!groupTitle) {
      throw new HttpError(400, 'Group title is invalid.');
    }
    if (groupTitle.length > MAX_GROUP_TITLE_LENGTH) {
      throw new HttpError(400, 'Group title is too long.');
    }
  }

  const sha256 = String(input.sha256 || '').toLowerCase();
  const sizeBytes = Number(input.sizeBytes);
  const durationSeconds = Number(input.durationSeconds) || 0;
  const safeId = sha256 ? sha256.slice(0, 16) : randomUUID().replace(/-/g, '').slice(0, 16);
  const format = uploadFormatFromFilename(fileName);
  if (!format) {
    throw new HttpError(400, 'Only .mp3 and .wav uploads are supported here.');
  }
  const extension = format.extension;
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
  const fileName = sanitizeText(input.fileName);
  if (!fileName) return 'File name is required.';
  if (fileName.length > MAX_FILENAME_LENGTH) return 'File name is too long.';

  if (input.title !== undefined && input.title !== null && String(input.title) !== '') {
    const title = sanitizeText(input.title);
    if (!title) return 'Track title is invalid.';
    if (title.length > MAX_TITLE_LENGTH) return 'Track title is too long.';
  }

  if (input.groupTitle !== undefined && input.groupTitle !== null && String(input.groupTitle) !== '') {
    const groupTitle = sanitizeText(input.groupTitle);
    if (!groupTitle) return 'Group title is invalid.';
    if (groupTitle.length > MAX_GROUP_TITLE_LENGTH) return 'Group title is too long.';
  }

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
  const format = uploadFormatFromFilename(track.fileName);
  const matchedContentType = uploadContentType(track.fileName, contentType);
  const safeContentType = matchedContentType && matchedContentType.startsWith('audio/')
    ? matchedContentType
    : (format?.defaultContentType || 'audio/mpeg');
  const sizeBytes = Number(track.sizeBytes);
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0 || sizeBytes > MAX_UPLOAD_BYTES) {
    throw new HttpError(400, 'Upload size is invalid.');
  }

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
    ContentLength: sizeBytes,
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

  if (Number.isFinite(head.ContentLength) && head.ContentLength !== track.sizeBytes) {
    throw new HttpError(400, 'Uploaded file size did not match.');
  }

  if (head.ContentLength !== undefined && !Number.isFinite(head.ContentLength)) {
    throw new HttpError(400, 'Uploaded file size did not match.');
  }

  if (
    typeof head.ContentType === 'string'
    && head.ContentType.trim()
    && !head.ContentType.trim().toLowerCase().startsWith('audio/')
  ) {
    throw new HttpError(400, 'Uploaded file content type must be audio.');
  }

  if (head.Metadata?.sha256 !== track.sha256) {
    throw new HttpError(400, 'Uploaded file checksum metadata did not match.');
  }

  return true;
}

function isNotFoundError(error) {
  return error?.name === 'NoSuchKey'
    || error?.Code === 'NoSuchKey'
    || error?.name === 'NotFound'
    || error?.$metadata?.httpStatusCode === 404;
}

function isPreconditionFailedError(error) {
  return error?.name === 'PreconditionFailed'
    || error?.Code === 'PreconditionFailed'
    || error?.$metadata?.httpStatusCode === 412;
}

export async function readCatalog(options = {}) {
  const {
    allowStaticFallback = true,
    backfillUploadedAt = false,
    includeEtag = false,
  } = options;
  let catalog;
  let etag = null;
  let fromS3 = false;

  try {
    const object = await s3.send(new GetObjectCommand({
      Bucket: BUCKET,
      Key: CATALOG_KEY,
    }));
    catalog = sanitizeCatalog(JSON.parse(await object.Body.transformToString()));
    etag = object.ETag || null;
    fromS3 = true;
  } catch (error) {
    if (isNotFoundError(error) || allowStaticFallback) {
      catalog = sanitizeCatalog(staticCatalog);
    } else {
      throw error;
    }
  }

  const tracks = fromS3 && backfillUploadedAt
    ? await tracksWithUploadedAt(catalog.tracks || [])
    : (catalog.tracks || []);

  const sorted = sortCatalog({
    ...catalog,
    tracks,
  });

  return includeEtag ? { catalog: sorted, etag } : sorted;
}

export async function readFavorites(options = {}) {
  const { includeEtag = false } = options;
  try {
    const object = await s3.send(new GetObjectCommand({
      Bucket: BUCKET,
      Key: FAVORITES_KEY,
    }));
    const stored = JSON.parse(await object.Body.transformToString());
    const favorites = {
      trackIds: Array.isArray(stored.trackIds)
        ? [...new Set(stored.trackIds.filter(Boolean).map(String))]
        : [],
      updatedAt: String(stored.updatedAt || ''),
    };
    return includeEtag ? { favorites, etag: object.ETag || null } : favorites;
  } catch (error) {
    if (isNotFoundError(error)) {
      const empty = { trackIds: [], updatedAt: '' };
      return includeEtag ? { favorites: empty, etag: null } : empty;
    }
    throw error;
  }
}

export async function writeFavorites(trackIds, options = {}) {
  const { catalog: providedCatalog = null, expectedEtag = null } = options;
  const catalog = providedCatalog || await readCatalog({
    allowStaticFallback: false,
    backfillUploadedAt: false,
    includeEtag: false,
  });
  const catalogTrackIds = new Set((catalog.tracks || []).map(track => String(track.id)));
  const favorites = {
    trackIds: [...new Set(trackIds.filter(Boolean).map(String))]
      .filter(trackId => catalogTrackIds.has(trackId)),
    updatedAt: new Date().toISOString(),
  };

  try {
    await s3.send(new PutObjectCommand({
      Bucket: BUCKET,
      Key: FAVORITES_KEY,
      Body: JSON.stringify(favorites, null, 2),
      ContentType: 'application/json; charset=utf-8',
      CacheControl: 'no-store',
      ...(expectedEtag ? { IfMatch: expectedEtag } : {}),
    }));
  } catch (error) {
    if (isPreconditionFailedError(error)) {
      throw new HttpError(409, 'Concurrent update conflict; please retry');
    }
    throw error;
  }

  return favorites;
}

function sanitizeCatalog(catalog) {
  return {
    ...catalog,
    source: catalog.source?.startsWith('/') ? 'render-project' : catalog.source,
  };
}

async function tracksWithUploadedAt(tracks) {
  if (!tracks.some(track => !track.uploadedAt && track.s3Key)) return tracks;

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

export async function writeCatalog(tracks, options = {}) {
  const { expectedEtag = null } = options;
  const catalog = sortCatalog({
    generatedAt: new Date().toISOString(),
    source: 'web-upload',
    bucket: BUCKET,
    prefix: PREFIX,
    publicBaseUrl: PUBLIC_BASE_URL,
    tracks,
  });

  try {
    await s3.send(new PutObjectCommand({
      Bucket: BUCKET,
      Key: CATALOG_KEY,
      Body: JSON.stringify(catalog, null, 2),
      ContentType: 'application/json; charset=utf-8',
      CacheControl: 'no-store',
      ...(expectedEtag ? { IfMatch: expectedEtag } : {}),
    }));
  } catch (error) {
    if (isPreconditionFailedError(error)) {
      throw new HttpError(409, 'Concurrent update conflict; please retry');
    }
    throw error;
  }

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
