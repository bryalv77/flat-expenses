import * as Sentry from '@sentry/cloudflare';
import { and, eq, gt, or } from 'drizzle-orm';
import { Hono } from 'hono';

import { parseFileKey, sanitizeFileName } from '../../src/lib/fileKeys';
import { MAX_FILE_BYTES } from './config';
import { attachmentNote, createAsk, type Ask } from './assistant';
import { INVITE_ALPHABET } from './config';
import { createDb, type Db } from './db/client';
import { telegramLinkCodes, telegramLinks, user } from './db/schema';
import type { Env } from './index';

export interface Update {
  update_id: number;
  message?: {
    chat: { id: number; type: string };
    from?: { language_code?: string };
    text?: string;
    caption?: string;
    document?: { file_id: string; file_name?: string; mime_type?: string; file_size?: number };
    photo?: { file_id: string; file_size?: number }[];
  };
}
export interface TelegramApi {
  sendMessage(chatId: number, text: string): Promise<void>;
  sendTyping(chatId: number): Promise<void>;
  download(fileId: string): Promise<Uint8Array>;
}
export interface Ctx { db: Db; bucket: R2Bucket; telegram: TelegramApi; ask: Ask; dailyLimit?: number }

const CODE_TTL_MS = 10 * 60 * 1000;
const HISTORY_TURNS = 20;
const DAILY_LIMIT = 50;
const ATTACH_MIMES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];

export async function createLinkCode(db: Db, uid: string) {
  const code = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => INVITE_ALPHABET[b % INVITE_ALPHABET.length]).join('');
  const expiresAt = new Date(Date.now() + CODE_TTL_MS);
  await db.insert(telegramLinkCodes).values({ code, userId: uid, expiresAt });
  return { code, expiresAt };
}

const T = {
  es: {
    howTo: 'Hola, soy el asistente de Cuota. Para usarme, abre la app → Perfil → Conectar Telegram y pulsa el enlace que te dará.',
    linked: (n: string) => `✅ Listo, ${n}. Mándame el PDF o la foto de una factura, o pregúntame cuánto habéis gastado.`,
    badCode: 'Ese código no es válido o ha caducado. Genera uno nuevo en la app.',
    already: 'Ya estás vinculado. Mándame una factura o una pregunta.',
    unlinked: 'Desvinculado. Puedes volver a conectarte desde la app.',
    unsupported: 'Solo puedo leer PDF o imágenes (PNG, JPG, WEBP).',
    tooBig: 'Ese archivo pesa más de 10 MB.',
    limit: 'Has llegado al límite diario de mensajes. Vuelve mañana.',
    error: 'Algo ha salido mal. Inténtalo de nuevo en un momento.',
  },
  en: {
    howTo: 'Hi, I am the Cuota assistant. To use me, open the app → Profile → Connect Telegram and tap the link it gives you.',
    linked: (n: string) => `✅ Done, ${n}. Send me a bill as PDF or photo, or ask how much you have spent.`,
    badCode: 'That code is invalid or has expired. Create a new one in the app.',
    already: 'You are already linked. Send me a bill or a question.',
    unlinked: 'Unlinked. You can connect again from the app.',
    unsupported: 'I can only read PDF or images (PNG, JPG, WEBP).',
    tooBig: 'That file is larger than 10 MB.',
    limit: 'You reached the daily message limit. Come back tomorrow.',
    error: 'Something went wrong. Please try again in a moment.',
  },
};

