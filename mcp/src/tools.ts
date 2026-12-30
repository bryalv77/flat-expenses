import * as Sentry from '@sentry/node';
import { z } from 'zod';

export interface House { id: string; name: string; role: string }
export interface Category { id: string; name: string; names?: Record<string, string> | null }
export interface Member { userId: string; displayName: string | null; role: string; status: string; joinedAt: string }
export interface Bill { id: string; categoryId: string; amountCents: number; effectiveDate: string }
export interface BillBody {
  id: string; categoryId: string; amountCents: number;
  chargeDate?: string; periodStartDate?: string; periodEndDate?: string; notes?: string;
  files?: { objectKey: string; fileName: string; mimeType: string; sizeBytes: number }[];
}

/** What the tools need from the Cuota API; `client.ts` implements it over HTTP. */
export interface Api {
  houses(): Promise<House[]>;
  categories(houseId: string): Promise<Category[]>;
  members(houseId: string): Promise<Member[]>;
  bills(houseId: string, q: { from: string; to: string; categoryId?: string }): Promise<Bill[]>;
  uploadFile(houseId: string, key: string, bytes: Uint8Array, mime: string): Promise<{ key: string; mimeType: string; sizeBytes: number }>;
  createBill(houseId: string, body: BillBody): Promise<unknown>;
}

export interface Result { ok: boolean; message?: string; data?: any } // eslint-disable-line @typescript-eslint/no-explicit-any
const fail = (message: string): Result => ({ ok: false, message });

const date = z.iso.date();
const house = z.string().optional().describe('House name or id. Optional when the user has only one house.');
export const schemas = {
  list_houses: {},
  list_categories: { house },
  list_members: { house },
  list_bills: { house, from: date, to: date, category: z.string().optional() },
  spending_summary: {
    house,
    from: date.optional().describe('Start date. Required unless since_member is given.'),
    to: date.optional().describe('End date, defaults to today.'),
    category: z.string().optional().describe('Category name, e.g. "Electricity". Omit for all categories.'),
    since_member: z.string().optional().describe('Start from the day this member joined the house (e.g. "since my new roommates arrived").'),
  },
  add_bill: {
    house,
    category: z.string().describe('Category name, e.g. "Electricity". If unsure, call list_categories or ask the user.'),
    amount: z.number().describe('Total amount in the house currency, with decimals (45.50).'),
    charge_date: date.optional().describe('Date the bill was charged.'),
    period_start: date.optional().describe('First day of the period the bill covers.'),
    period_end: date.optional().describe('Last day of the period the bill covers.'),
    notes: z.string().max(1000).optional(),
    file_path: z.string().optional().describe('Absolute path of the PDF or image of the bill on this computer.'),
    force: z.boolean().optional().describe('Add even if a bill with the same category, amount and date already exists.'),
  },
};

const FILE_TYPES: Record<string, string> = { '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };

// Same rules as src/lib/fileKeys.ts sanitizeFileName (the Worker validates keys against them); duplicated because this package is standalone.
// Plain string helpers (no node:path) so the Worker can import this file too.
const basename = (p: string) => p.split(/[\\/]/).pop() ?? '';
const extname = (p: string) => { const b = basename(p); const i = b.lastIndexOf('.'); return i > 0 ? b.slice(i) : ''; };
const safeName = (name: string) => {
  const base = basename(name).normalize('NFKD').replace(/[̀-ͯ]/g, '');
  const ext = extname(base).slice(1).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8);
  const stem = base.slice(0, base.length - (extname(base).length)).replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[._]+|_+$/g, '').slice(0, 80) || 'file';
  return ext ? `${stem}.${ext}` : stem;
};
const norm = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const today = () => new Date().toISOString().slice(0, 10);

type Args<K extends keyof typeof schemas> = z.infer<z.ZodObject<(typeof schemas)[K]>>;

