// Deploys the Cloudflare Worker API and, when SENTRY_AUTH_TOKEN is set, creates a Sentry release and uploads source maps.
//
//   pnpm --dir worker deploy
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';

const SENTRY_ENV = {
  SENTRY_ORG: 'devalv',
  SENTRY_PROJECT: 'costos-piso-api',
  SENTRY_URL: 'https://de.sentry.io/',
};

const run = (cmd, args, extraEnv = {}) => {
  console.log(`\n$ ${cmd} ${args.join(' ')}`);
  const r = spawnSync(cmd, args, { stdio: 'inherit', env: { ...process.env, ...extraEnv } });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

if (!process.env.SENTRY_AUTH_TOKEN) {
  console.log('ℹ SENTRY_AUTH_TOKEN not set; deploying Worker without Sentry source map upload');
  run('pnpm', ['exec', 'wrangler', 'deploy', '--env=']);
  process.exit(0);
}

const proposed = spawnSync('sentry', ['release', 'propose-version'], { encoding: 'utf8', env: { ...process.env, ...SENTRY_ENV } });
if (proposed.status !== 0 || !proposed.stdout.trim()) {
  console.error('\n✖ Failed to propose Sentry release version');
  process.exit(proposed.status ?? 1);
}
const release = proposed.stdout.trim();

rmSync('dist', { recursive: true, force: true });
run('pnpm', ['exec', 'wrangler', 'deploy', '--env=', '--outdir', 'dist', '--upload-source-maps', '--var', `SENTRY_RELEASE:${release}`]);
run('sentry', ['release', 'create', `devalv/${release}`, '--project', 'costos-piso-api'], SENTRY_ENV);
run('sentry', ['sourcemap', 'upload', 'dist', '--release', release, '--strip-prefix', 'dist/..'], SENTRY_ENV);
run('sentry', ['release', 'finalize', `devalv/${release}`], SENTRY_ENV);
rmSync('dist', { recursive: true, force: true });
