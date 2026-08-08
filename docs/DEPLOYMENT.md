# Deployment

Everything needed to run iRace in production: database, environment, domain, and the deploy loop. Replaces the older `DATABASE_SETUP.md`, `DATABASE_VERCEL.md`, `DEPLOY_INSTRUCTIONS.md` and `VERCEL_DOMAIN.md`.

## Topology

| Piece | Where |
| --- | --- |
| Frontend (Vite SPA) | Vercel static build |
| API (12 serverless functions) | Vercel, `api/**` |
| Database | Neon PostgreSQL, via the Vercel Marketplace |
| Auth | Custom JWT + opaque refresh tokens. **Not** next-auth. |

Deploys are triggered by pushing to `main` — the Vercel project is Git-connected. `.github/workflows/verify.yml` runs typecheck, lint, tests, the Strava compliance check, and a build on every push and PR.

> **Function count is capped at 12** on the Hobby plan and the project sits exactly at 12. Adding a file under `api/` breaks the deploy. Add routes as query/verb branches inside an existing handler instead.

## Database

Neon was installed with `vercel integration add neon` (region `iad1`). Vercel injects two connection strings, and Prisma needs both:

```prisma
datasource db {
  provider  = "postgresql"
  url       = env("DATABASE_URL")            // pooled — runtime queries
  directUrl = env("DATABASE_URL_UNPOOLED")   // direct — migrations
}
```

Pooled connections can't run migrations, which is why the direct URL exists. Running Docker Postgres locally instead of Neon? Set both variables to the same string.

### Migrations

```bash
npx prisma migrate dev                              # local: create + apply
npx vercel env pull .env.production.local --environment=production
npx dotenv -e .env.production.local -- npx prisma migrate deploy   # production: apply only
```

`.env.production.local` is gitignored. Never commit it and never paste its contents anywhere.

On Windows, use `cmd.exe` if `prisma migrate resolve` trips on PowerShell's parsing of `--`.

## Environment variables

These are the variables the code actually reads — verified against `process.env` / `import.meta.env` usage, not aspiration.

### Server (never exposed to the browser)

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | yes | Pooled Postgres connection |
| `DATABASE_URL_UNPOOLED` | yes | Direct connection, for migrations |
| `AUTH_SESSION_SECRET` | yes | Signs 15-min access JWTs, hashes 30-day refresh tokens. Auth routes error at runtime without it. |
| `STRAVA_CLIENT_ID` | yes | Strava OAuth |
| `STRAVA_CLIENT_SECRET` | yes | Strava OAuth — server only, never in the bundle |
| `FRONTEND_URL` | yes | CORS allowlist + OAuth redirects |
| `ALLOWED_ORIGINS` | no | Extra CORS origins (comma-separated). CORS **fails closed** if neither this nor `FRONTEND_URL` is set. |
| `STRAVA_TOKEN_ENCRYPTION_KEY` | recommended | 32 bytes base64/hex (`openssl rand -base64 32`). Enables AES-256-GCM at rest for Strava tokens. |
| `STRAVA_WEBHOOK_VERIFY_TOKEN` | for webhooks | Strava subscription handshake |
| `SENTRY_DSN` | no | Server error reporting; no-op when unset |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` | for push | `npm run generate-vapid` |
| `CRON_SECRET` | **yes, for retention** | Bearer credential Vercel signs cron invocations with. `/api/strava/cleanup` returns 503 and purges nothing until this is set — see below. |
| `INTERNAL_USER_UPSERT_SECRET` | no | Guards the internal user upsert path |
| `LOG_DEBUG` | no | `1` enables debug logs in production |
| `ALLOW_INSECURE_TLS` | no | Local-only TLS escape hatch. **Never set in production.** |

### Browser (public — anything here ships in the bundle)

| Variable | Purpose |
| --- | --- |
| `VITE_APP_ORIGIN` | Canonical origin. Makes OAuth work even when a user lands on a deployment-specific `*.vercel.app` host. |
| `VITE_STRAVA_CLIENT_ID` | Public half of the OAuth pair |
| `VITE_SUPPORT_EMAIL` | Shown in legal pages |
| `VITE_SENTRY_DSN` | Client error reporting; no-op when unset |
| `VITE_VAPID_PUBLIC_KEY` | Web push subscription |
| `VITE_GIT_COMMIT_SHA` | Release tagging |

## Production URL

The canonical origin is **`https://iraceapp.vercel.app`**, hardcoded as `PRODUCTION_ORIGIN` in `src/config/urls.ts` and overridable with `VITE_APP_ORIGIN`.

