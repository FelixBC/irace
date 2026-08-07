# Architecture

How the pieces fit and which boundaries matter. For running it, see [DEPLOYMENT.md](./DEPLOYMENT.md).

## Runtimes

Three, and mixing them up is the most common source of bugs here:

| Runtime | Code | Rules |
| --- | --- | --- |
| Browser | `src/` | Anything here is public. No secrets, no Strava tokens. |
| Serverless (Node) | `api/`, `server/` | Holds every secret. Stateless between invocations. |
| Shared | `shared/` | Imported by both — must stay dependency-free and runtime-agnostic. |

`src/` and `api/`+`server/` are **separate TypeScript projects** (`tsconfig.app.json` and `tsconfig.api.json`). `npm run typecheck` runs both. Keeping them apart is what stops browser code importing a module that reads `process.env`.

## The Strava token boundary

The single most important invariant in this codebase:

> **Strava OAuth tokens never reach the browser.**

`/api/auth/session` returns `hasStravaLink: boolean` — derived from `u.stravaTokens != null` — and never the tokens themselves. The Zod schema in `src/schemas/apiResponses.ts` has no token fields, so a server regression that started sending them would fail validation rather than quietly leak them.

Every Strava read is proxied: the browser calls our API (`src/services/stravaProxy.ts`), and the server attaches tokens, refreshes them when expired, and talks to Strava. There is deliberately no client-side Strava HTTP code left — `src/lib/strava.ts` and `src/services/stravaDataService.ts` were deleted for this reason. Don't reintroduce them.

At rest, tokens are encrypted with AES-256-GCM (`server/stravaTokenCrypto.ts`) when `STRAVA_TOKEN_ENCRYPTION_KEY` is set. Encryption is fail-open on write (no key → plaintext, still works) and fail-loud on read (encrypted row + no key → throw). See the ordering hazard in DEPLOYMENT.md.

## API surface

12 serverless functions — **exactly the Hobby plan ceiling**. New routes go inside existing handlers, not new files.

| Route | Methods | Notes |
| --- | --- | --- |
| `api/auth/[action]` | POST | `exchange`, `refresh` |
| `api/auth/session/` | GET | Returns user + `hasStravaLink` |
| `api/auth/logout` | POST | Revokes the refresh token |
| `api/auth/strava/callback` | GET | OAuth redirect target |
| `api/challenges/` | GET POST DELETE | Collection; `?id=` serves a single challenge from the DB |
| `api/challenges/taunts` | GET POST | |
| `api/challenges/user/[userId]/` | GET | Bearer required; only when session user matches `userId`. Includes `myProgress` (0–100). |
| `api/users/[userId]/stats` | GET | Profile dashboard aggregates |
| `api/user/` | POST DELETE | Profile update; DELETE is account deletion |
| `api/strava/[action]` | POST/GET | `sync`, `disconnect`, `recent-activities` |
| `api/strava/webhook` | GET POST | GET = subscription handshake, POST = activity events |
| `api/push/[action]` | POST | `subscribe`, `unsubscribe` |

## Auth

Custom tokens, **no next-auth**:

- **Access token** — 15-minute JWT, signed with `AUTH_SESSION_SECRET`.
- **Refresh token** — 30-day opaque token, stored hashed.

Both live in `sessionStorage` (`src/lib/sessionStore.ts`): survives F5 in the same tab, gone on tab close. Deliberately not `localStorage`.

`authFetch` in `src/lib/apiClient.ts` is the only way authenticated requests should be made — it injects the Bearer token and transparently refreshes an expired access token.

## Data

Prisma over PostgreSQL. Models: `User`, `Account`, `Session`, `Challenge`, `Participation`, `Activity`, `ChallengeTaunt`, `PushSubscription`, `VerificationToken`, `RateLimitBucket`, `Avatar`.

Each serverless handler creates a **fresh** client via `createFreshPrismaClient()` (`server/prisma.ts`) and calls `$disconnect()` in a `finally` block. No global shared instance — a connection held across invocations exhausts the pool.

## Server modules

`server/` is 21 TypeScript modules (plus 10 test files). The ones worth knowing:

| Module | Responsibility |
| --- | --- |
| `authTokens.ts` / `authSession.ts` | Issue, verify, and rotate tokens |
| `rateLimit.ts` | Postgres-backed limiter (`RateLimitBucket`). Falls back to per-instance memory with a logged warning if the table is missing. |
| `stravaLedger.ts` | Dedup, credit reversal, and the 7-day retention purge. `Activity` is a transient cache; `SyncedActivityRef` is the durable record of what was counted. |
| `stravaTokenCrypto.ts` | AES-256-GCM at rest |
| `stravaTokenRefresh.ts` | Refreshes expired Strava tokens |
| `stravaHandlers.ts` / `stravaActivities.ts` | Strava reads and activity mapping |
| `stravaWebhookProcessor.ts` | Webhook event handling |
| `cors.ts` | **Fails closed** — no ACAO header when no allowlist is configured |
| `logger.ts` | JSON in production, human-readable in dev, recursive key-based redaction of tokens/cookies |
| `observability.ts` | Sentry init; no-op until `SENTRY_DSN` exists |
| `safePath.ts` | Path traversal guard |
| `challengeLifecycle.ts` | Status transitions |
| `myChallengeProgress.ts` | Progress computation |

`shared/stravaSportType.ts` maps Strava `type`/`sport_type` strings to the Prisma `Sport` enum. Imported from both runtimes, so it stays dependency-free.

## Frontend

React 18 + Vite, `react-router-dom` v7, Tailwind, framer-motion. All ten routes are lazy-loaded in `src/App.tsx` behind a `Suspense` fallback, wrapped in `ErrorBoundary` → `ThemeProvider` → `ToastProvider` → `AuthProvider`.

Every API response the frontend consumes is validated through a Zod schema in `src/schemas/apiResponses.ts`. This is a security boundary, not a formality — it's what enforces the token invariant above.

UI strings go through `t()` (i18next, English + Spanish, `src/i18n/`). Language is detected from `localStorage['irace.lang']` then the browser, falling back to English.

## Tests

Vitest, 49 tests across 12 files: `server/*.test.ts`, `shared/*.test.ts`, `src/schemas/apiResponses.test.ts`. They cover pure helpers and security-relevant logic — token crypto, rate limiting, CORS, redaction, path safety, webhook processing.

API routes have no HTTP-level tests yet; they're exercised manually or in preview.

## Quality gate

```bash
npm run verify   # typecheck (both projects) + lint + tests
```

Plus `npm run compliance`, which enforces Strava brand rules mechanically (asset paths, no raw Strava-orange hex outside an allowlist, "Strava" never as an `<h1>`). CI runs both, plus a build, on every push and PR to `main`.
