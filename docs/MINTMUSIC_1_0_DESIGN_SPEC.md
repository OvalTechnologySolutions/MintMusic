# mintmusic 1.0 — alpha design specification

**Stage 1 · proposed, not approved for build.** The coordinator covered product/brand and QA/security after two provider failures and reconciled those findings with the backend proposal. This is not three independent votes. Before Stage 2, record each independent review, objections and score against this revision; resolve objections and require every score ≥9/10. No implementation or release readiness is implied.

Inputs: supplied brand PDF (2027 filename), MVP Feature Roadmap & Technical Scope, Artist Payout, Unit Economics & Collector Market Model, PMF Summary Data 2026 and the T3 prompt kit. Prioritize a listener discovering a niche artist and taking a measurable action, not catalog size. The first acceptance journey is Lagos Alté → 20-second preview → confirmed $0.25 collection → full play → artist earnings.

## Product and brand

| Surface | Change and acceptance condition |
| --- | --- |
| `apps/web/app/layout.tsx`, `globals.css` | Replace Urbanist, Work Sans, Manrope and Plex font bindings with Outfit 300 for display, 600 for emphasis, Inter for body, controls and tabular figures. Map legacy variables and Tailwind aliases to the same tokens. Update title, social metadata, manifest and landing copy to lowercase `mintmusic` and “fresh pressings, every day.” |
| `components/mint/brand` (paths below relative to `apps/web`) | Preserve vinyl geometry. Replace the logo's Manrope 800 and unconditional mint first half. On dark, use mint `#7FC7A5` + white `#FCFDFD`; on light, deep green `#142323` + black `#000000` with dark rim. Never set “music” in mint or mint text on white/light grey. |
| `ui/primitives.tsx`, player and sheets | Charcoal `#2D3033` surfaces, grey `#616161` secondary text on white, light grey `#E0E1E1` dividers, beige `#E8E0D4` paper, gold `#C9A55C` only for premium/limited accents. Dark text on mint buttons. Audit SVG fills, inline styles and focus/disabled states, not just root tokens. |
| `MintApp.tsx`, `landing`, `lib/store.tsx` | Keep the shell, `MintProvider` and `PlaybackProvider`. Load session → cohort → profile/onboarding → feed and collection. Distinguish loading, signed out, invite required, empty, offline and retry. Clear playback and private caches on identity or role change. Keep only device preferences locally; never import local ownership, uploads, role or balances. No seed fallback on API error. |
| `discovery`, `lib/playback.tsx`, `lib/audio.ts` | One audible player. Play the artist-selected region of the original recording or its first 20 seconds. Cancel stale fetches on filter change, discard expired URLs and ignore stale play completions. When the preview ends, count down three seconds before moving to the next song. Hold automatic advancement during checkout. After confirmation, continue the authorized full song at the preview offset plus elapsed playback. Owned songs play in full on later visits. Liked songs always start with a preview. Surface autoplay retry, pause and reduced motion. |
| `discovery`, `collection`, `profile/WalletCapability.tsx` | Filter by city + micro-genre, tempo, mood and freshness. Offer save, join scene and fewer like this. Separate free saves, purchased content and transferable editions. Show USD balance, price, remaining funds, edition number, perks, provenance, seller proceeds and fees before confirmation. No blockchain connection required. Never treat a swipe as payment. |
| `artist/ArtistExperience.tsx`, `UploadReleaseSheet.tsx` | Show processing, retry, proof review, rights and preview selection before publish. Show city demand as a map plus accessible ranked table and separate sales from net earnings. Preview a 9:16 captioned preview; allow export only for authorized media, with download fallback when native share is unavailable. |
| `app/epk/[slug]/page.tsx` | Public published profile: bio, press photos, highlights, rider, releases, aggregated top cities, booking form and eligible license offers. Drafts return 404. Preserve buyer intent across sign-in; require explicit terms acceptance. Confirmation links to the buyer's timestamped receipt. |
| `components/mint/alpha` | Persistent `ALPHA SANDBOX` label on every simulated surface including checkout and receipts. Show cohort, allowed role switcher and feedback drawer. Preview diagnostics before submission, restore focus on close and retain draft on error. |

## Shared contracts and service boundaries

Builder A exports DTOs from `packages/shared/src/index.ts` before UI integration. Builder B mirrors the following Express `/v1` paths under Next `/api` using explicit route handlers, not a generic proxy. Reuse existing catalog, collection, Stripe and creator modules. Public reads use `apiPublic`; private calls use `apiAsUser`. Never forward arbitrary headers: inject session identity and internal secret last. Enforce same-origin mutations at the BFF and authorization again in Express. No private response caching.

