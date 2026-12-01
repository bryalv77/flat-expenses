import { client } from './api/generated/client.gen';
import { API_URL, ApiError, authHeader } from './http';
import { Sentry, appLog } from './sentry';

// The one configured instance of the client generated from openapi.yaml. Importing this module is what points it at the Worker.
client.setConfig({ baseUrl: API_URL, throwOnError: true });

client.interceptors.request.use(async (request) => {
  for (const [name, value] of Object.entries(await authHeader())) request.headers.set(name, value);
  return request;
});

/** A non-2xx answer becomes an `ApiError` whose message is the server's error code, so callers compare `e.message`. */
client.interceptors.error.use((error, response, request) => {
  const method = request?.method ?? 'UNKNOWN';
  let path = request?.url ?? '';
  try {
    if (path) path = new URL(path).pathname;
  } catch {
    // Keep raw path if URL parsing fails.
  }

  if (response) {
    const code = (error as { error?: string } | null)?.error ?? `http_${response.status}`;
    const apiErr = new ApiError(response.status, code);
    if (response.status >= 500) {
      appLog.error('API request failed with server error', { method, path, status: response.status, code });
      Sentry.captureException(apiErr, { tags: { api_method: method, api_path: path, http_status: String(response.status) } });
    } else if (response.status !== 401 && response.status !== 404) {
      appLog.warn('API request returned client error', { method, path, status: response.status, code });
    }
    return apiErr;
  }

  appLog.error('API request failed with network error', {
    method,
    path,
    error: error instanceof Error ? error.message : String(error),
  });
  return error;
});
