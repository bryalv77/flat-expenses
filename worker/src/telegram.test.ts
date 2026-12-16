import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, inject, it, vi } from 'vitest';

import { createDb } from './db/client';
import { telegramLinkCodes, telegramLinks } from './db/schema';
import { app } from './index';
import { createLinkCode, handleUpdate, type Ctx, type Update } from './telegram';

const dbUrl = inject('testDbUrl');
if (!dbUrl) throw new Error('No Postgres reachable (see worker/README.md).');
const db = createDb(dbUrl);
const store = new Map<string, Uint8Array>();
const bucket = {
  put: async (k: string, d: ArrayBuffer | Uint8Array) => void store.set(k, new Uint8Array(d as ArrayBuffer)),
  get: async (k: string) => (store.has(k) ? { arrayBuffer: async () => store.get(k)!.buffer, size: store.get(k)!.length } : null),
  head: async (k: string) => (store.has(k) ? { size: store.get(k)!.length } : null),
  delete: async () => undefined,
  list: async () => ({ objects: [], truncated: false }),
} as unknown as R2Bucket;
const env = { BUCKET: bucket, DATABASE_URL: dbUrl, BETTER_AUTH_SECRET: 'test-secret-test-secret-test-secret-00', BETTER_AUTH_URL: 'http://localhost', EMAIL_MODE: 'log', TELEGRAM_WEBHOOK_SECRET: 'whsec', TELEGRAM_BOT_USERNAME: 'cuota_bot' };
const run = Math.random().toString(36).slice(2, 8);
let n = 0;
const chatId = () => 900_000_000 + Math.floor(Math.random() * 1e8);

const signUp = async (name: string) => {
  const email = `${name}-${run}@test.dev`;
  const r = await app.request('/api/auth/sign-up/email', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify({ email, password: 'password123', name }) }, env);
  const token = ((await r.json()) as { token: string }).token;
  const me = (await (await app.request('/api/me', { headers: { authorization: `Bearer ${token}` } }, env)).json()) as { id: string };
  return { token, id: me.id };
};

const harness = (ask = vi.fn(async () => 'respuesta')) => {
  const sent: string[] = [];
  const telegram = {
    sendMessage: vi.fn(async (_c: number, t: string) => void sent.push(t)),
    sendTyping: vi.fn(async () => undefined),
    download: vi.fn(async () => new Uint8Array([37, 80, 68, 70])),
  };
  const ctx: Ctx = { db, bucket, telegram, ask, dailyLimit: 3 };
  const send = (chat: number, message: Record<string, unknown>, update_id = ++n + Date.now()) =>
    handleUpdate(ctx, { update_id, message: { chat: { id: chat, type: 'private' }, ...message } } as Update);
  return { ask, sent, telegram, ctx, send };
};

const linked = async (h = harness()) => {
  const u = await signUp('tg' + ++n);
  const chat = chatId();
  const { code } = await createLinkCode(db, u.id);
  await h.send(chat, { text: `/start ${code}` });
  h.sent.length = 0;
  return { ...h, u, chat };
};

describe('linking', () => {
  it('a code links the chat to the user and is single use', async () => {
    const h = harness();
    const u = await signUp('link' + ++n);
    const { code } = await createLinkCode(db, u.id);
    const chat = chatId();
    await h.send(chat, { text: `/start ${code}` });
    expect(h.sent[0]).toMatch(/✅|vinculad|linked/i);
    expect((await db.select().from(telegramLinks).where(eq(telegramLinks.chatId, String(chat))))[0]?.userId).toBe(u.id);
    await h.send(chatId(), { text: `/start ${code}` });
    expect(h.sent[1]).toMatch(/inválid|caducad|invalid|expired/i);
  });

  it('rejects an expired code', async () => {
    const h = harness();
    const u = await signUp('exp' + ++n);
    await db.insert(telegramLinkCodes).values({ code: 'EXP' + run.toUpperCase(), userId: u.id, expiresAt: new Date(Date.now() - 1000) });
    await h.send(chatId(), { text: '/start EXP' + run.toUpperCase() });
    expect(h.sent[0]).toMatch(/inválid|caducad|invalid|expired/i);
  });

  it('an unlinked chat gets instructions and never reaches the model', async () => {
    const h = harness();
    await h.send(chatId(), { text: 'hola, agrega una factura' });
    expect(h.sent[0]).toMatch(/Cuota/);
    expect(h.ask).not.toHaveBeenCalled();
  });

  it('linking again moves the user to the new chat', async () => {
    const h = harness();
    const u = await signUp('move' + ++n);
    const [a, b] = [chatId(), chatId()];
    await h.send(a, { text: `/start ${(await createLinkCode(db, u.id)).code}` });
    await h.send(b, { text: `/start ${(await createLinkCode(db, u.id)).code}` });
    const rows = await db.select().from(telegramLinks).where(eq(telegramLinks.userId, u.id));
    expect(rows.map((r) => r.chatId)).toEqual([String(b)]);
  });

  it('/unlink forgets the chat', async () => {
    const h = await linked();
    await h.send(h.chat, { text: '/unlink' });
    expect(await db.select().from(telegramLinks).where(eq(telegramLinks.chatId, String(h.chat)))).toHaveLength(0);
  });
});

