# Agent / contributor guidance

For Claude Code, Cursor agents, and humans alike.

## Quick rules

Before every `git commit` or `git push`, from the repo root:

```bash
npm run verify      # typecheck + lint + tests
npm run compliance  # Strava brand rules
```

Fix all failures before committing. Do not bypass with `--no-verify` without an explicit, documented reason.

## Stack

- **Frontend:** React 18 + Vite + Tailwind + framer-motion, react-router-dom v7 (client-side SPA)
- **Backend:** Vercel serverless functions under `api/` (TypeScript, `@vercel/node`)
- **Database:** PostgreSQL via Prisma, Neon in production
- **Auth:** Custom JWT access tokens + opaque refresh tokens — **no next-auth**
- **External:** Strava OAuth + activity sync + webhooks

## Project layout

```
api/        Vercel serverless handlers (one file = one function)
server/     Server-side modules (auth, prisma, logger, rate limit, Strava, crypto)
src/        React application
  components/
  context/  AuthContext, ThemeContext, ToastContext
  lib/      apiClient, sessionStore, logger, observability, pushNotifications
  schemas/  Zod schemas validating every API response
  services/ Client-side API wrappers
  config/   API endpoints, canonical URLs, consent copy
  i18n/     i18next setup + en/es locales
shared/     Code imported by BOTH runtimes — keep dependency-free
prisma/     Schema and migrations
scripts/    One-off Node/tsx scripts
```

## Invariants — breaking these is a bug, not a style choice

**Strava tokens never reach the browser.** `/api/auth/session` returns `hasStravaLink: boolean`, never the tokens. All Strava calls are proxied through our server (`src/services/stravaProxy.ts` → our API → Strava). There is deliberately no client-side Strava HTTP code; don't add any. The Zod schemas enforce this — don't add token fields to them.

**The function count is capped at 12.** Vercel's Hobby plan allows 12 serverless functions and `api/` contains exactly 12. Add routes as query-param or method branches inside an existing handler — that's why single-challenge reads live in `api/challenges/index.ts` under `?id=`.

*Every* file under `api/` becomes a function — tests and helpers included, not just route handlers. Route tests live in `server/routes/`. This fails at `patchBuild`, **after** a fully successful build, so the logs read clean while the deployment is dead. `npm run check:functions` (part of `verify`) catches it before you push.

**Session storage, not local storage.** Auth tokens live in `sessionStorage` via `src/lib/sessionStore.ts` — survives F5 in the same tab, cleared on tab close. Don't move to `localStorage`.

**`authFetch` for every authenticated call.** `src/lib/apiClient.ts` injects the Bearer token and handles silent access-token refresh. Bypassing it means a request that won't recover from an expired token.

**A fresh Prisma client per invocation.** Use `createFreshPrismaClient()` (`server/prisma.ts`) and `$disconnect()` in a `finally`. Never share a global instance across functions — held connections exhaust the Neon pool.

**Validate every response with Zod.** Anything the frontend consumes goes through a schema in `src/schemas/apiResponses.ts`. This is a security boundary, not ceremony.

**`Activity` is a 7-day cache, never a history.** The Strava API Policy forbids retaining Strava Data beyond seven days, and a cron purges it. Anything that must outlive that window is derived from data we are allowed to keep — challenge participation, and `SyncedActivityRef` (an opaque id plus the kilometres credited). Never dedup or reverse against `Activity`: after a purge a cache miss does not mean "never seen", and treating it that way double-counts progress. Never build a long-range view from it either.

**No `console.log`.** Use `createLogger` from `server/logger.ts` (backend) or `src/lib/logger.ts` (frontend). The server logger redacts token-shaped keys recursively; `console.log` does not.

**No user-facing hardcoded strings.** Everything goes through `t()` with keys in `src/i18n/locales/{en,es}.json`. Both files must stay in sync.

**Comments explain *why*, never *what*.** If the code already says what it does, the comment is noise that will later be wrong.

## TypeScript

Two separate projects — keep them separate:

| Config | Scope |
| --- | --- |
| `tsconfig.app.json` | React frontend (`src/`) |
| `tsconfig.api.json` | Serverless + shared (`api/`, `server/`, `shared/`) |

`npm run typecheck` runs both. The split is what prevents browser code from importing a module that reads `process.env`.

## Running locally

```bash
npm install   # runs prisma generate via postinstall
npm run dev   # Vite dev server, frontend only
```

API routes need the Vercel CLI (`vercel dev`) and a `.env` — see `.env.example` and [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Hazards worth knowing

- **Token encryption rollout is order-dependent.** `decryptTokens()` is fail-loud. Set the key → deploy → *then* run `npm run strava:encrypt-tokens`. Reversing the last two breaks Strava sync for every connected user. Details in DEPLOYMENT.md.
- **Rate limiting degrades silently.** Without the `RateLimitBucket` table, the limiter falls back to per-instance memory and logs a warning. Working ≠ distributed.
- **CORS fails closed.** With neither `ALLOWED_ORIGINS` nor `FRONTEND_URL` set, no `Access-Control-Allow-Origin` is sent at all.
- **Preview deploys currently share the production database.** Until a Neon preview branch exists, preview writes hit prod data.

## Secrets

Never read, print, or commit secrets. `.env` and `.env.*` are gitignored (`.env.example` is not). If a secret would enter a file or a transcript, stop and say so.
