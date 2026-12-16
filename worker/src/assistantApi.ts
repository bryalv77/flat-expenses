import { and, asc, desc, eq, gte, lte } from 'drizzle-orm';

import { zCreateBillBody } from '../../src/lib/api/generated/zod.gen';
import { parseFileKey } from '../../src/lib/fileKeys';
import type { Api } from '../../mcp/src/tools';
import { MAX_LIST } from './config';
import type { Db } from './db/client';
import { billFiles, bills, categories, houses, members } from './db/schema';
import { membership } from './middleware';

const httpError = (status: number, message: string) => Object.assign(new Error(message), { status });

/**
 * The tools' view of the API, backed directly by the database and acting as `uid`. It enforces what the HTTP routes do:
 * members read their own houses only, writes need the ADMIN role, files must live under the house's bills prefix.
 */
export const assistantApi = (db: Db, bucket: R2Bucket, uid: string): Api => {
  const need = async (houseId: string, admin: boolean) => {
    const m = await membership(db, houseId, uid);
    if (!m) throw httpError(404, 'House not found.');
    if (admin && m.role !== 'ADMIN') throw httpError(403, 'forbidden');
  };
  return {
    houses: async () =>
      (await db.select({ id: houses.id, name: houses.name, role: members.role }).from(members).innerJoin(houses, eq(houses.id, members.houseId))
        .where(and(eq(members.userId, uid), eq(members.status, 'ACTIVE')))),

    categories: async (h) => {
      await need(h, false);
      return db.select({ id: categories.id, name: categories.name, names: categories.names }).from(categories)
        .where(and(eq(categories.houseId, h), eq(categories.isActive, true))).orderBy(asc(categories.sortOrder));
    },

    members: async (h) => {
      await need(h, false);
      return (await db.select().from(members).where(eq(members.houseId, h)).orderBy(asc(members.joinedAt)))
        .map((m) => ({ userId: m.userId, displayName: m.displayName, role: m.role, status: m.status, joinedAt: m.joinedAt.toISOString() }));
    },

    bills: async (h, q) => {
      await need(h, false);
      return db.select({ id: bills.id, categoryId: bills.categoryId, amountCents: bills.amountCents, effectiveDate: bills.effectiveDate }).from(bills)
        .where(and(eq(bills.houseId, h), gte(bills.effectiveDate, q.from), lte(bills.effectiveDate, q.to), q.categoryId ? eq(bills.categoryId, q.categoryId) : undefined))
        .orderBy(desc(bills.effectiveDate)).limit(MAX_LIST);
    },

    uploadFile: async (h, key, bytes, mime) => {
      await need(h, true);
      const p = parseFileKey(key);
      if (p?.kind !== 'bill' || p.owner !== h) throw httpError(400, 'Bad file key.');
      await bucket.put(key, bytes, { httpMetadata: { contentType: mime } });
      return { key, mimeType: mime, sizeBytes: bytes.length };
    },

    createBill: async (h, body) => {
      await need(h, true);
      const parsed = zCreateBillBody.strict().safeParse(body);
      if (!parsed.success) throw httpError(400, `Invalid bill: ${parsed.error.issues[0]?.message ?? ''}`);
      const { files = [], ...fields } = parsed.data;
      const cat = await db.select({ id: categories.id }).from(categories).where(and(eq(categories.houseId, h), eq(categories.id, fields.categoryId))).limit(1);
      if (!cat.length) throw httpError(400, 'Category not in this house.');
      for (const f of files) {
        const p = parseFileKey(f.objectKey);
        if (p?.kind !== 'bill' || p.owner !== h || (await bucket.head(f.objectKey))?.size !== f.sizeBytes) throw httpError(400, 'Bad attachment.');
      }
      const [row] = await db.insert(bills).values({ ...fields, houseId: h, createdBy: uid }).returning();
      try {
        if (files.length) await db.insert(billFiles).values(files.map((f, position) => ({ ...f, billId: row!.id, position })));
      } catch (e) {
        await db.delete(bills).where(eq(bills.id, row!.id)); // no half-created bill (neon-http has no transactions)
        throw e;
      }
      return row;
    },
  };
};
