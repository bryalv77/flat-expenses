#!/usr/bin/env node
import { Sentry } from './instrument.js';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

import { createApi, login } from './client.js';
import { createTools, schemas, type Result } from './tools.js';

const DEFAULT_URL = 'https://api-cuota.devalv.com';
const AUTH_FILE = join(homedir(), '.config', 'cuota-mcp', 'auth.json');
const baseUrl = process.env.CUOTA_API_URL ?? DEFAULT_URL;

const DESCRIPTIONS: Record<keyof typeof schemas, string> = {
  list_houses: 'List the houses (flats) of the signed-in user.',
  list_categories: 'List the expense categories of a house (electricity, phone...).',
  list_members: 'List active members of a house and the day each one joined.',
  list_bills: 'List bills of a house between two dates, optionally for one category.',
  spending_summary: 'Total spent in a period, by category and by month. Use it to answer "how much did we spend...?". Use since_member for "since X arrived".',
  add_bill: 'Register a bill, optionally attaching its PDF/image from disk. Read the document yourself first and extract category, total, dates and period. If anything is missing or ambiguous, ask the user BEFORE calling. Only house admins can add bills.',
};

const toContent = (r: Result) => ({
  content: [{ type: 'text' as const, text: r.ok ? JSON.stringify(r.data ?? 'ok') : (r.message ?? 'error') }],
  isError: !r.ok,
});

async function serve() {
  const token = process.env.CUOTA_TOKEN ?? (JSON.parse(await readFile(AUTH_FILE, 'utf8').catch(() => '{}')) as { token?: string }).token;
  if (!token) {
    console.error('Not signed in. Run: cuota-mcp login');
    process.exit(1);
  }
  const tools = createTools(createApi({ baseUrl, token }), (p) => readFile(p));
  const server = Sentry.wrapMcpServerWithSentry(new McpServer({ name: 'cuota', version: '0.1.0' }), {
    recordInputs: false,
    recordOutputs: false,
  });
  for (const name of Object.keys(schemas) as (keyof typeof schemas)[]) {
    const run = tools[name] as (a: never) => Promise<Result>;
    server.registerTool(name, { description: DESCRIPTIONS[name], inputSchema: schemas[name] }, async (args: unknown) => toContent(await run(args as never)));
  }
  await server.connect(new StdioServerTransport());
  Sentry.logger.info('Cuota MCP server connected', { version: '0.1.0' });
}

async function doLogin() {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  const email = (await rl.question('Email: ')).trim();
  // shortcut: the password echoes in the terminal; use a raw-mode prompt if this is ever shared beyond the owner.
  const password = await rl.question('Password: ');
  rl.close();
  const token = await login({ baseUrl, email, password });
  await mkdir(dirname(AUTH_FILE), { recursive: true });
  await writeFile(AUTH_FILE, JSON.stringify({ token }), { mode: 0o600 });
  await chmod(AUTH_FILE, 0o600);
  console.error(`Signed in. Token saved to ${AUTH_FILE}`);
}

(process.argv[2] === 'login' ? doLogin() : serve()).catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