export async function handleUpdate(ctx: Ctx, update: Update): Promise<void> {
  const msg = update.message;
  if (!msg || msg.chat.type !== 'private') return;
  const { db, telegram } = ctx;
  const chat = msg.chat.id;
  const chatKey = String(chat);
  const text = (msg.text ?? msg.caption ?? '').trim();
  const reply = (s: string) => telegram.sendMessage(chat, s);
  let t = T[(msg.from?.language_code ?? 'es').startsWith('en') ? 'en' : 'es'];

  const start = /^\/start(?:@\w+)?(?:\s+(\S+))?$/.exec(text);
  if (start?.[1]) {
    // Single use: the delete only returns a row for the one request that consumes a valid code.
    const [row] = await db.delete(telegramLinkCodes).where(and(eq(telegramLinkCodes.code, start[1].toUpperCase()), gt(telegramLinkCodes.expiresAt, new Date()))).returning();
    if (!row) return reply(t.badCode);
    await db.delete(telegramLinks).where(or(eq(telegramLinks.userId, row.userId), eq(telegramLinks.chatId, chatKey)));
    await db.insert(telegramLinks).values({ chatId: chatKey, userId: row.userId });
    const [u] = await db.select({ name: user.name }).from(user).where(eq(user.id, row.userId));
    return reply(t.linked(u?.name ?? ''));
  }

  const [link] = await db.select().from(telegramLinks).where(eq(telegramLinks.chatId, chatKey));
  if (!link) return reply(t.howTo);
  if (update.update_id <= link.lastUpdateId) return; // Telegram redelivered an update we already took
  await db.update(telegramLinks).set({ lastUpdateId: update.update_id }).where(eq(telegramLinks.chatId, chatKey));

  const [u] = await db.select({ name: user.name, locale: user.locale }).from(user).where(eq(user.id, link.userId));
  t = T[u?.locale === 'en' ? 'en' : (msg.from?.language_code ?? 'es').startsWith('en') ? 'en' : 'es'];
  if (text === '/unlink') {
    await db.delete(telegramLinks).where(eq(telegramLinks.chatId, chatKey));
    return reply(t.unlinked);
  }
  if (start) return reply(t.already);

  const today = new Date().toISOString().slice(0, 10);
  const used = link.usageDay === today ? link.usageCount : 0;
  if (used >= (ctx.dailyLimit ?? DAILY_LIMIT)) return reply(t.limit);
  await db.update(telegramLinks).set({ usageDay: today, usageCount: used + 1 }).where(eq(telegramLinks.chatId, chatKey));

  try {
    let attachment: { key: string; mime: string; bytes: Uint8Array } | undefined;
    const file = msg.document ?? (msg.photo?.length ? { ...msg.photo.reduce((a, b) => ((b.file_size ?? 0) >= (a.file_size ?? 0) ? b : a)), mime_type: 'image/jpeg', file_name: 'photo.jpg' } : undefined);
    if (file) {
      const mime = file.mime_type ?? '';
      if (!ATTACH_MIMES.includes(mime)) return reply(t.unsupported);
      if ((file.file_size ?? 0) > MAX_FILE_BYTES) return reply(t.tooBig);
      await telegram.sendTyping(chat);
      const bytes = await telegram.download(file.file_id);
      if (bytes.length > MAX_FILE_BYTES) return reply(t.tooBig);
      const key = `users/${link.userId}/documents/${crypto.randomUUID()}/${sanitizeFileName(file.file_name ?? 'file')}`;
      if (!parseFileKey(key)) return reply(t.unsupported);
      await ctx.bucket.put(key, bytes, { httpMetadata: { contentType: mime } });
      attachment = { key, mime, bytes };
    } else {
      if (!text) return;
      await telegram.sendTyping(chat);
    }
    const answer = await ctx.ask({ uid: link.userId, userName: u?.name ?? '', history: link.history, text, attachment });
    await reply(answer);
    const history = [...link.history, { role: 'user' as const, content: text + (attachment ? attachmentNote(attachment.key) : '') }, { role: 'assistant' as const, content: answer }].slice(-HISTORY_TURNS);
    await db.update(telegramLinks).set({ history }).where(eq(telegramLinks.chatId, chatKey));
  } catch (e) {
    Sentry.captureException(e);
    console.error('telegram assistant failed', e instanceof Error ? e.message : e);
    await reply(t.error).catch(() => undefined);
  }
}

export const telegramApi = (token: string): TelegramApi => {
  const call = (method: string, body: object) =>
    fetch(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return {
    sendMessage: async (chat, text) => { await call('sendMessage', { chat_id: chat, text: text.slice(0, 4000) }); },
    sendTyping: async (chat) => { await call('sendChatAction', { chat_id: chat, action: 'typing' }).catch(() => undefined); },
    download: async (fileId) => {
      const info = (await (await call('getFile', { file_id: fileId })).json()) as { ok: boolean; result?: { file_path?: string } };
      if (!info.ok || !info.result?.file_path) throw new Error('Telegram getFile failed');
      const res = await fetch(`https://api.telegram.org/file/bot${token}/${info.result.file_path}`);
      if (!res.ok) throw new Error('Telegram download failed');
      return new Uint8Array(await res.arrayBuffer());
    },
  };
};

const sameSecret = (a: string, b: string) => {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};

export const telegramApp = new Hono<{ Bindings: Env }>();

// Telegram sends the secret registered with setWebhook in this header; anything else is not Telegram.
telegramApp.post('/webhook', async (c) => {
  const secret = c.env.TELEGRAM_WEBHOOK_SECRET;
  if (!secret || !sameSecret(c.req.header('x-telegram-bot-api-secret-token') ?? '', secret)) return c.json({ error: 'unauthorized' }, 401);
  const update = (await c.req.json().catch(() => null)) as Update | null;
  if (!update || typeof update.update_id !== 'number') return c.json({ error: 'invalid' }, 400);
  const db = createDb(c.env.DATABASE_URL);
  // Answer Telegram at once and keep working in the background: the model call can take longer than it waits.
  const work = handleUpdate({ db, bucket: c.env.BUCKET, telegram: telegramApi(c.env.TELEGRAM_BOT_TOKEN ?? ''), ask: createAsk(c.env, db, c.env.BUCKET) }, update)
    .catch((e) => { Sentry.captureException(e); });
  try { c.executionCtx.waitUntil(work); } catch { void work; }
  return c.json({ ok: true });
});
