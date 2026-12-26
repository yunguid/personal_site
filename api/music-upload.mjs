import {
  addTrack,
  allSongs,
  checkStored,
  endpoint,
  HttpError,
  readFavorites,
  readJsonBody,
  readUpload,
  requireUploadKey,
  sendJson,
  signUpload,
} from './_music-shared.mjs';

/** Two steps: `sign` gives an address for the file, `complete` adds the song once the file is there. */
export default endpoint(['POST'], async (request, response) => {
  await requireUploadKey(request);
  const body = await readJsonBody(request);
  const upload = readUpload(body);

  if (body.action === 'sign') return sendJson(response, 200, await signUpload(upload));

  if (body.action === 'complete') {
    // Read the stars first. If that fails, nothing is written yet and the browser can ask again.
    const [favorites] = await Promise.all([readFavorites(), checkStored(upload.track)]);
    const catalog = await addTrack(upload.track);
    return sendJson(response, 200, allSongs(catalog, favorites).find((song) => song.id === upload.track.id));
  }

  throw new HttpError(400, 'Unknown upload action.');
});
