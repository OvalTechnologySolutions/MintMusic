# MintMusic API alpha

Use Node 20+, PostgreSQL and the workspace lockfile. Run commands from the repository root. This is a sandbox, not a payout, rights-clearance or production DRM system.

## Fresh local sandbox

Create a dedicated empty PostgreSQL database named `mintmusic_alpha_test`. Set `DATABASE_URL` and `DATABASE_URL_UNPOOLED` to that database. Do not point a sandbox or tests at the main application database. Use matching `INTERNAL_API_SECRET` values on the API and BFF. Do not copy live credentials or a `NEON_BRANCH=production` setting. Set `ALPHA_SANDBOX_MODE=true`, `ALPHA_INVITE_REQUIRED=true`, `ALPHA_REVIEWER_USER_IDS` to a trusted user's ID and `PUBLIC_API_URL` to the externally reachable API origin. Optionally set `ALPHA_SEED_INVITE_CODE` to a private random string of at least 24 characters. The seed stores only its digest. For a remote isolated staging database explicitly specify its database name in `ALPHA_SANDBOX_DATABASE`.

```sh
npm ci
npm run build:api
npm run db:deploy -w @mintmusic/api
npm run db:seed-alpha -w @mintmusic/api
npm run db:reconcile -w @mintmusic/api
npm run dev:api
```

Check `GET /v1/ready`, `GET /v1/capabilities` and `GET /v1/previews?sceneSlug=lagos-alte`. Demo WAV clips are generated on demand. For server-side fixture tests, use `alpha-buyer`, `alpha-seller` and `artist-lagos-alte` as `X-User-Id` with `X-Internal-Secret`; do not expose these headers to clients. For real sign-in, redeem the invite as the signed-in account via `POST /v1/alpha/redeem` with `{ "code": "…" }`. Persona switching never changes real privileges. Use the reviewer's invite API for additional accounts. The attestation/terms version is `alpha-1`.

POST wallet funding with `{ "amountCents": 500 }`, then purchase `/v1/drops/lagos-alte-drop/buy` with `{}`. Use a fresh random `Idempotency-Key` per command and retain it on retries. Integer prices are cents. Serialized balance strings are millionths of USD. A 25-cent drop credits 212500 to rights holders and 37500 to platform. The approved sandbox edition split is 80/20; do not enable live issuance. The seeded listing is `alpha-listing`. Sandbox licenses are demonstration receipts only. There is no cash-out or conversion between environments.

The API needs FFmpeg to play a bounded preview directly from the master. No preview file is uploaded or saved. Artists can set a start time with `PUT /v1/media/:id/preview` and `{ "startMs": 0 }`. The default is the first 20 seconds. Likes save a song reference and allow preview playback. Only full sessions enter listening history, with one entry per recording.

Real uploads require S3-compatible storage, Redis and a worker with FFprobe. `npm run worker` also sweeps due supporter periods. Without Redis run `npm run supporter:settle -w @mintmusic/api` periodically in the sandbox. Reconciliation is read-only and exits nonzero on discrepancies. Only enable Stripe payment processing on a separate deployment with a configured webhook secret; live card funding is disabled by default. Do not enable it for this alpha. Demo audio and mock funding never activate because a credential is missing.

## Existing installations

`db:push` now runs `prisma migrate deploy` to retain database-only invariants. Before upgrading an existing database created through Prisma push, back up and restore it to a disposable clone. Compare the clone against a fresh database with only `00000000000000_baseline` applied, checking tables, indexes, constraints, types and defaults. Resolve drift before continuing. Only on a verified match, from the API workspace run `npx prisma migrate resolve --applied 00000000000000_baseline` and then `npm run db:deploy`. Never mark the alpha migrations applied manually. Existing purchases remain valid; historical plays are not payout evidence. Use a separate sandbox database rather than importing demo balances into an upgraded installation.

## Verification

Run `TEST_WITH_DB=1 npm test` with the disposable test database configured. The integration suites provision and drop isolated random schemas. Without a test database the pure and existing tests run, but database concurrency and migration coverage is skipped. No external Stripe, storage or Redis credentials are required.

## Alpha access codes and plan preview

Run the migrations and seed the isolated sandbox, then run `npm run alpha:codes -w @mintmusic/api` in that sandbox. The issuer defaults to the seeded `alpha-reviewer` user. Set `ALPHA_CODE_ISSUER` to use another existing issuer. Keep the output private. The command prints Mint Collector, Mint Artist and Mint Creator codes with invitation IDs and expiration dates. Set `ALPHA_CREATORS_ONLY=true` to issue only the combined code. Only the hashes are stored. Each code accepts multiple testers for 30 days. Each new account gets its own membership until the code expires. Existing single-use invitations still work.

The reviewer can revoke a code through `DELETE /v1/admin/alpha/invites/:id` to stop new enrollments. Revoke individual memberships separately to end access for enrolled testers. Generating new codes leaves earlier codes valid until expiry or revocation.

Use Google OAuth on a hosted sandbox with `MINT_ALPHA_UI=true`, `ALPHA_SANDBOX_MODE=true`, `ALPHA_INVITE_REQUIRED=true` and local fixtures disabled. Generate the codes against that sandbox's database. Local demo Google sign-in opens a shared fixture selected by the code. Create an account for separate local test data.

Mint Collector ($5.99/month) unlocks the collector view. Mint Artist ($11.99/month) unlocks the artist view. Mint Creator ($17.99/month) grants both roles. Account → View plans shows the difference for upgrades, which the server checks in cents. Each component gets one sponsored period capped by alpha access. Billing is simulated and the passes do not renew automatically. Artist access does not grant human verification.

## Song gifts

Under Artist page → Music & previews, create a gift for a published single or individual album track. Each gift lasts 30 days and can be claimed by one account. Guests can listen before signing in. Completing Google sign-in from the gift page saves the song before plan selection. An artist can also redeem a gift in Account and later access it with a collector pass. A gift does not grant subscription privileges.

On a protected Vercel preview, set `MINT_ALPHA_GIFT_BASE_URL` for that preview branch to a share URL on the same origin. This URL will be shared with recipients. Use a share link intended for distribution, never a deployment automation secret. Renew preview access before it expires. The dashboard counts liked songs, distinct collectors including gifts, and completed download responses recorded since the gift migration.
