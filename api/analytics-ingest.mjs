import {
  MAX_INGEST_BYTES,
  readBoundedJsonBody,
  sanitizeIngestBatch,
  sendAnalyticsEmpty,
  sendAnalyticsError,
  sendAnalyticsJson,
  storeAnalyticsBatch,
  validateIngestOrigin,
} from './_analytics-shared.mjs';

export default async function handler(request, response) {
  if (request.method !== 'POST') {
    response.setHeader('Allow', 'POST');
    return sendAnalyticsJson(response, 405, { error: 'Method not allowed.' });
  }

  if (!validateIngestOrigin(request)) {
    return sendAnalyticsJson(response, 403, { error: 'Forbidden origin.' });
  }

  try {
    const body = await readBoundedJsonBody(request, MAX_INGEST_BYTES);
    const batch = sanitizeIngestBatch(body, request);
    await storeAnalyticsBatch(batch);
    return sendAnalyticsEmpty(response, 204);
  } catch (error) {
    return sendAnalyticsError(response, error, 'Could not record telemetry.');
  }
}
