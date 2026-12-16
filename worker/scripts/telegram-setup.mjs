// One-time setup of the Telegram assistant: asks for the bot token and the Anthropic key (hidden input), stores the four
// Worker secrets, registers the webhook and checks it. Nothing secret is printed or written to disk.
//
//   cd worker && node scripts/telegram-setup.mjs
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';

const USERNAME = process.env.TELEGRAM_BOT_USERNAME ?? 'cuota_devalv_bot';
const WEBHOOK = 'https://api-cuota.devalv.com/api/telegram/webhook';

const hidden = (label) => new Promise((resolve) => {
  if (!process.stdin.isTTY) {
    console.error('No interactive terminal. Run this in your own terminal window (not through Claude Code\'s "!"):\n  cd worker && node scripts/telegram-setup.mjs');
    process.exit(1);
  }
  process.stderr.write(`${label}: `);
  const { stdin } = process;
  stdin.setRawMode?.(true);
  stdin.resume();
  stdin.setEncoding('utf8');
  let v = '';
  const onData = (c) => {
    for (const ch of c) {
      if (ch === '\r' || ch === '\n') { stdin.setRawMode?.(false); stdin.pause(); stdin.off('data', onData); process.stderr.write('\n'); return resolve(v.trim()); }
      if (ch === '\u0003') process.exit(130);
      if (ch === '\u007f') v = v.slice(0, -1); else v += ch;
    }
  };
  stdin.on('data', onData);
});

const put = (name, value) => {
  const r = spawnSync('pnpm', ['exec', 'wrangler', 'secret', 'put', name, '--env='], { input: value, stdio: ['pipe', 'ignore', 'inherit'] });
  if (r.status !== 0) { console.error(`✖ could not set ${name}`); process.exit(1); }
  console.log(`✓ ${name}`);
};

const token = await hidden('Bot token (from BotFather)');
if (!/^\d+:[\w-]{30,}$/.test(token)) { console.error('That does not look like a bot token.'); process.exit(1); }
const apiKey = await hidden('Anthropic API key');
if (!apiKey.startsWith('sk-ant-')) { console.error('That does not look like an Anthropic API key.'); process.exit(1); }
const secret = randomBytes(24).toString('hex');

put('TELEGRAM_BOT_TOKEN', token);
put('ANTHROPIC_API_KEY', apiKey);
put('TELEGRAM_BOT_USERNAME', USERNAME);
put('TELEGRAM_WEBHOOK_SECRET', secret);

const api = (m, body) => fetch(`https://api.telegram.org/bot${token}/${m}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) }).then((r) => r.json());
const set = await api('setWebhook', { url: WEBHOOK, secret_token: secret, allowed_updates: ['message'], drop_pending_updates: true });
console.log(set.ok ? '✓ webhook registered' : `✖ setWebhook: ${set.description}`);
const info = (await api('getWebhookInfo')).result ?? {};
console.log(`webhook url: ${info.url}  pending: ${info.pending_update_count}  last error: ${info.last_error_message ?? 'none'}`);
