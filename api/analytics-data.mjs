import {
  MAX_DATA_POST_BYTES,
  aggregateAnalytics,
  buildSessionDossier,
  loadAnalyticsBatches,
  purgeAnalyticsBefore,
  readBoundedJsonBody,
  requireAnalyticsAuth,
  sendAnalyticsEmpty,
  sendAnalyticsError,
  sendAnalyticsJson,
} from './_analytics-shared.mjs';

const ALLOWED_PERIODS = new Set(['24h', '7d', '30d', 'all']);
const ALLOWED_BOTS = new Set(['all', 'humans', 'bots']);

function parseQuery(request) {
  try {
    const url = new URL(request.url || '/', 'http://127.0.0.1');
    return url.searchParams;
  } catch {
    return new URLSearchParams();
  }
}

export default async function handler(request, response) {
  if (request.method === 'OPTIONS') {
    response.setHeader('Allow', 'GET, POST, OPTIONS');
    return sendAnalyticsEmpty(response, 204);
  }

  if (request.method !== 'GET' && request.method !== 'POST') {
    response.setHeader('Allow', 'GET, POST, OPTIONS');
    return sendAnalyticsJson(response, 405, { error: 'Method not allowed.' });
  }

  const auth = requireAnalyticsAuth(request);
  if (!auth.ok) {
    return sendAnalyticsJson(response, 401, { error: 'Unauthorized' });
  }

  try {
    if (request.method === 'POST') {
      const body = await readBoundedJsonBody(request, MAX_DATA_POST_BYTES);
      if (body.action === 'purge') {
        const result = await purgeAnalyticsBefore(body.beforeDays);
        return sendAnalyticsJson(response, 200, { ok: true, ...result });
      }
      return sendAnalyticsJson(response, 400, { error: 'Unknown action.' });
    }

    const params = parseQuery(request);
    const forceFresh = params.get('fresh') === '1';
    const sessionId = (params.get('session') || '').trim();

    if (sessionId) {
      let { batches } = await loadAnalyticsBatches('30d', { forceFresh });
      let dossier = buildSessionDossier(batches, sessionId);
      if (!dossier) {
        ({ batches } = await loadAnalyticsBatches('all', { forceFresh }));
        dossier = buildSessionDossier(batches, sessionId);
      }
      if (!dossier) {
        return sendAnalyticsJson(response, 404, { error: 'Session not found.' });
      }
      return sendAnalyticsJson(response, 200, dossier);
    }

    const rawPeriod = params.get('period') || '7d';
    const period = ALLOWED_PERIODS.has(rawPeriod) ? rawPeriod : '7d';
    const rawBots = params.get('bots') || 'all';
    const bots = ALLOWED_BOTS.has(rawBots) ? rawBots : 'all';
    const format = params.get('format') || '';

    const { batches, truncated } = await loadAnalyticsBatches(period, { forceFresh });

    if (format === 'export') {
      const aggregated = aggregateAnalytics(batches, { period, bots, truncated });
      response.setHeader(
        'Content-Disposition',
        `attachment; filename="yng-analytics-${period}-${new Date().toISOString().slice(0, 10)}.json"`,
      );
      return sendAnalyticsJson(response, 200, {
        exportedAt: new Date().toISOString(),
        summary: aggregated,
        rawBatches: batches,
      });
    }

    return sendAnalyticsJson(response, 200, aggregateAnalytics(batches, { period, bots, truncated }));
  } catch (error) {
    return sendAnalyticsError(response, error, 'Analytics query failed.');
  }
}
