import { expect, it } from 'vitest';

import { app } from './index';

it('GET /health', async () => {
  const res = await app.request('/health');
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true });
});

const env = { DATABASE_URL: 'postgres://u:p@localhost/db', BETTER_AUTH_SECRET: 'x'.repeat(32), BETTER_AUTH_URL: 'http://localhost' };

it.each(['/api/houses', '/api/me', '/api/me/documents', '/api/houses/x/members', '/api/houses/x/invites', '/api/houses/x/categories', '/api/houses/x/bills', '/api/houses/x/payments'])('%s requires a session', async (path) => {
  expect((await app.request(path, {}, env)).status).toBe(401);
});

it('rate-limits credential endpoints per client IP, before Better Auth runs', async () => {
  const keys: string[] = [];
  const blocked = { ...env, AUTH_LIMITER: { limit: async ({ key }: { key: string }) => (keys.push(key), { success: false }) } };
  const signIn = await app.request('/api/auth/sign-in/email', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.7', 'content-type': 'application/json' }, body: '{}' }, blocked);
  expect(signIn.status).toBe(429);
  expect(signIn.headers.get('retry-after')).toBe('60');
  expect(await signIn.json()).toMatchObject({ code: 'TOO_MANY_REQUESTS' });
  expect((await app.request('/api/auth/request-password-reset', { method: 'POST', body: '{}' }, blocked)).status).toBe(429);
  expect(keys).toEqual(['203.0.113.7', 'unknown']);

  // Not a credential endpoint: never counted (it reaches Better Auth, which fails here without a database).
  await Promise.resolve(app.request('/api/auth/sign-out', { method: 'POST', body: '{}' }, blocked)).catch(() => undefined);
  expect(keys).toHaveLength(2);
});

it('lets the request through when the limiter itself fails', async () => {
  const broken = { ...env, AUTH_LIMITER: { limit: async () => { throw new Error('limiter down'); } } };
  const res = await Promise.resolve(app.request('/api/auth/sign-in/email', { method: 'POST', body: '{}' }, broken)).catch(() => null);
  expect(res?.status).not.toBe(429);
});
