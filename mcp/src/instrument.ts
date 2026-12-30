import * as Sentry from '@sentry/node';

const DEFAULT_SENTRY_DSN = 'https://88b1629a983260edb1f181d5e5dbdb53@o4512526793703424.ingest.de.sentry.io/4512526839578704';

export const SENTRY_DSN = process.env.SENTRY_DSN?.trim() || DEFAULT_SENTRY_DSN;

let initialized = false;

export function initSentry() {
  if (initialized || process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID || process.env.VITEST) return;
  initialized = true;

  Sentry.init({
    dsn: SENTRY_DSN,
    environment: process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV || 'development',
    // Logs are enabled by default and PII is gated via dataCollection in @sentry/node 11.30.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
      mcp: { inputs: false, outputs: false },
    },
    tracesSampleRate: 0.2,
    initialScope: { tags: { service: 'costos-piso-mcp' } },
    integrations: [Sentry.consoleLoggingIntegration({ levels: ['warn', 'error'] })],
  });
}

initSentry();

export { Sentry };
