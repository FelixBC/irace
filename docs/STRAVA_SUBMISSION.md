# Strava Developer Program — submission pack

Everything for applying to, or re-applying to, Strava's developer review: copy to paste, scope justification, the screenshot set, and the pre-flight checks. Merges the former `STRAVA_REVIEW.md` and `STRAVA_RESUBMISSION.md`.

For the *rules* this app must satisfy and the outstanding risk register, see [STRAVA_COMPLIANCE.md](./STRAVA_COMPLIANCE.md). This document is internal guidance, not legal advice.

**Product name:** **iRace** — never "Strava" in the product name; Strava's guidelines require a distinct identity.
**Production:** https://iraceapp.vercel.app · [privacy](https://iraceapp.vercel.app/privacy) · [terms](https://iraceapp.vercel.app/terms)
**Support email:** set via `VITE_SUPPORT_EMAIL` (rendered in footer and Privacy Policy).

## 1. Copy to paste

**Short description (one line):**

> Invite-only group fitness challenges: friends sync Strava activities into shared goals. No public Strava-wide leaderboard; progress is only visible among participants in the same challenge.

**Longer description:**

> **iRace** lets a small group run private challenges (running, cycling, etc.) with a shared goal — e.g. distance over a date range. Users sign in with Strava OAuth. We read each athlete's activities to compute progress toward the challenge goals they joined. Other users only see **aggregated challenge stats** (distance toward the goal) and **display name / avatar** inside **that** challenge — not their full Strava feed or global rankings across all Strava users.

**Use-case field, if they ask for more detail:**

> **iRace** is an invite-only group fitness app. Users connect with **Strava OAuth** (`read`, `activity:read_all`). We use Strava **activities** (distance/time within the challenge window, sport type) to compute **per-user progress** toward a **shared challenge goal** among people who joined the same invite link. We display **Strava-derived metrics** on a **challenge race / leaderboard** view, and the athlete's **Strava profile name and avatar** when connected. **We do not** show a user's full Strava activity feed to other users — only **aggregated challenge stats** and **identity** inside that challenge, after **explicit consent** on join/create. Users can **disconnect** in Settings; we honor deauthorization per our Privacy Policy.

If there's a character limit, keep the first two sentences plus consent and disconnect.

**How this differs from Strava's own product:**

> **iRace** does not replicate Strava's global social graph, segment leaderboards, or Strava's official Challenges product at platform scale. We are a **narrow, opt-in tool** for **invite-only groups** who already know each other — closer to a private spreadsheet with automatic Strava sync — implemented with explicit consent before joining or creating a challenge.

## 2. Scopes

**Requested:** `read`, `activity:read_all`

| Scope | Justification |
| --- | --- |
| `read` | Baseline OAuth scope; public profile context required by Strava's web OAuth flow. |
| `activity:read_all` | Challenge totals must include activities the athlete marked **private** in Strava, so in-app progress matches what they see in Strava for the same period. Used only for users who join or create a challenge and consent; raw private feeds are never exposed to other users — only aggregated metrics inside that challenge. |

If pressed further:

> Without `activity:read_all`, a user's challenge progress would silently disagree with their Strava totals whenever activities are private, which breaks trust in a distance-based challenge product.

## 3. Data handling

