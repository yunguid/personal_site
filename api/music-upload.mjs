import {
  buildTrack,
  createUpload,
  mergeTrack,
  publicCatalog,
  readCatalog,
  readJsonBody,
  requireUploadKey,
  sendError,
  sendJson,
  validateUpload,
  verifyUploadedTrack,
  writeCatalog,
} from './_music-shared.mjs';

export default async function handler(request, response) {
  response.setHeader('X-Robots-Tag', 'noindex, nofollow');

  if (request.method === 'OPTIONS') {
    response.setHeader('Allow', 'POST, OPTIONS');
    response.statusCode = 204;
    return response.end();
  }

  if (request.method !== 'POST') {
    response.setHeader('Allow', 'POST, OPTIONS');
    return sendJson(response, 405, { error: 'Method not allowed.' });
  }

  const auth = requireUploadKey(request);
  if (!auth.ok) return sendJson(response, auth.statusCode, { error: auth.message });

  try {
    const body = await readJsonBody(request);
    const validationError = validateUpload(body);
    if (validationError) return sendJson(response, 400, { error: validationError });

    const track = buildTrack(body);

    if (body.action === 'sign') {
      const upload = await createUpload(track, body.contentType);
      return sendJson(response, 200, { ...upload, track });
    }

    if (body.action === 'complete') {
      await verifyUploadedTrack(track);
      const { catalog, etag } = await readCatalog({ allowStaticFallback: false, includeEtag: true });
      const updated = await writeCatalog(mergeTrack(catalog, track), { expectedEtag: etag });
      return sendJson(response, 200, { track, catalog: publicCatalog(updated) });
    }

    return sendJson(response, 400, { error: 'Unknown upload action.' });
  } catch (error) {
    return sendError(response, error, 'Upload failed.');
  }
}
