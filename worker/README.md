# costos-piso-api (Cuota API)

Cloudflare Worker (Hono) + Neon Postgres (Drizzle) + Better Auth. Design and phases: issue #7 (and #8 for the local mode).
Independent package: it is excluded from the app's tsconfig, jest and eslint.

```
cd worker
pnpm install
pnpm test                # vitest; route tests need a local Postgres (costos_piso_test) and fail without one
                         # TEST_DATABASE_URL=<neon url> pnpm test  runs them on an existing database instead (exercises the Neon HTTP driver;
                         # the tests leave their data behind, so use a throwaway branch or an empty database)
pnpm typecheck
cp .dev.vars.example .dev.vars   # DATABASE_URL, BETTER_AUTH_SECRET, BETTER_AUTH_URL
pnpm db:migrate          # applies migrations/ to DATABASE_URL (Neon)
pnpm dev                 # wrangler dev on :8787
```

Secrets in production: `wrangler secret put DATABASE_URL` / `BETTER_AUTH_SECRET`.
Regenerate the Better Auth tables after changing `src/auth.ts`:
`pnpm dlx @better-auth/cli@latest generate --config auth.cli.ts --output src/db/auth-schema.ts -y`, then `pnpm db:generate`.

## Production

Live at https://api-cuota.devalv.com (also https://costos-piso-api.bryalv77.workers.dev; Cloudflare account of `bryalv77`). The web app is https://app-cuota.devalv.com and the landing https://cuota.devalv.com. Neon project `costos-piso` (eu-central-1, main branch),
R2 bucket `costos-piso-files` (EU jurisdiction, fixed at creation). Deploy with `pnpm deploy`; secrets are `DATABASE_URL`, `BETTER_AUTH_SECRET`
and `BETTER_AUTH_URL` (`wrangler secret put NAME --env=""`). Apply new migrations to Neon with
`DATABASE_URL=<neon url> pnpm db:migrate` before deploying code that needs them.

### Password reset emails

`POST /api/auth/request-password-reset` emails a one-hour link (Spanish, or English for users whose locale is `en`) that goes through the Worker
and redirects to `https://app-cuota.devalv.com/reset-password?token=…` (the client sends `redirectTo`, default `EXPO_PUBLIC_WEB_URL`; the origin must be in `WEB_ORIGINS` in `src/auth.ts`). Real sending is off until you have a sending domain verified at Resend:

```
wrangler secret put RESEND_API_KEY --env=""
wrangler secret put EMAIL_FROM --env=""     # e.g. Cuota <noreply@yourdomain.com>
```

Without them nothing is sent and the link is never logged. `EMAIL_MODE=log` (in `.dev.vars.local`) prints the email to the console for local development.

### Turnstile (web sign-in, sign-up, password reset)

The browser app sends a Cloudflare Turnstile token (`x-captcha-response`); the Worker verifies it with Better Auth's captcha plugin. Native requests (`origin: costospiso://`) are never challenged and stay on the `AUTH_LIMITER` rate limit. Off until the secret exists:

```
# 1) Create the Turnstile widget in the Cloudflare dashboard (hostnames: app-cuota.devalv.com, costos-piso.bryalv77.workers.dev)
#    Site key    -> EXPO_PUBLIC_TURNSTILE_SITE_KEY in .env/CI, then deploy the web app (pnpm deploy:web) first
#    Secret key  -> Worker secret:
cd worker && wrangler secret put TURNSTILE_SECRET_KEY --env=""
```

Order matters: once the secret is set, web builds without the site key are rejected with 400 `MISSING_RESPONSE`.

## Telegram assistant

A Telegram chat linked to a user can send bills (PDF/photo) and ask about spending. A Workers AI model (`@cf/google/gemma-4-26b-a4b-it`: vision + function calling, free daily allocation, no API key) calls the same tools as `mcp/` (`src/assistant.ts`, `src/assistantApi.ts`, `src/telegram.ts`). PDFs are turned into text with `env.AI.toMarkdown` (a scanned PDF has no text: the bot asks for a photo). Without the secrets below the routes simply answer 401/503.

Setup (once): create a bot with @BotFather, then in a real terminal (hidden prompt):
```
cd worker && node scripts/telegram-setup.mjs   # token -> secrets TELEGRAM_BOT_TOKEN/USERNAME/WEBHOOK_SECRET + setWebhook
DATABASE_URL=<neon url> pnpm db:migrate        # 0003: telegram_links, telegram_link_codes
pnpm deploy
```
Optional `ASSISTANT_MODEL` (any Workers AI chat model with function calling). Linking: app → Profile → Telegram → Connect (one-time code, 10 min). Limit: 50 assistant turns per user per day. Beyond the 10,000 free Neurons/day the AI calls fail (the bot answers with a generic error) unless the account is on Workers Paid.
