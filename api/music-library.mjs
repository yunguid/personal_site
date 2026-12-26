import { allSongs, endpoint, readCatalog, readFavorites, requireViewKey, sendJson } from './_music-shared.mjs';

/** For Luke: every song. */
export default endpoint(['GET'], async (request, response) => {
  await requireViewKey(request);
  const [catalog, favorites] = await Promise.all([readCatalog(), readFavorites()]);
  sendJson(response, 200, { songs: allSongs(catalog, favorites) });
});
