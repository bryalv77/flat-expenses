import * as Sentry from '@sentry/cloudflare';
import { Hono } from 'hono';
import { cors } from 'hono/cors';

import { createAuth } from './auth';
import { WEB_ORIGINS, devWebOrigins } from './config';
import { createDb } from './db/client';
import { filesApp } from './files';
import { housesApp } from './houses';
import { invitesApp } from './invites';
import { meApp } from './me';
import { telegramApp } from './telegram';

const DEFAULT_SENTRY_DSN = 'https://26b1b50fc0fb0cef809915c60647d6b0@o4512526793703424.ingest.de.sentry.io/4512526866841680';

export interface Env {
  DATABASE_URL: string;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
  BUCKET: R2Bucket;
  CF_VERSION_METADATA?: WorkerVersionMetadata;
  SENTRY_DSN?: string;
  SENTRY_ENVIRONMENT?: string;
  SENTRY_RELEASE?: string;
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
  EMAIL_MODE?: string;
  /** Cloudflare rate-limit binding (wrangler.jsonc `ratelimits`); absent in unit tests and `dev:local`. */
  AUTH_LIMITER?: RateLimit;
  /** Cloudflare Turnstile secret (wrangler secret put TURNSTILE_SECRET_KEY). Without it the captcha stays off. */
  TURNSTILE_SECRET_KEY?: string;
  /** Telegram assistant (all optional: without them the bot is simply off). */
  /** Workers AI binding (wrangler.jsonc `ai`); absent in unit tests and `dev:local`. */
  AI?: Ai;
  ASSISTANT_MODEL?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_BOT_USERNAME?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
}

export const app = new Hono<{ Bindings: Env }>();

// Sentry Hono middleware must be registered first to trace requests and capture unhandled errors.
app.use(Sentry.honoMiddleware(app));

// Structured request logging for API routes (skip /health noise; never log headers, tokens, or bodies).
app.use('/api/*', async (c, next) => {
  const start = Date.now();
  await next();
  const durationMs = Date.now() - start;
  const status = c.res.status;
  const attrs = {
    method: c.req.method,
    path: c.req.path,
    status,
    duration_ms: durationMs,
  };
  if (status >= 500) {
    Sentry.logger.error('API request failed', attrs);
  } else if (status >= 400 || durationMs >= 1000) {
    Sentry.logger.warn(durationMs >= 1000 ? 'Slow API request' : 'API client error', attrs);
  } else {
    Sentry.logger.info('API request completed', attrs);
  }
});

// Client-chosen ids can collide: a Postgres unique violation (23505, possibly wrapped by drizzle) is a 409, not a 500.
const isUniqueViolation = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && ((e as { code?: string }).code === '23505' || isUniqueViolation((e as { cause?: unknown }).cause));
app.onError((e, c) => {
  if (isUniqueViolation(e)) {
    Sentry.logger.warn('Database unique constraint conflict', { method: c.req.method, path: c.req.path });
    return c.json({ error: 'conflict' }, 409);
  }
  Sentry.captureException(e);
  Sentry.logger.error('Unhandled API error', {
    method: c.req.method,
    path: c.req.path,
    error: e instanceof Error ? e.message : String(e),
  });
  console.error(e);
  return c.json({ error: 'internal' }, 500);
});

// The hosted web app calls the Worker from another origin. Auth is by bearer token, but Better Auth's browser client always
// fetches with credentials: 'include', and the browser then blocks any response lacking Allow-Credentials: true (origins are allowlisted). The browser
// can only read `set-auth-token` (how sign-in hands over the session token) when it is exposed explicitly.
app.use('/api/*', (c, next) =>
  cors({
    origin: (origin) => ([...WEB_ORIGINS, ...devWebOrigins(c.env)].includes(origin) ? origin : null),
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['authorization', 'content-type', 'x-captcha-response', 'sentry-trace', 'baggage'],
    exposeHeaders: ['set-auth-token'],
    credentials: true,
    maxAge: 86_400,
  })(c, next),
);

app.get('/health', (c) => c.json({ ok: true }));

// Brute-force guard on the endpoints that take a password or send email. Better Auth's own limiter is off on Workers
// (no NODE_ENV) and cannot see the client IP, so it never applied. The IP is only a counter key here, never stored.
const CREDENTIAL_PATH = /^\/api\/auth\/(sign-in|sign-up|request-password-reset|reset-password|change-password|delete-user)(\/|$)/;
app.post('/api/auth/*', async (c, next) => {
  if (!c.env.AUTH_LIMITER || !CREDENTIAL_PATH.test(c.req.path)) return next();
  // Fail open: a limiter outage must never block sign-in.
  const success = await c.env.AUTH_LIMITER.limit({ key: c.req.header('cf-connecting-ip') ?? 'unknown' }).then((r) => r.success, () => true);
  if (success) return next();
  Sentry.logger.warn('Auth rate limit hit', { path: c.req.path });
  return c.json({ code: 'TOO_MANY_REQUESTS', message: 'Too many attempts. Try again in a minute.' }, 429, { 'Retry-After': '60' });
});

// Turnstile guards the browser app only: the native app cannot solve the widget, so it relies on AUTH_LIMITER.
// Also off when no secret is configured (tests, local dev).
const isWebOrigin = (origin: string | undefined, env: Env): boolean => !!origin && [...WEB_ORIGINS, ...devWebOrigins(env)].includes(origin);

app.on(['GET', 'POST'], '/api/auth/*', (c) => {
  const requireCaptcha = !!c.env.TURNSTILE_SECRET_KEY && isWebOrigin(c.req.header('origin'), c.env);
  return createAuth(createDb(c.env.DATABASE_URL), c.env, (p) => {
    try {
      c.executionCtx.waitUntil(p);
    } catch {
      void p; // no ExecutionContext (unit tests): just let it run
    }
  }, { requireCaptcha }).handler(c.req.raw);
});

app.route('/api/houses', housesApp);
app.route('/api/me', meApp);
app.route('/api/invites', invitesApp);
app.route('/api/files', filesApp);
app.route('/api/telegram', telegramApp);

export default Sentry.withSentry<Env>(
  (env) => {
    if (typeof process !== 'undefined' && process.env?.VITEST) return undefined;
    return {
      dsn: env?.SENTRY_DSN || DEFAULT_SENTRY_DSN,
      environment:
        env?.SENTRY_ENVIRONMENT ??
        (env?.BETTER_AUTH_URL?.includes('localhost') || env?.BETTER_AUTH_URL?.includes('127.0.0.1')
          ? 'development'
          : 'production'),
      release: env?.SENTRY_RELEASE || env?.CF_VERSION_METADATA?.id,
      // No IP addresses, request headers or user identifiers: the app and the privacy policy say diagnostics are not
      // linked to the person. Error monitoring only.
      sendDefaultPii: false,
      enableLogs: true,
      tracesSampleRate: 1.0,
      initialScope: { tags: { service: 'costos-piso-worker' } },
      integrations: [
        Sentry.consoleLoggingIntegration({ levels: ['log', 'warn', 'error'] }),
        Sentry.zodErrorsIntegration(),
      ],
    };
  },
  app,
);
