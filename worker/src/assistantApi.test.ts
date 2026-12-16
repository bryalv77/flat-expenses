import { describe, expect, inject, it } from 'vitest';

import { createTools } from '../../mcp/src/tools';
import { createDb } from './db/client';
import { app } from './index';
import { assistantApi } from './assistantApi';

const dbUrl = inject('testDbUrl');
if (!dbUrl) throw new Error('No Postgres reachable (see worker/README.md).');
const db = createDb(dbUrl);
const store = new Map<string, Uint8Array>();
const bucket = {
  put: async (k: string, d: Uint8Array) => void store.set(k, new Uint8Array(d)),
  get: async (k: string) => (store.has(k) ? { arrayBuffer: async () => store.get(k)!.buffer } : null),
  head: async (k: string) => (store.has(k) ? { size: store.get(k)!.length } : null),
  delete: async () => undefined, list: async () => ({ objects: [], truncated: false }),
} as unknown as R2Bucket;
const env = { BUCKET: bucket, DATABASE_URL: dbUrl, BETTER_AUTH_SECRET: 'test-secret-test-secret-test-secret-00', BETTER_AUTH_URL: 'http://localhost', EMAIL_MODE: 'log' };
const run = Math.random().toString(36).slice(2, 8);

const req = async (method: string, path: string, token: string, body?: unknown) => {
  const r = await app.request(path, { method, headers: { 'content-type': 'application/json', origin: 'http://localhost', authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined }, env);
  return (await r.json()) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
};
const signUp = async (name: string) => {
  const r = await app.request('/api/auth/sign-up/email', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify({ email: `${name}-${run}@test.dev`, password: 'password123', name }) }, env);
  const token = ((await r.json()) as { token: string }).token;
  return { token, id: (await req('GET', '/api/me', token)).id as string };
};

let k = 0;
const setup = async () => {
  const admin = await signUp('admin' + ++k);
  const house = await req('POST', '/api/houses', admin.token, { name: 'Piso' });
  const cat = await req('POST', `/api/houses/${house.id}/categories`, admin.token, { name: 'Electricidad', icon: 'flash', color: '#FFAA00', amountType: 'VARIABLE', intervalUnit: 'MONTH', intervalCount: 1, anchorDate: '2026-01-01', names: { en: 'Electricity' } });
  return { admin, house, cat };
};
const readFile = async (key: string) => new Uint8Array(await (await bucket.get(key))!.arrayBuffer());

describe('assistantApi + tools on the real database', () => {
  it('an admin adds a bill with its file, and the summary sees it', async () => {
    const { admin, house, cat } = await setup();
    store.set(`users/${admin.id}/documents/d1/luz.pdf`, new Uint8Array([1, 2, 3]));
    const t = createTools(assistantApi(db, bucket, admin.id), readFile);
    const r = await t.add_bill({ category: 'electricity', amount: 45.5, period_end: '2026-10-31', file_path: `users/${admin.id}/documents/d1/luz.pdf` });
    expect(r).toMatchObject({ ok: true });
    const bills = await req('GET', `/api/houses/${house.id}/bills?from=2026-01-01&to=2026-12-31`, admin.token);
    expect(bills).toHaveLength(1);
    expect(bills[0]).toMatchObject({ categoryId: cat.id, amountCents: 4550, effectiveDate: '2026-10-31', createdBy: admin.id });
    expect(bills[0].files).toHaveLength(1);
    expect(store.has(bills[0].files[0].objectKey)).toBe(true);
    expect((await t.spending_summary({ from: '2026-01-01', to: '2026-12-31' })).data).toMatchObject({ totalCents: 4550 });
  });

  it('a roommate can read but not add', async () => {
    const { admin, house } = await setup();
    const mate = await signUp('mate' + ++k);
    const inv = await req('POST', `/api/houses/${house.id}/invites`, admin.token, { expiresAt: new Date(Date.now() + 86_400_000).toISOString(), maxUses: 1 });
    await req('POST', '/api/invites/redeem', mate.token, { code: inv.code });
    const t = createTools(assistantApi(db, bucket, mate.id), readFile);
    expect((await t.list_categories({})).ok).toBe(true);
    const r = await t.add_bill({ category: 'Electricidad', amount: 5, charge_date: '2026-11-01' });
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/admin/i);
  });

  it("never exposes another user's houses", async () => {
    const { house } = await setup();
    const stranger = await signUp('stranger' + ++k);
    const api = assistantApi(db, bucket, stranger.id);
    expect(await api.houses()).toEqual([]);
    await expect(api.categories(house.id)).rejects.toMatchObject({ status: 404 });
  });
});
