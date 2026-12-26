import { createHash, timingSafeEqual } from 'node:crypto';
import { extname } from 'node:path';
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import firstWaves from '../src/data/music-waves.json' with { type: 'json' };

const BUCKET = process.env.YNG_MUSIC_BUCKET || 'yng-music-archive';
const REGION = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || 'us-east-1';
const PREFIX = process.env.YNG_MUSIC_PREFIX || 'tracks/render-project';
const PUBLIC_BASE_URL = `https://${BUCKET}.s3.${REGION}.amazonaws.com`;
export const CATALOG_KEY = `${PREFIX}/catalog.json`;
export const FAVORITES_KEY = `${PREFIX}/favorites.json`;

const MAX_UPLOAD_BYTES = 500 * 1024 * 1024;
const MAX_JSON_BODY_BYTES = 1024 * 1024;
const MAX_TITLE_LENGTH = 200;
const MAX_FILENAME_LENGTH = 240;
const WRITE_ATTEMPTS = 5;
const FOREVER = 'public, max-age=31536000, immutable';

// The first type is the one a file gets when the browser does not know better.
const MP3 = { extension: 'mp3', types: ['audio/mpeg', 'audio/mp3'] };
const WAV = { extension: 'wav', types: ['audio/wav', 'audio/wave', 'audio/x-wav', 'audio/vnd.wave'] };
const FORMATS = { '.mp3': MP3, '.wav': WAV, '.wave': WAV };

// Without these limits, one request that S3 never answers would hold the page up for as long as Vercel lets a function run.
const s3 = new S3Client({ region: REGION, requestHandler: { connectionTimeout: 2000, socketTimeout: 4000 } });

// Requests and answers

export class HttpError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

export function getHeader(request, name) {
  if (typeof request?.headers?.get === 'function') return request.headers.get(name) ?? '';
  const value = request?.headers?.[name.toLowerCase()];
  if (Array.isArray(value)) return value.join(', ');
  return value == null ? '' : String(value);
}

export function sendJson(response, statusCode, data) {
  response.statusCode = statusCode;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  response.end(JSON.stringify(data));
}

/** Wraps a handler: only these methods, nothing for search engines, and one way to answer errors. */
export function endpoint(methods, handle) {
  return async (request, response) => {
    response.setHeader('X-Robots-Tag', 'noindex, nofollow');
    try {
      if (!methods.includes(request.method)) {
        response.setHeader('Allow', methods.join(', '));
        throw new HttpError(405, 'Method not allowed.');
      }
      await handle(request, response);
    } catch (error) {
      if (error instanceof HttpError) return sendJson(response, error.statusCode, { error: error.message });
      // What went wrong in the storage belongs in the log, not in the answer.
      console.error('[music-api]', error);
      return sendJson(response, 500, { error: 'Internal server error' });
    }
  };
}

/**
 * The JSON object a request carries, at most 1 MB. It can come as a Web request, as a body that Vercel
 * has read already (text, object or stream), or as a plain Node stream.
 */
export async function readJsonBody(request) {
  const tooLarge = () => new HttpError(413, 'Request body is too large.');
  if (Number(getHeader(request, 'content-length')) > MAX_JSON_BODY_BYTES) throw tooLarge();

  let body;
  try {
    // Vercel parses the body at this point, and throws when it is not JSON.
    body = typeof request.text === 'function' ? await request.text() : request.body;
  } catch {
    throw new HttpError(400, 'Invalid JSON body.');
  }

  if (body === undefined || typeof body?.getReader === 'function') {
    const chunks = [];
    let bytes = 0;
    for await (const chunk of body ?? request) {
      bytes += chunk.length;
      if (bytes > MAX_JSON_BODY_BYTES) throw tooLarge();
      chunks.push(Buffer.from(chunk));
    }
    body = Buffer.concat(chunks).toString('utf8');
  }

  if (typeof body === 'string') {
    if (Buffer.byteLength(body, 'utf8') > MAX_JSON_BODY_BYTES) throw tooLarge();
    try {
      body = JSON.parse(body || '{}');
    } catch {
      throw new HttpError(400, 'Invalid JSON body.');
    }
  }

  if (!body || typeof body !== 'object' || Array.isArray(body) || Buffer.isBuffer(body)) {
    throw new HttpError(400, 'Request body must be a JSON object.');
  }
  return body;
}

// Keys

const digest = (text) => createHash('sha256').update(text, 'utf8').digest();

async function requireKey(request, header, keys) {
  const given = digest(getHeader(request, header));
  // A key that is not set must not open anything to a request without one, so empty keys do not count.
  const matches = keys.map((key) => (key || '').trim()).filter(Boolean)
    .map((key) => timingSafeEqual(digest(key), given));
  if (matches.includes(true)) return;
  await new Promise((resolve) => setTimeout(resolve, 500));
  throw new HttpError(401, 'Key required.');
}

