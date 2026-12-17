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

Check `GET /v1/ready`, `GET /v1/capabilities` and `GET /v1/hooks?sceneSlug=lagos-alte`. Demo WAV clips are generated on demand. For server-side fixture tests, use `alpha-buyer`, `alpha-seller` and `artist-lagos-alte` as `X-User-Id` with `X-Internal-Secret`; do not expose these headers to clients. For real sign-in, redeem the invite as the signed-in account via `POST /v1/alpha/redeem` with `{ "code": "…" }`. Persona switching never changes real privileges. Use the reviewer's invite API for additional accounts. The attestation/terms version is `alpha-1`.

POST wallet funding with `{ "amountCents": 500 }`, then purchase `/v1/drops/lagos-alte-drop/buy` with `{}`. Use a fresh random `Idempotency-Key` per command and retain it on retries. Integer prices are cents. Serialized balance strings are millionths of USD. A 25-cent drop credits 212500 to rights holders and 37500 to platform. The approved sandbox edition split is 80/20; do not enable live issuance. The seeded listing is `alpha-listing`. Sandbox licenses are demonstration receipts only. There is no cash-out or conversion between environments.

Real uploads require S3-compatible storage, Redis and a worker with FFmpeg and FFprobe. `npm run worker` also sweeps due supporter periods. Without Redis run `npm run supporter:settle -w @mintmusic/api` periodically in the sandbox. Reconciliation is read-only and exits nonzero on discrepancies. Only enable Stripe payment processing on a separate deployment with a configured webhook secret; live card funding is disabled by default. Do not enable it for this alpha. Demo audio and mock funding never activate because a credential is missing.

## Existing installations

`db:push` now runs `prisma migrate deploy` to retain database-only invariants. Before upgrading an existing database created through Prisma push, back up and restore it to a disposable clone. Compare the clone against a fresh database with only `00000000000000_baseline` applied, checking tables, indexes, constraints, types and defaults. Resolve drift before continuing. Only on a verified match, from the API workspace run `npx prisma migrate resolve --applied 00000000000000_baseline` and then `npm run db:deploy`. Never mark the alpha migrations applied manually. Existing purchases remain valid; historical plays are not payout evidence. Use a separate sandbox database rather than importing demo balances into an upgraded installation.

## Verification

Run `TEST_WITH_DB=1 npm test` with the disposable test database configured. The integration suites provision and drop isolated random schemas. Without a test database the pure and existing tests run, but database concurrency and migration coverage is skipped. No external Stripe, storage or Redis credentials are required.

## Alpha access codes and plan preview

Run the migrations and seed the isolated sandbox, then run `npm run alpha:codes -w @mintmusic/api` in that sandbox. The issuer defaults to the seeded `alpha-reviewer` user. Set `ALPHA_CODE_ISSUER` to use another existing issuer. Keep the output private. The command prints a listener code and an artist code with their invitation IDs and expiration dates. Only the hashes are stored. Each code accepts multiple testers for 30 days. Each new account gets its own membership until the code expires. Existing single-use invitations still work.

The reviewer can revoke a code through `DELETE /v1/admin/alpha/invites/:id` to stop new enrollments. Revoke individual memberships separately to end access for enrolled testers. Generating another pair leaves earlier codes valid until expiry or revocation.

Use Google OAuth on a hosted sandbox with `MINT_ALPHA_UI=true`, `ALPHA_SANDBOX_MODE=true`, `ALPHA_INVITE_REQUIRED=true` and local fixtures disabled. Generate the codes against that sandbox's database. Local demo Google sign-in opens a shared fixture selected by the code. Create an account for separate local test data.

Free includes discovery and collecting. An artist code also enables the sandbox Artist Dashboard and press kit. It never grants human verification. Supporter Pass uses one sponsored $5.99 sandbox period with renewal disabled. Artist Pro previews the $11.99 monthly listener-demand dashboard for up to one month. Testers can open View plans in Account. Continuing with Free leaves any existing pass or trial unchanged. No live billing is enabled.

## Hosted alpha uploads

The Railway services `mintmusic-alpha` and `mintmusic-alpha-worker` deploy from `mm-alpha1.0` with `apps/api/Dockerfile`. The worker overrides the start command with `node apps/api/dist/workers/index.js`. Both use the isolated alpha database, private Redis URL, and private `mintmusic-alpha-media` bucket. Keep storage keys server-side. Use path-style S3 requests with the bucket endpoint and allow browser PUT from the preview origin.

The artist form publishes free releases with a 15-second Discover hook. Audio uploads go directly to storage. The worker probes the original, saves the master, and extracts the selected hook. Cover art and MP4 files over 4 MiB use a draft-specific upload intent followed by a completion request. The API validates the uploaded object before attaching it to the draft. Monitor worker errors and storage use, including abandoned uploads under `uploads/` and `attachment-staging/`. Never apply expiry rules to masters, hooks or published attachments.

After a deployment check `/v1/ready` and `/v1/capabilities` for sandbox mode, storage and Redis. Confirm the worker is listening, then test a short MP3 or WAV with a second listener account. A working API health check alone does not verify the queue.
