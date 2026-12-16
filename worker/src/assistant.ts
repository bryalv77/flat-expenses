import { z } from 'zod';

import { createTools, schemas, type Result } from '../../mcp/src/tools';
import type { Db } from './db/client';
import { assistantApi } from './assistantApi';

/** What the loop needs from the model: one chat-completions call (Workers AI, OpenAI-shaped). Tests fake it. */
export interface LlmClient { chat(p: { messages: ChatMsg[]; tools: object[] }): Promise<any> } // eslint-disable-line @typescript-eslint/no-explicit-any
type ChatMsg = { role: 'system' | 'user' | 'assistant' | 'tool'; content?: unknown; tool_calls?: unknown; tool_call_id?: string };
type ToolFn = (args: any) => Promise<Result>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Plain loop: ask, run the tools the model requests, send the results back, until it answers in text. */
export async function runAssistant(o: { client: LlmClient; system: string; messages: ChatMsg[]; defs: object[]; tools: Record<string, ToolFn>; maxTurns?: number }): Promise<string> {
  const messages: ChatMsg[] = [{ role: 'system', content: o.system }, ...o.messages];
  for (let turn = 0; turn < (o.maxTurns ?? 6); turn++) {
    const res = await o.client.chat({ messages, tools: o.defs });
    const msg = res?.choices?.[0]?.message ?? { content: res?.response, tool_calls: res?.tool_calls }; // older models answer without `choices`
    const calls = (msg.tool_calls ?? []) as { id?: string; function?: { name: string; arguments: unknown }; name?: string; arguments?: unknown }[];
    if (!calls.length) return (typeof msg.content === 'string' ? msg.content : '').replace(/<think>[\s\S]*?<\/think>/g, '').trim() || '…';
    messages.push({ role: 'assistant', content: msg.content ?? null, tool_calls: calls.map((c, i) => ({ id: c.id ?? `call_${turn}_${i}`, type: 'function', function: { name: c.function?.name ?? c.name, arguments: typeof (c.function?.arguments ?? c.arguments) === 'string' ? (c.function?.arguments ?? c.arguments) : JSON.stringify(c.function?.arguments ?? c.arguments ?? {}) } })) });
    const sent = messages.at(-1)!.tool_calls as { id: string; function: { name: string; arguments: string } }[];
    for (const c of sent) {
      messages.push({ role: 'tool', tool_call_id: c.id, content: await runTool(o.tools, c.function.name, c.function.arguments) });
    }
  }
  return 'Me quedé dando vueltas con esto; reformula la petición. / I got stuck; please rephrase.';
}

const runTool = async (tools: Record<string, ToolFn>, name: string, rawArgs: string): Promise<string> => {
  const fn = tools[name];
  if (!fn) return `Error: Unknown tool ${name}`;
  let args: unknown;
  try {
    args = rawArgs.trim() ? JSON.parse(rawArgs) : {};
  } catch {
    return 'Error: the arguments are not valid JSON';
  }
  const r: Result = await fn(args).catch((e: unknown) => ({ ok: false, message: e instanceof Error ? e.message : String(e) }));
  return r.ok ? JSON.stringify(r.data ?? 'ok') : `Error: ${r.message ?? 'failed'}`;
};

const TOOL_NAMES = Object.keys(schemas) as (keyof typeof schemas)[];
const FILE_HELP = 'Key of a file the user sent in this chat, exactly as given in the "[Archivo adjunto guardado: ...]" note. The file is attached to the bill.';
const DESCRIPTIONS: Record<(typeof TOOL_NAMES)[number], string> = {
  list_houses: 'List the houses (flats) of the user.',
  list_categories: 'List the expense categories of a house.',
  list_members: 'List active members of a house and the day each one joined.',
  list_bills: 'List bills between two dates, optionally for one category.',
  spending_summary: 'Total spent in a period, by category and month. Use since_member for "since X arrived".',
  add_bill: 'Register a bill, attaching the file the user sent if any. Only house admins can add bills.',
};

/** Tool definitions in the OpenAI function format, built from the same zod shapes the MCP server uses. */
export const toolDefs = () => TOOL_NAMES.map((name) => {
  const { $schema: _s, ...parameters } = z.toJSONSchema(z.object(schemas[name])) as Record<string, unknown>;
  const props = (parameters.properties ?? {}) as Record<string, { description?: string }>;
  if (props.file_path) props.file_path.description = FILE_HELP;
  return { type: 'function', function: { name, description: DESCRIPTIONS[name], parameters } };
});

