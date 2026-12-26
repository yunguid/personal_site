import {
  changeStar,
  endpoint,
  HttpError,
  moveStar,
  readCatalog,
  readJsonBody,
  requireViewKey,
  sendJson,
  starredSongs,
} from './_music-shared.mjs';

// 360 bytes are exactly 480 letters of base64.
const isWave = (wave) => typeof wave === 'string' && /^[A-Za-z0-9+/]{480}$/.test(wave);

/** Changes one star, or its place in the list. Answers the new public list, because the CDN can hold the old one for a minute. */
export default endpoint(['PUT'], async (request, response) => {
  await requireViewKey(request);
  const { id, starred, wave, before } = await readJsonBody(request);
  const isMove = before === null || typeof before === 'string';
  if (typeof id !== 'string' || isMove === (typeof starred === 'boolean')) throw new HttpError(400, 'Expected id and starred, or id and before.');
  if (wave !== undefined && !isWave(wave)) throw new HttpError(400, 'A wave has 360 bytes in base64.');

  const catalog = await readCatalog();
  if (!catalog.tracks.some((track) => track.id === id)) throw new HttpError(404, 'No such song.');
  const favorites = await (isMove ? moveStar({ id, before }) : changeStar({ id, starred, wave }));
  sendJson(response, 200, { songs: starredSongs(catalog, favorites) });
});