**Not `irace.vercel.app`** — every `*.vercel.app` hostname is unique platform-wide and that slug belongs to a different project. Pointing OAuth at it silently serves someone else's site, which is what broke earlier OAuth attempts and screenshots.

The project was renamed from `stravaracer`, so `https://stravaracer.vercel.app` still resolves to it. Prefer `iraceapp.vercel.app` for all new links, Strava settings, and env vars.

When the origin changes (custom domain, say), three things must move together:

1. Vercel → Settings → Environment Variables: `FRONTEND_URL` and `VITE_APP_ORIGIN`
2. `PRODUCTION_ORIGIN` in `src/config/urls.ts`
3. Strava → My API Application → **Authorization Callback Domain** (hostname only, no scheme) and **Website** (full HTTPS URL)

Then redeploy. Missing any one of the three produces an OAuth redirect mismatch.

## Environment separation

Preview deploys currently share the production Neon database. To split them, create a Neon branch from `main`, then add `DATABASE_URL` and `DATABASE_URL_UNPOOLED` in Vercel scoped to **Preview only**, and run `prisma migrate deploy` against that branch.

## Data retention (Strava 7-day rule)

The Strava API Policy states: *"You may not retain Strava Data in your cache for longer than seven (7) days."* A daily cron at 03:00 UTC calls `/api/strava/cleanup`, which deletes `Activity` rows older than the window.

**The job refuses to run until `CRON_SECRET` is set** — it answers 503 rather than defaulting to open, because an unauthenticated endpoint that deletes every athlete's cached activities is worse than a delayed purge.

`CRON_SECRET` is configured in Production as of 2026-08-08, so retention is active. A quick way to tell which state you are in: `POST /api/strava/cleanup` with no credential answers **401** when configured and **503** when not. Env var changes need a redeploy to take effect.

What survives the purge, and why it is allowed to:

| Kept | What it is |
| --- | --- |
| `SyncedActivityRef` | Opaque Strava activity id plus the kilometres credited per challenge. No sport, date, duration, route, or heart rate. Required to honour deletions (you cannot delete what you cannot identify) and to stop a re-sync double-counting purged activities. |
| `Participation.currentDistance` | Challenge progress the athlete consented to share with co-participants. This is the service itself. |

The dashboard was rebuilt around this: "Challenge Totals" is computed from participation rather than activities, the heatmap is fixed to the retained window, and streak/PB cards say which window they cover. Do not reintroduce a long-range view sourced from `Activity` — it will be empty and it will be a violation.

## Ordering hazard: token encryption

`decryptTokens()` is deliberately fail-loud — an encrypted row read by code without the key throws rather than silently returning garbage. That makes the rollout order load-bearing:

1. Set `STRAVA_TOKEN_ENCRYPTION_KEY` in Vercel (Production **and** Preview). Old code ignores it.
2. Deploy the code that understands encrypted rows.
3. **Only then** run `npm run strava:encrypt-tokens` to convert existing plaintext rows.

Running step 3 before step 2 breaks Strava sync for every connected user, because the deployed code would find `{_enc:'v1',…}` where it expects `{access_token:…}`.

Writes are fail-open in the other direction: without the key, tokens stay plaintext and everything keeps working.