/** Small models send wrong shapes: check the arguments and answer with what is wrong so the model can retry. "45,50" becomes 45.5. */
export const validated = (name: keyof typeof schemas, fn: ToolFn): ToolFn => async (raw) => {
  const args = raw && typeof raw === 'object' ? { ...(raw as Record<string, unknown>) } : {};
  if (typeof args.amount === 'string') args.amount = Number(args.amount.replace(/[^\d,.-]/g, '').replace(',', '.'));
  const p = z.object(schemas[name]).safeParse(args);
  if (!p.success) return { ok: false, message: `Invalid arguments: ${p.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ')}` };
  return fn(p.data);
};

export const systemPrompt = (o: { name: string; today: string }) => `You are the Cuota assistant inside Telegram. Cuota is an app to split household bills between flatmates. You act on behalf of ${o.name}. Today is ${o.today}.
Reply in the user's language (Spanish by default), briefly and in plain text (no markdown tables).
- When the user sends a bill (PDF text or photo), read it yourself and extract: provider/category, total amount, charge date and/or the period it covers. Then call add_bill. If something needed is missing or ambiguous (which month, which category, which house), ask one short question instead of guessing.
- After adding, confirm in one line: category, amount, date or period.
- For questions about spending use spending_summary or list_bills; never add up amounts yourself.
- Never invent data. If a tool returns an error, explain it simply.`;

export const attachmentNote = (key: string) => `\n[Archivo adjunto guardado: ${key}]`;

type AskArgs = {
  uid: string; userName: string; history: { role: 'user' | 'assistant'; content: string }[]; text: string;
  attachment?: { key: string; mime: string; bytes: Uint8Array };
};
export type Ask = (a: AskArgs) => Promise<string>;

export const DEFAULT_MODEL = '@cf/google/gemma-4-26b-a4b-it'; // vision + function calling, free daily allocation on Workers AI
const MAX_PDF_CHARS = 20_000;

const b64 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };

/** PDFs become text with Workers AI `toMarkdown` (free); photos go to the vision model as they are. */
const userContent = async (ai: Ai, a: AskArgs): Promise<unknown> => {
  const text = (a.text || 'Mira este archivo.') + (a.attachment ? attachmentNote(a.attachment.key) : '');
  if (!a.attachment) return text;
  if (a.attachment.mime !== 'application/pdf') {
    return [{ type: 'text', text }, { type: 'image_url', image_url: { url: `data:${a.attachment.mime};base64,${b64(a.attachment.bytes)}` } }];
  }
  const [doc] = await ai.toMarkdown([{ name: 'bill.pdf', blob: new Blob([a.attachment.bytes], { type: 'application/pdf' }) }]);
  const md = doc?.format === 'markdown' ? doc.data.trim() : '';
  return `${text}\n\n${md ? `[Texto extraído del PDF]\n${md.slice(0, MAX_PDF_CHARS)}` : '[El PDF no tiene texto legible (¿escaneado?). Pide al usuario una foto de la factura.]'}`;
};

/** The real assistant: a Workers AI model with the Cuota tools, running as `uid` straight on the database. */
export const createAsk = (env: { AI?: Ai; ASSISTANT_MODEL?: string }, db: Db, bucket: R2Bucket, client?: LlmClient): Ask => async (a) => {
  const ai = env.AI;
  if (!client && !ai) throw new Error('Workers AI binding (AI) is not configured');
  const llm: LlmClient = client ?? { chat: (p) => ai!.run((env.ASSISTANT_MODEL ?? DEFAULT_MODEL) as never, { ...p, max_completion_tokens: 2000, temperature: 0.1 } as never) };
  const readFile = async (key: string) => {
    if (!key.startsWith(`users/${a.uid}/documents/`)) throw new Error('That file is not yours.'); // the model only ever sees keys of this user, but never trust it
    const o = await bucket.get(key);
    if (!o) throw new Error('File not found.');
    return new Uint8Array(await o.arrayBuffer());
  };
  const raw = createTools(assistantApi(db, bucket, a.uid), readFile) as unknown as Record<string, ToolFn>;
  const tools = Object.fromEntries(TOOL_NAMES.map((n) => [n, validated(n, raw[n]!)]));
  return runAssistant({
    client: llm,
    system: systemPrompt({ name: a.userName, today: new Date().toISOString().slice(0, 10) }),
    messages: [...a.history, { role: 'user', content: ai ? await userContent(ai, a) : a.text }],
    defs: toolDefs(),
    tools,
  });
};
