import {
  readCatalog,
  readFavorites,
  readJsonBody,
  requireFavoriteKey,
  sendError,
  sendJson,
  writeFavorites,
} from './_music-shared.mjs';

const ALLOW_METHODS = 'GET, POST, PUT, OPTIONS';

export default async function handler(request, response) {
  response.setHeader('X-Robots-Tag', 'noindex, nofollow');

  if (request.method === 'OPTIONS') {
    response.setHeader('Allow', ALLOW_METHODS);
    response.statusCode = 204;
    return response.end();
  }

  if (request.method === 'GET') {
    try {
      return sendJson(response, 200, await readFavorites());
    } catch (error) {
      return sendError(response, error, 'Favorites could not be loaded.');
    }
  }

  if (request.method !== 'POST' && request.method !== 'PUT') {
    response.setHeader('Allow', ALLOW_METHODS);
    return sendJson(response, 405, { error: 'Method not allowed.' });
  }

  const auth = requireFavoriteKey(request);
  if (!auth.ok) return sendJson(response, auth.statusCode, { error: auth.message });

  try {
    const body = await readJsonBody(request);
    if (!Array.isArray(body.trackIds) || body.trackIds.length > 5000) {
      return sendJson(response, 400, { error: 'Favorite track IDs are invalid.' });
    }
    const catalog = await readCatalog({ allowStaticFallback: false, includeEtag: false });
    const { etag } = await readFavorites({ includeEtag: true });
    return sendJson(response, 200, await writeFavorites(body.trackIds, {
      catalog,
      expectedEtag: etag,
    }));
  } catch (error) {
    return sendError(response, error, 'Favorites could not be saved.');
  }
}
