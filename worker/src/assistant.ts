import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';

import { createTools, schemas, type Result } from '../../mcp/src/tools';
import type { Db } from './db/client';
import { assistantApi } from './assistantApi';

/** The only part of the SDK the loop uses, so tests can fake it. */
export interface LlmClient { beta: { messages: { create(p: any): Promise<any> } } } // eslint-disable-line @typescript-eslint/no-explicit-any
type ToolFn = (args: any) => Promise<Result>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Msg = { role: 'user' | 'assistant'; content: any }; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Plain loop: ask, run the tools the model requests, send the results back, until it answers in text. */
export async function runAssistant(o: { client: LlmClient; model: string; system: string; messages: Msg[]; defs: object[]; tools: Record<string, ToolFn>; maxTurns?: number }): Promise<string> {
  const messages = [...o.messages];
  for (let turn = 0; turn < (o.maxTurns ?? 6); turn++) {
    const res = await o.client.beta.messages.create({
      model: o.model,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default', // a safety-classifier refusal is re-run on another model server-side
      output_config: { effort: 'low' }, // extraction and lookups: speed and cost over depth
      system: o.system,
      tools: o.defs,
      messages,
    });
    if (res.stop_reason === 'refusal') return 'No puedo ayudar con eso. / I can’t help with that.';
    const uses = (res.content as { type: string; id?: string; name?: string; input?: unknown }[]).filter((b) => b.type === 'tool_use');
    if (res.stop_reason !== 'tool_use' || !uses.length) {
      return (res.content as { type: string; text?: string }[]).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim() || '…';
    }
    messages.push({ role: 'assistant', content: res.content });
    const results = [];
    for (const u of uses) {
      const fn = o.tools[u.name!];
      const r: Result = fn ? await fn(u.input).catch((e: unknown) => ({ ok: false, message: e instanceof Error ? e.message : String(e) })) : { ok: false, message: `Unknown tool ${u.name}` };
      results.push({ type: 'tool_result', tool_use_id: u.id, content: r.ok ? JSON.stringify(r.data ?? 'ok') : (r.message ?? 'error'), is_error: !r.ok });
    }
    messages.push({ role: 'user', content: results }); // all results of one assistant turn in a single user message
  }
  return 'Me quedé dando vueltas con esto; reformula la petición. / I got stuck; please rephrase.';
}

const TOOL_NAMES = Object.keys(schemas) as (keyof typeof schemas)[];
const FILE_HELP = 'Key of a file the user sent in this chat, exactly as given in the "[Archivo adjunto guardado: ...]" note. The file is attached to the bill.';

/** Tool definitions for the Messages API, built from the same zod shapes the MCP server uses. */
export const toolDefs = () => TOOL_NAMES.map((name) => {
  const { $schema: _s, ...input_schema } = z.toJSONSchema(z.object(schemas[name])) as Record<string, unknown>;
  const props = (input_schema.properties ?? {}) as Record<string, { description?: string }>;
  if (props.file_path) props.file_path.description = FILE_HELP;
  return { name, description: DESCRIPTIONS[name], input_schema };
});

const DESCRIPTIONS: Record<(typeof TOOL_NAMES)[number], string> = {
  list_houses: 'List the houses (flats) of the user.',
  list_categories: 'List the expense categories of a house.',
  list_members: 'List active members of a house and the day each one joined.',
  list_bills: 'List bills between two dates, optionally for one category.',
  spending_summary: 'Total spent in a period, by category and month. Use since_member for "since X arrived".',
  add_bill: 'Register a bill, attaching the file the user sent if any. Only house admins can add bills.',
};

export const systemPrompt = (o: { name: string; today: string }) => `You are the Cuota assistant inside Telegram. Cuota is an app to split household bills between flatmates. You act on behalf of ${o.name}. Today is ${o.today}.
Reply in the user's language (Spanish by default), briefly and in plain text (no markdown tables).
- When the user sends a bill (PDF or photo), read it yourself and extract: provider/category, total amount, charge date and/or the period it covers. Then call add_bill. If something needed is missing or ambiguous (which month, which category, which house), ask one short question instead of guessing.
- After adding, confirm in one line: category, amount, date or period.
- For questions about spending use spending_summary or list_bills; never add up amounts yourself.
- Never invent data. If a tool returns an error, explain it simply.`;

type AskArgs = {
  uid: string; userName: string; history: { role: 'user' | 'assistant'; content: string }[]; text: string;
  attachment?: { key: string; mime: string; bytes: Uint8Array };
};
export const attachmentNote = (key: string) => `\n[Archivo adjunto guardado: ${key}]`;
export type Ask = (a: AskArgs) => Promise<string>;

const b64 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };

/** The real assistant: Claude with the Cuota tools, running as `uid` straight on the database. */
export const createAsk = (env: { ANTHROPIC_API_KEY?: string; ASSISTANT_MODEL?: string }, db: Db, bucket: R2Bucket, client?: LlmClient): Ask => async (a) => {
  const llm = client ?? (new Anthropic({ apiKey: env.ANTHROPIC_API_KEY }) as unknown as LlmClient);
  const readFile = async (key: string) => {
    if (!key.startsWith(`users/${a.uid}/documents/`)) throw new Error('That file is not yours.'); // the model only ever sees keys of this user, but never trust it
    const o = await bucket.get(key);
    if (!o) throw new Error('File not found.');
    return new Uint8Array(await o.arrayBuffer());
  };
  const tools = createTools(assistantApi(db, bucket, a.uid), readFile) as unknown as Record<string, ToolFn>;
  const content: object[] = [];
  if (a.attachment) {
    const src = { type: 'base64', media_type: a.attachment.mime, data: b64(a.attachment.bytes) };
    content.push(a.attachment.mime === 'application/pdf' ? { type: 'document', source: src } : { type: 'image', source: src });
  }
  content.push({ type: 'text', text: (a.text || 'Mira este archivo.') + (a.attachment ? attachmentNote(a.attachment.key) : '') });
  return runAssistant({
    client: llm,
    model: env.ASSISTANT_MODEL ?? 'claude-opus-5-5',
    system: systemPrompt({ name: a.userName, today: new Date().toISOString().slice(0, 10) }),
    messages: [...a.history, { role: 'user', content }],
    defs: toolDefs(),
    tools,
  });
};
