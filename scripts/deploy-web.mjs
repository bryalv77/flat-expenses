// Builds the static web app and deploys it as a Cloudflare Worker with static assets (root wrangler.jsonc, name `costos-piso`).
// Not `wrangler pages deploy`: Pages projects are not created in this account, and the landing already ships this way.
// Headers/CSP live in public/_headers (Expo copies public/ into dist/). Aborts before deploying if the exported inline script
// no longer matches the CSP hash there (that mismatch would blank the site in production).
//
//   pnpm deploy:web
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, rmSync } from 'node:fs';

// Inlined at bundle time and overriding .env: a deploy must never ship a build pointing anywhere else.
// The Turnstile site key is public (not the secret): pin it so a deploy without env vars keeps web sign-in working.
const TURNSTILE_SITE_KEY = '0x4AAAAAAHH2ZUxXvqGOW1Tt';
const PROD_ENV = { EXPO_PUBLIC_API_URL: 'https://api-cuota.devalv.com', EXPO_PUBLIC_WEB_URL: 'https://app-cuota.devalv.com', EXPO_PUBLIC_TURNSTILE_SITE_KEY: TURNSTILE_SITE_KEY };

const run = (cmd, args, extraEnv = {}) => {
  console.log(`\n$ ${cmd} ${args.join(' ')}`);
  const r = spawnSync(cmd, args, { stdio: 'inherit', env: { ...process.env, ...PROD_ENV, ...extraEnv } });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

const uploadSourcemaps = Boolean(process.env.SENTRY_AUTH_TOKEN);

// --clear: Metro's transform cache is not keyed on EXPO_PUBLIC_* values, so a cached build made without them ships an empty API URL.
run('pnpm', ['exec', 'expo', 'export', '--platform', 'web', '--clear', ...(uploadSourcemaps ? ['--source-maps', 'external'] : [])]);

const webJsDir = 'dist/_expo/static/js/web';
// Expo 58 splits shared constants (API URL, Turnstile key) into __common-*.js, not entry-*.js.
const bundles = readdirSync(webJsDir).filter((f) => f.endsWith('.js'));
if (!bundles.some((f) => readFileSync(`${webJsDir}/${f}`, 'utf8').includes(PROD_ENV.EXPO_PUBLIC_API_URL))) {
  console.error('\n✖ The exported bundle does not contain the API URL; refusing to deploy a build that cannot reach the API.');
  process.exit(1);
}
if (!bundles.some((f) => readFileSync(`${webJsDir}/${f}`, 'utf8').includes(TURNSTILE_SITE_KEY))) {
  console.error('\n✖ The exported bundle does not contain the Turnstile site key; refusing to deploy a build where web sign-in cannot pass the captcha.');
  process.exit(1);
}

const html = readFileSync('dist/index.html', 'utf8');
const csp = readFileSync('public/_headers', 'utf8');
const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
const missing = inline.map((s) => `sha256-${createHash('sha256').update(s).digest('base64')}`).filter((h) => !csp.includes(h));
if (missing.length) {
  console.error(`\n✖ CSP hash mismatch. Add to script-src in public/_headers: ${missing.map((h) => `'${h}'`).join(' ')}`);
  process.exit(1);
}
console.log('\n✔ CSP hashes match public/_headers');

if (uploadSourcemaps) {
  const { name, version } = JSON.parse(readFileSync('app.json', 'utf8')).expo;
  run('sentry', ['sourcemap', 'upload', webJsDir, '--release', `${name}@${version}`], {
    SENTRY_ORG: 'devalv',
    SENTRY_PROJECT: 'costos-piso',
    SENTRY_URL: 'https://de.sentry.io/',
  });
  for (const f of readdirSync(webJsDir).filter((name) => name.endsWith('.map'))) {
    rmSync(`${webJsDir}/${f}`);
  }
} else {
  console.log('\nℹ SENTRY_AUTH_TOKEN not set; skipping web source map upload to Sentry');
}

run('pnpm', ['exec', 'wrangler', 'deploy']);