/** For reading every song and for the stars: Luke's short number, or one of the two long keys. */
export const requireViewKey = (request) => requireKey(request, 'x-yng-key', [
  process.env.YNG_MUSIC_VIEW_KEY,
  process.env.YNG_MUSIC_FAVORITES_KEY,
  process.env.YNG_MUSIC_UPLOAD_KEY,
]);

export const requireUploadKey = (request) => requireKey(request, 'x-yng-upload-key', [
  process.env.YNG_MUSIC_UPLOAD_KEY,
]);

// The two files in the storage: every song in the catalog, the stars and the waves in the favorites

const hasStatus = (error, ...statuses) => statuses.includes(error?.$metadata?.httpStatusCode);

async function readJson(key, whenMissing) {
  try {
    const object = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
    return { data: JSON.parse(await object.Body.transformToString()), etag: object.ETag };
  } catch (error) {
    if (whenMissing && hasStatus(error, 404)) return { data: whenMissing };
    throw error;
  }
}

/** Reads, changes and writes one file. When another write came first it starts again, so that neither gets lost. */
async function changeJson(key, change, whenMissing) {
  for (let attempt = 1; ; attempt += 1) {
    const { data, etag } = await readJson(key, whenMissing);
    const changed = change(data);
    try {
      await s3.send(new PutObjectCommand({
        Bucket: BUCKET,
        Key: key,
        Body: JSON.stringify(changed, null, 2),
        ContentType: 'application/json; charset=utf-8',
        CacheControl: 'no-store',
        ...(etag ? { IfMatch: etag } : { IfNoneMatch: '*' }),
      }));
      return changed;
    } catch (error) {
      // S3 answers 412 when the file is a newer one, and 409 when two writes meet.
      if (!hasStatus(error, 409, 412)) throw error;
      if (attempt === WRITE_ATTEMPTS) throw new HttpError(409, 'Another change came first.');
    }
  }
}

const NO_FAVORITES = { trackIds: [] };

/** There is no list to fall back on: when the storage fails, a visitor must not get every song instead. */
export const readCatalog = async () => (await readJson(CATALOG_KEY)).data;
export const readFavorites = async () => (await readJson(FAVORITES_KEY, NO_FAVORITES)).data;

/** Sets or takes back one star. A new star goes to the front, and a song that has one keeps its place. */
export const changeStar = ({ id, starred, wave }) => changeJson(FAVORITES_KEY, ({ trackIds: before, waves = {} }) => {
  const others = before.filter((other) => other !== id);
  const added = before.includes(id) ? before : [id, ...before];
  return {
    trackIds: starred ? added : others,
    waves: wave ? { ...waves, [id]: wave } : waves,
    updatedAt: new Date().toISOString(),
  };
}, NO_FAVORITES);

/** Puts a starred song in front of another one, or at the end. When one of the two has no star any more, nothing changes. */
export const moveStar = ({ id, before }) => changeJson(FAVORITES_KEY, (favorites) => {
  const trackIds = favorites.trackIds.filter((other) => other !== id);
  const place = before === null ? trackIds.length : trackIds.indexOf(before);
  if (place < 0 || trackIds.length === favorites.trackIds.length) return favorites;
  trackIds.splice(place, 0, id);
  return { ...favorites, trackIds, updatedAt: new Date().toISOString() };
}, NO_FAVORITES);

/** Adds an uploaded song. The same file sent again replaces its entry and keeps what else is known, like the cover. */
export const addTrack = (track) => changeJson(CATALOG_KEY, ({ tracks: before }) => {
  const isSame = (other) => other.s3Key === track.s3Key || other.sha256 === track.sha256;
  const tracks = newestFirst([{ ...before.find(isSame), ...track }, ...before.filter((other) => !isSame(other))]);
  return {
    generatedAt: new Date().toISOString(),
    source: 'web-upload',
    bucket: BUCKET,
    prefix: PREFIX,
    publicBaseUrl: PUBLIC_BASE_URL,
    trackCount: tracks.length,
    totalSizeBytes: tracks.reduce((sum, { sizeBytes }) => sum + Number(sizeBytes || 0), 0),
    tracks,
  };
});

// What the pages get

const uploadedAt = (track) => Date.parse(track.uploadedAt || track.modifiedAt) || 0;
const newestFirst = (tracks) => [...tracks].sort((a, b) => uploadedAt(b) - uploadedAt(a));

