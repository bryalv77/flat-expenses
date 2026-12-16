import { describe, expect, it, vi } from 'vitest';

import { createTools, type Api } from './tools.js';

const H1 = '11111111-1111-4111-8111-111111111111';
const H2 = '22222222-2222-4222-8222-222222222222';
const ELEC = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PHONE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const bill = (o: Record<string, unknown>) => ({ id: crypto.randomUUID(), categoryId: ELEC, amountCents: 1000, effectiveDate: '2026-11-05', ...o });

const makeApi = (o: Partial<Api> = {}): Api => ({
  houses: async () => [{ id: H1, name: 'Piso', role: 'ADMIN' }],
  categories: async () => [
    { id: ELEC, name: 'Electricidad', names: { en: 'Electricity' } },
    { id: PHONE, name: 'Teléfono', names: null },
  ],
  members: async () => [{ userId: 'u1', displayName: 'Ana', role: 'ADMIN', status: 'ACTIVE', joinedAt: '2026-01-01T00:00:00.000Z' }],
  bills: async () => [],
  uploadFile: async (_h, key, bytes, mime) => ({ key, mimeType: mime, sizeBytes: bytes.length }),
  createBill: async (_h, body) => ({ ...body, id: body.id }),
  ...o,
});
const pdf = async () => new Uint8Array([1, 2, 3]);

describe('add_bill', () => {
  it('uploads the PDF under the bill folder and creates the bill in cents', async () => {
    const upload = vi.fn(makeApi().uploadFile);
    const create = vi.fn(makeApi().createBill);
    const t = createTools(makeApi({ uploadFile: upload, createBill: create }), pdf);
    const r = await t.add_bill({ category: 'electricity', amount: 45.5, period_start: '2026-10-01', period_end: '2026-10-31', file_path: '/x/Factura Luz.pdf' });
    expect(r.ok).toBe(true);
    const body = create.mock.calls[0]![1];
    expect(upload.mock.calls[0]![1]).toBe(`houses/${H1}/bills/${body.id}/Factura_Luz.pdf`);
    expect(body).toMatchObject({
      categoryId: ELEC, amountCents: 4550, periodStartDate: '2026-10-01', periodEndDate: '2026-10-31',
      files: [{ objectKey: upload.mock.calls[0]![1], fileName: 'Factura_Luz.pdf', mimeType: 'application/pdf', sizeBytes: 3 }],
    });
  });

  it('works without a file', async () => {
    const create = vi.fn(makeApi().createBill);
    const r = await createTools(makeApi({ createBill: create }), pdf).add_bill({ category: 'Teléfono', amount: 10, charge_date: '2026-11-02' });
    expect(r.ok).toBe(true);
    expect(create.mock.calls[0]![1].files).toBeUndefined();
  });

  it('rounds floating point amounts to the cent', async () => {
    const create = vi.fn(makeApi().createBill);
    await createTools(makeApi({ createBill: create }), pdf).add_bill({ category: 'Teléfono', amount: 19.99, charge_date: '2026-11-02' });
    expect(create.mock.calls[0]![1].amountCents).toBe(1999);
  });

  it('asks which category when the name matches none, listing the options', async () => {
    const r = await createTools(makeApi(), pdf).add_bill({ category: 'Gas', amount: 5, charge_date: '2026-11-02' });
    expect(r).toMatchObject({ ok: false });
    expect(r.message).toMatch(/Electricidad/);
    expect(r.message).toMatch(/Teléfono/);
  });

  it('asks for a house when the user has several and none is given', async () => {
    const api = makeApi({ houses: async () => [{ id: H1, name: 'Piso', role: 'ADMIN' }, { id: H2, name: 'Casa playa', role: 'ADMIN' }] });
    const t = createTools(api, pdf);
    expect((await t.add_bill({ category: 'Teléfono', amount: 5, charge_date: '2026-11-02' })).message).toMatch(/Piso.*Casa playa/s);
    expect((await t.add_bill({ house: 'playa', category: 'Teléfono', amount: 5, charge_date: '2026-11-02' })).ok).toBe(true);
  });

  it('needs at least one date', async () => {
    const r = await createTools(makeApi(), pdf).add_bill({ category: 'Teléfono', amount: 5 });
    expect(r).toMatchObject({ ok: false });
    expect(r.message).toMatch(/date/i);
  });

  it('rejects non positive amounts and unsupported file types without calling the API', async () => {
    const create = vi.fn(makeApi().createBill);
    const t = createTools(makeApi({ createBill: create }), pdf);
    expect((await t.add_bill({ category: 'Teléfono', amount: 0, charge_date: '2026-11-02' })).ok).toBe(false);
    expect((await t.add_bill({ category: 'Teléfono', amount: 5, charge_date: '2026-11-02', file_path: '/x/a.txt' })).ok).toBe(false);
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses a probable duplicate unless forced', async () => {
    const create = vi.fn(makeApi().createBill);
    const api = makeApi({ createBill: create, bills: async () => [bill({ amountCents: 4550, effectiveDate: '2026-11-05' })] });
    const t = createTools(api, pdf);
    const args = { category: 'Electricidad', amount: 45.5, charge_date: '2026-11-05' };
    const r = await t.add_bill(args);
    expect(r).toMatchObject({ ok: false });
    expect(r.message).toMatch(/duplicate/i);
    expect(create).not.toHaveBeenCalled();
    expect((await t.add_bill({ ...args, force: true })).ok).toBe(true);
  });

  it('surfaces a read-only member as a clear message', async () => {
    const api = makeApi({ createBill: async () => { throw Object.assign(new Error('forbidden'), { status: 403 }); } });
    const r = await createTools(api, pdf).add_bill({ category: 'Teléfono', amount: 5, charge_date: '2026-11-02' });
    expect(r.message).toMatch(/admin/i);
  });
});