Use opaque IDs, UTC ISO timestamps, integer USD cents for offers, decimal strings for signed microdollar balances and `{items,nextCursor}` pages (stable timestamp + ID, default 20, max 50). Replace `lib/bff.ts` message matching with typed upstream status and `{code,message,requestId}`. Preserve 401/403/404/409/422/429/503 and retry timing. Stream PDF bytes separately from JSON. Reject unknown mutation fields; never accept a beneficiary, role grant or computed price from checkout clients.

| API suffix and method | Data contract and authority |
| --- | --- |
| `GET /alpha/me`, `POST /alpha/redeem`, `POST /alpha/role` | Session → `AlphaContext {mode,cohort,allowedRoles,activeRole}`; redeem `{code}` once; select `{role}` only from server grants. |
| `GET /scenes`, `GET /scenes/:slug`, `POST/DELETE /scenes/:slug/membership`, `GET /previews` | `SceneSummary`, membership and `PreviewItem {releaseId,trackId,title,artist,verified,coverUrl,sceneSlug,city,genre,bpm,mood,freshness,durationMs,fullAccess}`. Filter before cursor pagination. Featured slots require current human verification. |
| `PUT /media/:id/preview`, `GET /media/:id/status`, `PUT /catalog/releases/:id/rights` | Owner submits `{startMs}` or `{termsVersion,attested,splits}`. Enforce 20,000 ms within measured duration and 10,000 basis points across rights holders. Store the offset on the recording. |
| `POST /playback/sessions`, `POST /collection/plays` | `{releaseId,trackId,kind,parentPreviewSessionId?}` → scoped token, session ID, preview start in milliseconds and expiry. `{sessionId,eventId,cumulativeMs}` → `{acceptedMs,payoutEligible}`. Keep existing playback-token route as a wrapper. |
| `POST /verification`, `GET /verification/me`, `PATCH /admin/verifications/:id` | Private proof clip or verified profile plus versioned attestation → pending. Separate reviewer approves, rejects or revokes with audit reason. No self-review; revoke featured placement immediately. |
| `GET /analytics/heatmap`, `GET /analytics/earnings` | Creator only; 7/30/90-day city and country counts, distinct listeners, conversions and earnings by channel. Use coarse opt-in location, not precise coordinates; suppress cells below five distinct listeners. |
| `GET/PUT /epks/me`, `GET /epks/:slug`, `POST /epks/:slug/inquiries`, `GET/PATCH /bookings[/:id]` | Reserve `me`. Public read and bounded inquiry submission only for published, enabled profiles. Return inquiry ID, not contact data. Only the owning artist can read or update inquiries. |
| `GET /wallet`, `POST /wallet/top-ups`, `POST /drops/:id/buy` | Wallet summary and paged history; `{amountCents:500 or 1000}` → pending or posted funding; purchase one song for $0.25 with `{}` for singles or `{trackId}` for albums and EPs → transaction, entitlement and balance. |
| `POST /series/:id/buy`, `GET /editions/:id`, `POST /editions/:id/listings`, `POST /listings/:id/buy`, `DELETE /listings/:id` | Return serial/supply, pseudonymous history and active offer. Owner sets resale price; buyer confirms offer version. Stale offers return 409 without debit. |
| `POST /licenses`, `GET /licenses/:id/receipt.pdf` | `{trackId,tier,licensee,project,termsVersion}` → immutable license ID and receipt path. Buyer only. |
| `GET/POST/DELETE /supporter-pass` | Status, subscribe and cancel at period end. Show next charge, pool and eligible listening breakdown. |
| `POST /alpha/feedback`, `POST /alpha/events` | Validated diagnostic report → feedback ID; bounded event batches deduplicated by event ID. Neither endpoint posts money. |

## Persistence and economic rules

Extend `apps/api/prisma/schema.prisma`. Baseline the existing schema before additive migrations; compare a restored database to the baseline before marking it applied. Test both empty and populated databases. CI must deploy versioned SQL, not rely on `db push` for partial indexes or deferred triggers.

