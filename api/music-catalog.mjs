import { createHash } from 'node:crypto';
import { getHeader, publicCatalog, readCatalog, sendError, sendJson } from './_music-shared.mjs';

const CATALOG_CACHE_CONTROL = 'public, max-age=0, s-maxage=60, stale-while-revalidate=300';

function normalizeEtag(value) {
  return value.trim().replace(/^W\//, '');
}

function ifNoneMatchMatches(headerValue, etag) {
  if (!headerValue) return false;
  const target = normalizeEtag(etag);
  return headerValue
    .split(',')
    .map(part => part.trim())
    .some(candidate => candidate === '*' || normalizeEtag(candidate) === target);
}

export default async function handler(request, response) {
  response.setHeader('X-Robots-Tag', 'noindex, nofollow');

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.setHeader('Allow', 'GET, HEAD');
    return sendJson(response, 405, { error: 'Method not allowed.' });
  }

  try {
    const catalog = await readCatalog();
    const payload = JSON.stringify(publicCatalog(catalog));
    const etag = `"${createHash('sha256').update(payload, 'utf8').digest('hex').slice(0, 32)}"`;

    response.setHeader('Cache-Control', CATALOG_CACHE_CONTROL);
    response.setHeader('ETag', etag);

    if (ifNoneMatchMatches(getHeader(request, 'if-none-match'), etag)) {
      response.statusCode = 304;
      return response.end();
    }

    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.setHeader('Content-Length', String(Buffer.byteLength(payload, 'utf8')));
    response.statusCode = 200;

    if (request.method === 'HEAD') {
      return response.end();
    }

    return response.end(payload);
  } catch (error) {
    return sendError(response, error, 'Catalog could not be loaded.');
  }
}
