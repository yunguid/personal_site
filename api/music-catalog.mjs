import { createHash } from 'node:crypto';
import { endpoint, getHeader, readCatalog, readFavorites, starredSongs } from './_music-shared.mjs';

// When the storage fails, the CDN goes on with the last good answer for a day.
const CACHE_CONTROL = 'public, max-age=0, s-maxage=60, stale-while-revalidate=300, stale-if-error=86400';

const withoutWeakMark = (etag) => etag.trim().replace(/^W\//, '');

/** For everyone: the starred songs and nothing about the others. */
export default endpoint(['GET', 'HEAD'], async (request, response) => {
  const [catalog, favorites] = await Promise.all([readCatalog(), readFavorites()]);
  const payload = JSON.stringify({ songs: starredSongs(catalog, favorites) });
  const etag = `"${createHash('sha256').update(payload, 'utf8').digest('hex').slice(0, 32)}"`;
  const known = getHeader(request, 'if-none-match').split(',').map(withoutWeakMark);

  response.setHeader('Cache-Control', CACHE_CONTROL);
  response.setHeader('ETag', etag);
  if (known.includes(etag) || known.includes('*')) {
    response.statusCode = 304;
    return response.end();
  }

  response.statusCode = 200;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Content-Length', String(Buffer.byteLength(payload, 'utf8')));
  return response.end(request.method === 'HEAD' ? undefined : payload);
});