/** Dates, file names, SoundCloud addresses, checksums and storage keys stay on the server. */
const pageSong = (track, waves = {}) => ({
  id: track.id,
  title: track.title,
  seconds: Math.round(track.durationSeconds || 0),
  url: track.url,
  art: track.artworkUrl || null,
  wave: waves[track.id] || firstWaves[track.id] || null,
});

/** For visitors: only the starred songs, in Luke's order. */
export function starredSongs(catalog, favorites) {
  const tracks = new Map(catalog.tracks.map((track) => [track.id, track]));
  return favorites.trackIds.filter((id) => tracks.has(id)).map((id) => pageSong(tracks.get(id), favorites.waves));
}

/** For Luke: every song, the newest upload first. */
export function allSongs(catalog, favorites) {
  const starred = new Set(favorites.trackIds);
  return newestFirst(catalog.tracks)
    .map((track) => ({ ...pageSong(track, favorites.waves), starred: starred.has(track.id) }));
}

// Uploads

const cleanText = (value) => String(value ?? '').replace(/[\u0000-\u001f\u007f]+/g, '').trim();

const titleFromFilename = (fileName) => fileName
  .replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Untitled';

const slugify = (title) => title.normalize('NFKD').replace(/[^\w\s.-]/g, '').trim()
  .replace(/[\s_]+/g, '-').replace(/-+/g, '-').toLowerCase() || 'untitled';

function formatDuration(seconds) {
  const rounded = Math.round(seconds);
  return rounded ? `${Math.floor(rounded / 60)}:${String(rounded % 60).padStart(2, '0')}` : '';
}

/** Checks what the browser says about a file and makes its entry for the catalog. */
export function readUpload(input) {
  const need = (right, message) => { if (!right) throw new HttpError(400, message); };

  const fileName = cleanText(input.fileName);
  const format = FORMATS[extname(fileName).toLowerCase()];
  need(fileName, 'File name is required.');
  need(fileName.length <= MAX_FILENAME_LENGTH, 'File name is too long.');
  need(format, 'Not an MP3 or WAV.');

  const given = String(input.contentType || 'application/octet-stream').toLowerCase();
  const contentType = given === 'application/octet-stream' ? format.types[0] : given;
  need(format.types.includes(contentType), 'Not an MP3 or WAV.');

  const sizeBytes = Number(input.sizeBytes);
  need(Number.isInteger(sizeBytes) && sizeBytes > 0, 'Upload size is invalid.');
  need(sizeBytes <= MAX_UPLOAD_BYTES, 'Upload is too large.');

  const sha256 = String(input.sha256 || '').toLowerCase();
  need(/^[a-f0-9]{64}$/.test(sha256), 'Upload checksum is invalid.');

  const durationSeconds = Number(input.durationSeconds || 0);
  need(Number.isFinite(durationSeconds) && durationSeconds >= 0, 'Upload duration is invalid.');

  const id = sha256.slice(0, 16);
  const title = (cleanText(input.title) || titleFromFilename(fileName)).slice(0, MAX_TITLE_LENGTH).trim();
  const s3Key = `${PREFIX}/${slugify(title)}-${id.slice(0, 12)}.${format.extension}`;
  const now = new Date().toISOString();
  return {
    contentType,
    track: {
      id,
      title,
      fileName,
      format: format.extension,
      sizeBytes,
      uploadedAt: now,
      modifiedAt: now,
      durationSeconds,
      duration: formatDuration(durationSeconds),
      sha256,
      s3Key,
      url: `${PUBLIC_BASE_URL}/${s3Key.split('/').map(encodeURIComponent).join('/')}`,
    },
  };
}

/** An address where the browser can put this one file within the next five minutes. */
export async function signUpload({ track, contentType }) {
  const uploadUrl = await getSignedUrl(s3, new PutObjectCommand({
    Bucket: BUCKET,
    Key: track.s3Key,
    ContentType: contentType,
    ContentLength: track.sizeBytes,
    CacheControl: FOREVER,
    Metadata: {
      sha256: track.sha256,
      filename: encodeURIComponent(track.fileName),
      title: encodeURIComponent(track.title),
      durationSeconds: String(track.durationSeconds),
    },
  }), { expiresIn: 300 });
  return { uploadUrl, headers: { 'Content-Type': contentType, 'Cache-Control': FOREVER } };
}

/** The file must be there, and be the one that was signed. */
export async function checkStored(track) {
  const stored = await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: track.s3Key }));
  if (stored.ContentLength !== track.sizeBytes) throw new HttpError(400, 'Uploaded file size did not match.');
  if (!/^audio\//i.test(stored.ContentType)) throw new HttpError(400, 'Uploaded file content type must be audio.');
  if (stored.Metadata?.sha256 !== track.sha256) throw new HttpError(400, 'Uploaded file checksum metadata did not match.');
}