- **Client secret is server-only.** Token exchange and refresh happen server-side; the browser never receives Strava tokens. `/api/auth/session` returns `hasStravaLink: boolean`, never the token pair.
- **At rest:** Strava tokens are encrypted with AES-256-GCM when `STRAVA_TOKEN_ENCRYPTION_KEY` is configured.
- **Deauthorization:** Profile → Settings → **Disconnect** calls Strava's `POST /oauth/deauthorize`, clears `User.stravaTokens`, and deletes that user's `Activity` rows. Documented in `/privacy`.
- **Consent:** Joining and creating both require explicit acknowledgement, stored with timestamps — `Participation.challengeDataConsentAt` and `Challenge.creatorParticipantSharingAckAt`.
- **Attribution:** Footer links to Strava and the [Strava API Agreement](https://www.strava.com/legal/api).
- **Rate limits / caching, if asked:** We fetch activities per user when needed for challenge views and sync, not bulk harvesting. We store minimal derived data tied to challenges, and remove per-user synced activities on disconnect.

## 4. Screenshots

Strava has rejected packs that buried the relevant screens behind long Privacy/Terms captures. **Lead with the leaderboard and profile.** Only include screens where Strava-sourced or Strava-derived data is actually visible.

| # | Screen | What must be visible | Caption |
| --- | --- | --- | --- |
| A | OAuth authorize (on strava.com) | App name **iRace**, scopes `read` + `activity:read_all`, redirect to the production domain | *Shows the Strava authorization screen for the iRace app, including requested API scopes used only after the user connects.* |
| B | Profile — connected | Athlete **name** + **avatar** from Strava, "Connected" state | *Shows the athlete display name and profile image supplied by Strava, and the in-app connected state.* |
| C | Settings — Strava | **Disconnect** control, connection state | *Shows where the user can disconnect Strava and manage the integration.* |
| D | Race / leaderboard | Per-participant **km from synced Strava activities**, multiple participants, **non-zero** | *Shows per-participant distance derived from Strava activities synced for this challenge window; visible only among participants in this invite.* |
| E | Join / create consent | Copy naming **Strava**, **activities**, **aggregated** visibility | *Shows explicit user acknowledgement before Strava data is used for challenge progress visible to other participants.* |

Before exporting the PDF:

- [ ] **D has real non-zero kilometres.** This is the one reviewers actually look for.
- [ ] B shows a genuinely connected account with your Strava name and avatar.
- [ ] A shows the **current** app name and scopes, not an old build.
- [ ] Label the production hostname if the URL bar isn't in frame.

Final PNGs go in `docs/strava-submission-screenshots/`. Assemble images + captions in any editor and export to PDF.

## 5. Reviewer test plan

1. Open `/privacy`; confirm contact email and Strava attribution.
2. Click **Connect Strava**; authorize.
3. **Create a challenge:** acknowledge participant visibility; note the invite link.
4. **In a second account or incognito:** open the invite link, accept consent, join.
5. Open the **race** view; confirm progress behavior.
6. **Profile → Settings → Disconnect:** confirm Strava shows the app removed and the app shows "Not connected" after refresh.

## 6. Strava app settings

In [My API Application](https://www.strava.com/settings/api):

1. **Authorization Callback Domain** — **hostname only**, no scheme, no path: `iraceapp.vercel.app`. This permits any path on that host, including `/api/auth/strava/callback`.
2. **Website** — `https://iraceapp.vercel.app`

`localhost` and `127.0.0.1` are always permitted for local dev. Production must use the domain above or Strava rejects the authorize call.

**Verify before touching a browser** (substitute your client id):

```bash
curl -sS -o /dev/null -w '%{http_code}\n' \
  "https://www.strava.com/oauth/authorize?client_id=CLIENT_ID&redirect_uri=https%3A%2F%2Firaceapp.vercel.app%2Fapi%2Fauth%2Fstrava%2Fcallback&response_type=code&scope=read%2Cactivity%3Aread_all"
```

- **302** → correct; redirecting to Strava login.
- **400** with `"field":"redirect_uri","code":"invalid"` → fix the callback domain in Strava and save.

`FRONTEND_URL` and `VITE_APP_ORIGIN` on Vercel must both resolve to `https://iraceapp.vercel.app`, so the browser and the server token exchange send an identical `redirect_uri`.

## 7. Pre-flight

- [ ] Migrations applied in production (consent fields, rate-limit bucket).
- [ ] All env vars set on Vercel; redeployed. See [DEPLOYMENT.md](./DEPLOYMENT.md).
- [ ] Callback domain verified with the curl above.
- [ ] `npm run compliance` passes.
- [ ] Open risks in [STRAVA_COMPLIANCE.md](./STRAVA_COMPLIANCE.md) §3 resolved or consciously accepted.
- [ ] Screenshot set captured fresh, with non-zero leaderboard data.

## Related

- [STRAVA_COMPLIANCE.md](./STRAVA_COMPLIANCE.md) — the rules and the risk register
- [STRAVA_WEBHOOK.md](./STRAVA_WEBHOOK.md) — webhook subscription setup
- [DEPLOYMENT.md](./DEPLOYMENT.md) — env vars and the canonical hostname