describe('conversation', () => {
  it('passes the text and history to the assistant, replies, and keeps the turn', async () => {
    const h = await linked();
    await h.send(h.chat, { text: 'cuánto gastamos en luz' });
    expect(h.ask).toHaveBeenCalledWith(expect.objectContaining({ uid: h.u.id, text: 'cuánto gastamos en luz', history: [] }));
    expect(h.sent).toEqual(['respuesta']);
    await h.send(h.chat, { text: 'y en octubre?' });
    expect(h.ask).toHaveBeenLastCalledWith(expect.objectContaining({ history: [{ role: 'user', content: 'cuánto gastamos en luz' }, { role: 'assistant', content: 'respuesta' }] }));
  });

  it('stores an attached PDF privately and hands it to the assistant', async () => {
    const h = await linked();
    await h.send(h.chat, { caption: 'factura luz', document: { file_id: 'F1', file_name: 'Factura Luz.pdf', mime_type: 'application/pdf', file_size: 4 } });
    const call = (h.ask.mock.calls[0] as unknown as [{ text: string; attachment: { key: string; mime: string; bytes: Uint8Array } }])[0];
    expect(call.text).toBe('factura luz');
    expect(call.attachment.key).toMatch(new RegExp(`^users/${h.u.id}/documents/[0-9a-f-]+/Factura_Luz\\.pdf$`));
    expect(call.attachment.mime).toBe('application/pdf');
    expect(store.has(call.attachment.key)).toBe(true);
    const saved = (await db.select().from(telegramLinks).where(eq(telegramLinks.userId, h.u.id)))[0]!.history;
    expect(saved[0]!.content).toContain(call.attachment.key); // a later "it's from October" can still attach it
  });

  it('accepts a photo as an image', async () => {
    const h = await linked();
    await h.send(h.chat, { photo: [{ file_id: 'S', file_size: 10 }, { file_id: 'L', file_size: 99 }] });
    expect(h.telegram.download).toHaveBeenCalledWith('L');
    expect((h.ask.mock.calls[0] as unknown as [{ attachment: { mime: string } }])[0].attachment.mime).toBe('image/jpeg');
  });

  it('refuses unsupported or oversized files without calling the assistant', async () => {
    const h = await linked();
    await h.send(h.chat, { document: { file_id: 'Z', file_name: 'a.zip', mime_type: 'application/zip', file_size: 5 } });
    await h.send(h.chat, { document: { file_id: 'B', file_name: 'big.pdf', mime_type: 'application/pdf', file_size: 30_000_000 } });
    expect(h.ask).not.toHaveBeenCalled();
    expect(h.sent).toHaveLength(2);
  });

  it('skips an update Telegram redelivers', async () => {
    const h = await linked();
    await h.send(h.chat, { text: 'a' }, 5_000_000_000);
    await h.send(h.chat, { text: 'a' }, 5_000_000_000);
    expect(h.ask).toHaveBeenCalledTimes(1);
  });

  it('enforces the daily cap', async () => {
    const h = await linked();
    for (let i = 0; i < 5; i++) await h.send(h.chat, { text: 'x' });
    expect(h.ask).toHaveBeenCalledTimes(3);
    expect(h.sent.at(-1)).toMatch(/límite|limit/i);
  });

  it('answers with a safe message when the assistant fails', async () => {
    const h = await linked(harness(vi.fn(async () => { throw new Error('boom secret'); })));
    await h.send(h.chat, { text: 'hola' });
    expect(h.sent[0]).not.toMatch(/boom|secret/);
    expect(h.sent[0]).toMatch(/salido mal|went wrong/i);
  });

  it('ignores group chats', async () => {
    const h = harness();
    await handleUpdate(h.ctx, { update_id: 1, message: { chat: { id: -5, type: 'group' }, text: 'hola' } } as Update);
    expect(h.sent).toHaveLength(0);
  });
});

describe('HTTP', () => {
  const hook = (secret?: string) => app.request('/api/telegram/webhook', { method: 'POST', headers: { 'content-type': 'application/json', ...(secret ? { 'x-telegram-bot-api-secret-token': secret } : {}) }, body: JSON.stringify({ update_id: 1 }) }, env);
  it('rejects a webhook without the secret', async () => {
    expect((await hook()).status).toBe(401);
    expect((await hook('nope')).status).toBe(401);
  });
  it('accepts it with the secret', async () => {
    expect((await hook('whsec')).status).toBe(200);
  });

  it('the app creates a link code and reports the status', async () => {
    const u = await signUp('http' + ++n);
    const h = { authorization: `Bearer ${u.token}`, 'content-type': 'application/json' };
    expect(((await (await app.request('/api/me/telegram', { headers: h }, env)).json()) as { linked: boolean }).linked).toBe(false);
    const r = await app.request('/api/me/telegram/link', { method: 'POST', headers: h }, env);
    expect(r.status).toBe(200);
    const body = (await r.json()) as { code: string; url: string };
    expect(body.url).toBe(`https://t.me/cuota_bot?start=${body.code}`);
    const bot = harness();
    await bot.send(chatId(), { text: `/start ${body.code}` });
    expect(((await (await app.request('/api/me/telegram', { headers: h }, env)).json()) as { linked: boolean }).linked).toBe(true);
    expect((await app.request('/api/me/telegram', { method: 'DELETE', headers: h }, env)).status).toBe(204);
    expect(((await (await app.request('/api/me/telegram', { headers: h }, env)).json()) as { linked: boolean }).linked).toBe(false);
  });

  it('link codes need a session', async () => {
    expect((await app.request('/api/me/telegram/link', { method: 'POST' }, env)).status).toBe(401);
  });
});