- Link `Scene` and `SceneMembership` to existing releases/users. Store the selected preview start on `MediaAsset`. Verify object size, MIME and decoded duration before publishing. Serve only the chosen region from the master at playback time. Never claim placeholder manifests are DRM-ready.
- Persist the exact generated token session ID as `PlaybackSession.id`. Bind events to user, track, kind and expiry. Deduplicate event IDs and cap positive progress deltas by server elapsed time and track duration. Legacy unauthenticated progress is never payout evidence. Persist `HumanVerification`, `ArtistEpk` (unique slug), `BookingInquiry` and versioned release splits separately from creator approval.
- `WalletAccount` separates spending, artist payable, seller payable, platform, clearing, pending allocation and subscriber escrow. `WalletTransaction` has a unique actor + operation + idempotency key and request hash. `WalletEntry` stores signed `BIGINT` micros (1 USD = 1,000,000). At commit require at least two nonzero entries, one currency/environment and zero sum. Restrict deletion, forbid edits and reverse by linked compensating journal only.
- Require `Idempotency-Key` for financial commands. Retain it across retries; same command returns original result, changed body returns 409. In one serializable transaction lock resource and accounts in stable order, recheck availability and funds, post entries and update entitlement/owner and receipt. Retry serialization failures within a bound. Never allow negative spendable balances. Reconcile projections to entries after each test.
- Keep each `Purchase` unique by collector, release and song key. An empty key preserves prior whole-release grants. Use distinct `DropEntitlement`, `CollectorSeries`, `CollectorEdition`, `CollectorListing`, append-only `CollectorTransfer` and `SyncLicense` records. No permanent release purchase from resale. Snapshot terms, beneficiary splits, price and transaction ID at sale.

| Event | Expected balanced posting |
| --- | --- |
| $5 or $10 top-up | Clearing → spending once. Never charge a card per drop. No sandbox withdrawals or conversion to real balances. |
| $0.25 song | Debit 250,000 micros; credit 212,500 artist and 37,500 platform. Unlock only after commit. |
| Primary edition | 80% artist, 10% platform, **10% unassigned**. For a $3 sandbox sale post $2.40/$0.30/$0.30; hold the last amount in non-spendable suspense. Block live sales until the beneficiary is approved. |
| Resale | $5 → $4.25 seller, $0.50 original artist and $0.25 platform on every transfer. |
| Micro-sync | $35 creator or $100 commercial → 80% artist / 20% platform. Require verified, rights-attested, sync-enabled track. Freeze grant, buyer, project, UTC time and terms for regenerated PDFs marked “DEMO — NO LICENSE GRANTED” in sandbox. |
| Supporter Pass | $5.99 per subscriber per month; sandbox net = gross. Escrow 4,193,000 micros (70%), platform 1,797,000. Split only that subscriber's escrow by eligible listening milliseconds, then frozen rights shares. |

Freeze supply and price at publication: discovery $1.99–4.99 (100–500), core $7.99–14.99 (25–100). Unique series + serial; assign lowest available under lock, one primary per buyer per series. One active listing per edition via partial unique index. Reject seller/creator buys, listing within 24 hours, reacquisition within 30 days and more than five resales per party per rolling day. Derive Early Discoverer and First-Call badges and opt-in leaderboard from immutable acquisition order, not trading volume. No copyright transfer.

Use `SupporterSubscription`, unique `MonthlyPayoutPool(subscriptionId,periodStart)` and `PayoutAllocation`. Lock and settle once per UTC anniversary period; split intervals crossing boundaries. Exclude previews, concurrent playback, synthetic telemetry, self-streams, unverified artists and repeats beyond 20 plays/track/day. Allocate rounding residue by largest remainder with stable ID tie-break. Refund an empty pool to its subscriber in sandbox. Insufficient renewal funds → past due, no new pool. Live net deductions and zero-listen policy require sign-off.

## Alpha isolation and verification