export const createTools = (api: Api, readFile: (path: string) => Promise<Uint8Array>) => {
  const pickHouse = async (name?: string): Promise<House | string> => {
    const hs = await api.houses();
    const list = hs.map((h) => h.name).join(', ');
    if (!hs.length) return 'The user has no houses yet.';
    if (!name) return hs.length === 1 ? hs[0]! : `Several houses: ${list}. Ask which one.`;
    const q = norm(name);
    const hit = hs.find((h) => h.id === name) ?? hs.find((h) => norm(h.name) === q) ?? hs.filter((h) => norm(h.name).includes(q))[0];
    return hit ?? `No house matches "${name}". Houses: ${list}.`;
  };
  const pickCategory = (cats: Category[], name: string): Category | string => {
    const q = norm(name);
    const labels = (c: Category) => [c.name, ...Object.values(c.names ?? {})].map(norm);
    const hit = cats.find((c) => labels(c).includes(q)) ?? cats.find((c) => labels(c).some((l) => l.includes(q)));
    return hit ?? `No category matches "${name}". Categories: ${cats.map((c) => c.name).join(', ')}. Ask the user which one, or call list_categories.`;
  };
  const withHouse = async (name: string | undefined, run: (h: House) => Promise<Result>): Promise<Result> => {
    const h = await pickHouse(name);
    return typeof h === 'string' ? fail(h) : run(h);
  };
  const guarded = async (run: () => Promise<Result>): Promise<Result> => {
    try {
      return await run();
    } catch (e) {
      Sentry.captureException(e);
      Sentry.logger.warn('MCP tool execution failed', { error: e instanceof Error ? e.message : String(e) });
      const status = (e as { status?: number }).status;
      if (status === 403) return fail('Only house admins can add bills. This user is a regular member.');
      return fail(e instanceof Error ? e.message : String(e));
    }
  };

  return {
    list_houses: async (): Promise<Result> => guarded(async () => ({ ok: true, data: (await api.houses()).map((h) => ({ id: h.id, name: h.name, role: h.role })) })),

    list_categories: async (a: Args<'list_categories'>) =>
      guarded(() => withHouse(a.house, async (h) => ({ ok: true, data: (await api.categories(h.id)).map((c) => ({ name: c.name, names: c.names ?? undefined })) }))),

    list_members: async (a: Args<'list_members'>) =>
      guarded(() => withHouse(a.house, async (h) => ({
        ok: true,
        data: (await api.members(h.id)).filter((m) => m.status === 'ACTIVE').map((m) => ({ name: m.displayName, role: m.role, joined: m.joinedAt.slice(0, 10) })),
      }))),

    list_bills: async (a: Args<'list_bills'>) =>
      guarded(() => withHouse(a.house, async (h) => {
        const cats = await api.categories(h.id);
        let categoryId: string | undefined;
        if (a.category) {
          const c = pickCategory(cats, a.category);
          if (typeof c === 'string') return fail(c);
          categoryId = c.id;
        }
        const names = new Map(cats.map((c) => [c.id, c.name]));
        const rows = await api.bills(h.id, { from: a.from, to: a.to, categoryId });
        return { ok: true, data: rows.map((b) => ({ category: names.get(b.categoryId) ?? b.categoryId, amount: b.amountCents / 100, date: b.effectiveDate })) };
      })),

    spending_summary: async (a: Args<'spending_summary'>) =>
      guarded(() => withHouse(a.house, async (h) => {
        let from = a.from;
        if (a.since_member) {
          const q = norm(a.since_member);
          const m = (await api.members(h.id)).find((x) => norm(x.displayName ?? '').includes(q));
          if (!m) return fail(`No member matches "${a.since_member}".`);
          from = m.joinedAt.slice(0, 10);
        }
        if (!from) return fail('Give "from" (a start date) or "since_member".');
        const cats = await api.categories(h.id);
        let categoryId: string | undefined;
        if (a.category) {
          const c = pickCategory(cats, a.category);
          if (typeof c === 'string') return fail(c);
          categoryId = c.id;
        }
        const rows = await api.bills(h.id, { from, to: a.to ?? today(), categoryId });
        const names = new Map(cats.map((c) => [c.id, c.name]));
        const byCat = new Map<string, { totalCents: number; count: number }>();
        const byMonth = new Map<string, number>();
        for (const b of rows) {
          const c = byCat.get(b.categoryId) ?? { totalCents: 0, count: 0 };
          byCat.set(b.categoryId, { totalCents: c.totalCents + b.amountCents, count: c.count + 1 });
          const m = b.effectiveDate.slice(0, 7);
          byMonth.set(m, (byMonth.get(m) ?? 0) + b.amountCents);
        }
        const totalCents = rows.reduce((s, b) => s + b.amountCents, 0);
        return {
          ok: true,
          data: {
            from, to: a.to ?? today(), totalCents, total: totalCents / 100, count: rows.length,
            byCategory: [...byCat].map(([id, v]) => ({ category: names.get(id) ?? id, ...v, total: v.totalCents / 100 })).sort((x, y) => y.totalCents - x.totalCents),
            byMonth: [...byMonth].sort(([x], [y]) => x.localeCompare(y)).map(([month, totalCents]) => ({ month, totalCents, total: totalCents / 100 })),
          },
        };
      })),

    add_bill: async (a: Args<'add_bill'>) =>
      guarded(() => withHouse(a.house, async (h) => {
        const amountCents = Math.round(a.amount * 100);
        if (!(amountCents >= 1 && amountCents <= 9_999_999)) return fail('The amount must be positive and below 99,999.99.');
        const effective = a.charge_date ?? a.period_end;
        if (!effective) return fail('Ask the user for a date: charge_date (when it was charged) or period_end (last day it covers).');
        let mime: string | undefined;
        if (a.file_path) {
          mime = FILE_TYPES[extname(a.file_path).toLowerCase()];
          if (!mime) return fail('Only PDF, PNG, JPG or WEBP files can be attached.');
        }
        const c = pickCategory(await api.categories(h.id), a.category);
        if (typeof c === 'string') return fail(c);
        if (!a.force) {
          const same = (await api.bills(h.id, { from: effective, to: effective, categoryId: c.id }))
            .some((b) => b.categoryId === c.id && b.amountCents === amountCents && b.effectiveDate === effective);
          if (same) return fail(`Probable duplicate: ${c.name} ${a.amount} on ${effective} already exists. Ask the user; call again with force=true to add it anyway.`);
        }
        const id = crypto.randomUUID();
        const body: BillBody = { id, categoryId: c.id, amountCents, chargeDate: a.charge_date, periodStartDate: a.period_start, periodEndDate: a.period_end, notes: a.notes };
        if (a.file_path && mime) {
          const bytes = await readFile(a.file_path);
          const fileName = safeName(a.file_path);
          const up = await api.uploadFile(h.id, `houses/${h.id}/bills/${id}/${fileName}`, bytes, mime);
          body.files = [{ objectKey: up.key, fileName, mimeType: mime, sizeBytes: up.sizeBytes }];
        }
        await api.createBill(h.id, body);
        return { ok: true, data: { added: true, house: h.name, category: c.name, amount: a.amount, date: effective, attached: !!body.files } };
      })),
  };
};
