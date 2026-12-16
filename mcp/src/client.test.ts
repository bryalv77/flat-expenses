import { describe, expect, it, vi } from 'vitest';

import { createApi, login } from './client.js';

const json = (body: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' }, ...init });

describe('createApi', () => {
  it('sends the bearer token and reads JSON', async () => {
    const f = vi.fn(async () => json([{ id: 'h' }]));
    const api = createApi({ baseUrl: 'https://api.test/', token: 'tok', fetch: f as unknown as typeof fetch });
    expect(await api.houses()).toEqual([{ id: 'h' }]);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.test/api/houses');
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer tok');
  });

  it('builds the bills query', async () => {
    const f = vi.fn(async () => json([]));
    await createApi({ baseUrl: 'https://api.test', token: 't', fetch: f as unknown as typeof fetch }).bills('H', { from: '2026-01-01', to: '2026-02-01', categoryId: 'C' });
    expect(f.mock.calls[0]![0]).toBe('https://api.test/api/houses/H/bills?from=2026-01-01&to=2026-02-01&categoryId=C');
  });

  it('uploads raw bytes with their mime type', async () => {
    const f = vi.fn(async () => json({ key: 'k', mimeType: 'application/pdf', sizeBytes: 2 }, { status: 201 }));
    const api = createApi({ baseUrl: 'https://api.test', token: 't', fetch: f as unknown as typeof fetch });
    await api.uploadFile('H', 'houses/H/bills/B/a.pdf', new Uint8Array([1, 2]), 'application/pdf');
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.test/api/files/houses/H/bills/B/a.pdf');
    expect(init.method).toBe('PUT');
    expect(new Headers(init.headers).get('content-type')).toBe('application/pdf');
  });

  it('throws an error carrying the HTTP status', async () => {
    const api = createApi({ baseUrl: 'https://api.test', token: 't', fetch: (async () => json({ error: 'forbidden' }, { status: 403 })) as typeof fetch });
    await expect(api.houses()).rejects.toMatchObject({ status: 403 });
  });

  it('tells the user to log in again on 401', async () => {
    const api = createApi({ baseUrl: 'https://api.test', token: 't', fetch: (async () => json({ error: 'unauthorized' }, { status: 401 })) as typeof fetch });
    await expect(api.houses()).rejects.toThrow(/login/i);
  });
});

describe('login', () => {
  it('returns the session token from the set-auth-token header', async () => {
    const f = vi.fn(async () => json({ ok: true }, { headers: { 'set-auth-token': 'abc' } }));
    expect(await login({ baseUrl: 'https://api.test', email: 'a@b.c', password: 'pw', fetch: f as unknown as typeof fetch })).toBe('abc');
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.test/api/auth/sign-in/email');
    expect(new Headers(init.headers).get('origin')).toBe('costospiso://'); // Better Auth's CSRF check rejects requests without an Origin
    expect(JSON.parse(init.body as string)).toEqual({ email: 'a@b.c', password: 'pw' });
  });

  it('fails on wrong credentials', async () => {
    const f = (async () => json({ code: 'INVALID_EMAIL_OR_PASSWORD' }, { status: 401 })) as typeof fetch;
    await expect(login({ baseUrl: 'https://api.test', email: 'a', password: 'b', fetch: f })).rejects.toThrow(/invalid/i);
  });
});