1. Require explicit server `ALPHA_SANDBOX_MODE=true`, a nonproduction deployment and an allowlisted isolated database. Reject conflicting live credentials or production targets at startup and seed time. Missing credentials alone never activate simulation. Keep `/health` for liveness; add readiness returning 503 without required DB/migrations. Extend `/capabilities` with effective mode and provider availability, never secrets. Disable unavailable live operations rather than substituting demo success.
2. Store hashed, expiring `AlphaInvite` codes with atomic redemption and unique `AlphaMembership` per cohort/user. Enforce expiry and revocation on every protected API, including existing purchase and playback paths. Switch only between granted listener, verified artist fixture and buyer personas; never grant admin or mutate real verification. Apply shared rate limits to redemption, inquiries, feedback and funding (initially 5/minute per actor and IP per operation); return 429 with retry time.
3. Use local rights-cleared fixture clips only for explicitly marked demo assets. When Redis is absent, process fixture jobs inline through the same state transitions. Simulated funding uses the real posting service. Preserve raw webhook handling before JSON parsing; verify signature, mode, paid status, currency, amount and internal funding reference. Deduplicate provider event and payment IDs. Never credit a redirect. Keep existing release fulfillment separate.
4. `AlphaFeedback` stores bounded user text, route template, server-derived role/cohort, pseudonymous session ID and last five sanitized API codes. Exclude query strings, headers, bodies, proof, contact details and signed URLs. Restrict triage to reviewers; purge diagnostics after 30 days. Track distinct preview starts linked to full starts within 60 seconds (target ≥25%), swipe-to-playing p95 (<250 ms warm mobile), and unique completed drop buyers / unique offer viewers. Separate cold starts, errors and seeded traffic.
5. `db:seed-alpha` upserts stable fixture IDs into an isolated DB: Lagos Alté, Mexico City Indie, Austin and London Garage; 12+ playable tracks, verified and pending artists, published EPKs, suppressed and visible city counts, exclusive drops, both edition tiers, aged resale listings, two buyers and funded wallets. Use unique seed journal keys. Reruns must not refill spent funds, reset ownership or reopen invites. Supply test codes outside source control.

## Ownership and checking gate

| Owner | Exclusive paths and sequence |
| --- | --- |
| A — backend | `packages/shared/**`, `apps/api/**` including migrations, worker, `prisma/seed-alpha.ts` and API tests. Publish DTOs and fixtures first. |
| B — frontend | `apps/web/**` including BFF, brand, playback and web tests. Consume A's exports; request contract changes through A. |
| C — integration | Root `package.json`, `package-lock.json`, `.env.example`, `.github/workflows/ci.yml`, `tests/e2e/**`, `playwright.config.ts`, `docs/ALPHA_TEST_RUNBOOK.md`. Wire root seed command to A's script. Regenerate lockfile after workspace manifests settle. |
| Coordinator | This spec, contract disputes and integrated gate. No parallel edits to shared files. |

On disposable Postgres 16 run `npm ci`, `npm run build -w @mintmusic/shared` (remove CI's `|| true`), `npx prisma validate` and `npx prisma migrate deploy` from `apps/api`, then root `npm run db:generate -w @mintmusic/api`, `npm run db:seed-alpha` twice, `npm run lint:web`, `npm test`, `npm run build:api`, `npm run build:web` and the integrated Playwright suite. No skipped assertions. Record exact counts, timings, fixture revision and failure artifacts without secrets.

| Check | Required evidence |
| --- | --- |
| Access and discovery | Redeem → onboard → filter → prefetch two → swipe → full play. Verify audio starts, parent session and conversion once. Reject duplicate/expired invites, unauthorized switches and cross-account reads. |
| Wallet and Stripe | Fund → buy → reload → verify entitlement and exact DB entries. Race duplicate keys and overspend; reject changed payload, invalid signature, duplicate payment credit, wrong mode and unbalanced SQL. |
| Market | Race last serial and competing resale buyers. Assert one winner, one transfer, owner-only access and exact fees. Advance a controlled test clock 24 hours before listing, never bypass the cooldown. |
| Artist and buyer | Verify proof review/revocation, suppressed heatmap cells, public EPK → persisted inquiry → license → download PDF after title edit. Reject another buyer's receipt request. |
| Pass and feedback | Two disjoint listener histories, empty pool, replayed progress, rounding and repeated settlement. Submit feedback, assert persisted redaction. Test unavailable DB, missing services and production sandbox rejection. |
| Visual and accessibility | Mobile and desktop checks for computed fonts and colors, both logo grounds, focus order, keyboard alternatives, reduced motion, screen-reader labels and no unexpected console errors or HTTP 5xx. Report measured warm p95 separately from conversion goals. |

## Cross-review record

- **Product vs backend:** the backend proposal assigns 20% to platform on primary sales. The economics table names only 10%; retain the discrepancy visibly in sandbox and block live issuance. Do not reuse release ownership for editions.
- **Security vs UX:** public EPK sharing must not expose tester identities, private proofs or buyer receipts. Public read/inquiry is an explicit exception, not an unauthenticated checkout. Sandbox role switching cannot confer real permissions.
- **QA vs backend:** `db push` cannot be the sole check for SQL-only financial constraints. Verify migrations and concurrent transactions on Postgres. A real waiting period conflicts with fast resale smoke tests; control time, not authorization.
- **December 14, 2026 — backend proposal:** The user endorsed Seat 2's standalone plan. This was not a review of the combined revision or an explicit decision on the disputed primary-sale split.
- **Pending:** independent scoring of this combined revision. No consensus score recorded.