describe('spending_summary', () => {
  it('totals, groups by category and month', async () => {
    const bills = [
      bill({ amountCents: 1000, effectiveDate: '2026-10-05' }),
      bill({ amountCents: 2000, effectiveDate: '2026-11-05' }),
      bill({ categoryId: PHONE, amountCents: 500, effectiveDate: '2026-11-10' }),
    ];
    const bs = vi.fn(async () => bills);
    const r = await createTools(makeApi({ bills: bs }), pdf).spending_summary({ from: '2026-10-01', to: '2026-11-30' });
    expect(bs).toHaveBeenCalledWith(H1, { from: '2026-10-01', to: '2026-11-30', categoryId: undefined });
    expect(r.data).toMatchObject({
      totalCents: 3500, total: 35, count: 3,
      byCategory: [{ category: 'Electricidad', totalCents: 3000, count: 2 }, { category: 'Teléfono', totalCents: 500, count: 1 }],
      byMonth: [{ month: '2026-10', totalCents: 1000 }, { month: '2026-11', totalCents: 2500 }],
    });
  });

  it('filters by category name', async () => {
    const bs = vi.fn(async () => []);
    await createTools(makeApi({ bills: bs }), pdf).spending_summary({ from: '2026-01-01', to: '2026-12-31', category: 'electricity' });
    expect(bs).toHaveBeenCalledWith(H1, expect.objectContaining({ categoryId: ELEC }));
  });

  it('can start from the day a member joined', async () => {
    const bs = vi.fn(async () => []);
    const api = makeApi({ bills: bs, members: async () => [{ userId: 'u2', displayName: 'Luis', role: 'ROOMMATE', status: 'ACTIVE', joinedAt: '2026-09-15T10:00:00.000Z' }] });
    await createTools(api, pdf).spending_summary({ to: '2026-12-31', since_member: 'luis' });
    expect(bs).toHaveBeenCalledWith(H1, expect.objectContaining({ from: '2026-09-15' }));
  });

  it('requires from, or since_member', async () => {
    expect((await createTools(makeApi(), pdf).spending_summary({ to: '2026-12-31' })).ok).toBe(false);
  });
});

describe('listings', () => {
  it('list_bills names the category and formats money', async () => {
    const r = await createTools(makeApi({ bills: async () => [bill({ amountCents: 1234 })] }), pdf).list_bills({ from: '2026-01-01', to: '2026-12-31' });
    expect(r.data).toEqual([expect.objectContaining({ category: 'Electricidad', amount: 12.34, date: '2026-11-05' })]);
  });

  it('list_members hides emails and removed members', async () => {
    const api = makeApi({ members: async () => [
      { userId: 'u1', displayName: 'Ana', role: 'ADMIN', status: 'ACTIVE', joinedAt: '2026-01-01T00:00:00.000Z', email: 'a@x.com' },
      { userId: 'u2', displayName: 'Bob', role: 'ROOMMATE', status: 'REMOVED', joinedAt: '2026-01-01T00:00:00.000Z' },
    ] });
    const r = await createTools(api, pdf).list_members({});
    expect(r.data).toEqual([{ name: 'Ana', role: 'ADMIN', joined: '2026-01-01' }]);
  });
});
