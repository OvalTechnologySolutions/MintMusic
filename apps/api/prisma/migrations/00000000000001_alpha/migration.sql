BEGIN;
CREATE TYPE "FreshnessTier" AS ENUM ('new_release', 'rising', 'established');

CREATE TYPE "ReleaseOfferType" AS ENUM ('standard', 'micro_drop');

CREATE TYPE "StreamPolicy" AS ENUM ('owned', 'public_full', 'hook_only');

CREATE TYPE "PlaybackKind" AS ENUM ('hook', 'full');

CREATE TYPE "PlayEventType" AS ENUM ('start', 'progress', 'complete', 'expand', 'skip');

CREATE TYPE "SyncTier" AS ENUM ('creator', 'commercial');

CREATE TYPE "VerificationStatus" AS ENUM ('pending', 'approved', 'rejected', 'revoked');

CREATE TYPE "AutoCheckStatus" AS ENUM ('not_run', 'passed', 'flagged', 'unavailable');

CREATE TYPE "InquiryStatus" AS ENUM ('new', 'contacted', 'accepted', 'declined', 'archived');

CREATE TYPE "LedgerEnvironment" AS ENUM ('sandbox', 'live');

CREATE TYPE "AccountKind" AS ENUM ('spending', 'earnings', 'seller', 'platform', 'funding_clearing', 'supporter_escrow');

CREATE TYPE "TransactionKind" AS ENUM ('top_up', 'drop_purchase', 'sync_purchase', 'edition_primary', 'edition_resale', 'subscription_charge', 'pool_distribution', 'pool_refund', 'reversal');

CREATE TYPE "EditionTier" AS ENUM ('discovery', 'core');

CREATE TYPE "ListingStatus" AS ENUM ('active', 'sold', 'cancelled');

CREATE TYPE "SubscriptionStatus" AS ENUM ('active', 'past_due', 'cancelled');

CREATE TYPE "PoolStatus" AS ENUM ('open', 'settled', 'refunded');

CREATE TYPE "FeedbackCategory" AS ENUM ('bug', 'feature', 'usability', 'other');

CREATE TYPE "FeedbackStatus" AS ENUM ('new', 'triaged', 'resolved');

CREATE TYPE "AlphaRole" AS ENUM ('listener', 'artist', 'buyer');

ALTER TABLE "creator_profiles" ADD COLUMN     "city" TEXT,
ADD COLUMN     "country_code" TEXT,
ADD COLUMN     "scene_slug" TEXT;

ALTER TABLE "media_assets" ADD COLUMN     "hook_end_ms" INTEGER,
ADD COLUMN     "hook_error" TEXT,
ADD COLUMN     "hook_revision" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "hook_start_ms" INTEGER,
ADD COLUMN     "hook_status" "MediaProcessingStatus",
ADD COLUMN     "hook_storage_key" TEXT,
ADD COLUMN     "is_demo" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "private_proof" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "play_events" ADD COLUMN     "city" TEXT,
ADD COLUMN     "country_code" TEXT,
ADD COLUMN     "eligible_ms" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "event_id" TEXT,
ADD COLUMN     "event_type" "PlayEventType" NOT NULL DEFAULT 'progress',
ADD COLUMN     "exclusion_reason" TEXT,
ADD COLUMN     "kind" "PlaybackKind" NOT NULL DEFAULT 'full',
ADD COLUMN     "scene_slug" TEXT,
ADD COLUMN     "session_id" TEXT,
ADD COLUMN     "synthetic" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "playback_sessions" ADD COLUMN     "closed_at" TIMESTAMP(3),
ADD COLUMN     "device_hash" TEXT,
ADD COLUMN     "duration_ms" INTEGER,
ADD COLUMN     "kind" "PlaybackKind" NOT NULL DEFAULT 'full',
ADD COLUMN     "last_reported_at" TIMESTAMP(3),
ADD COLUMN     "last_reported_ms" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "media_asset_id" TEXT,
ADD COLUMN     "parent_hook_session_id" TEXT;

ALTER TABLE "purchases" ADD COLUMN     "wallet_transaction_id" TEXT;

ALTER TABLE "releases" ADD COLUMN     "freshness_tier" "FreshnessTier" NOT NULL DEFAULT 'new_release',
ADD COLUMN     "hook_track_id" TEXT,
ADD COLUMN     "mood_tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "offer_type" "ReleaseOfferType" NOT NULL DEFAULT 'standard',
ADD COLUMN     "rights_attested_at" TIMESTAMP(3),
ADD COLUMN     "rights_version" TEXT,
ADD COLUMN     "scene_slug" TEXT,
ADD COLUMN     "stream_policy" "StreamPolicy" NOT NULL DEFAULT 'owned',
ADD COLUMN     "sync_enabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "sync_tiers" "SyncTier"[] DEFAULT ARRAY[]::"SyncTier"[],
ADD COLUMN     "tempo_bpm" INTEGER;

CREATE TABLE "scenes" (
    "id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "country_code" TEXT NOT NULL,
    "genre" TEXT NOT NULL,

    CONSTRAINT "scenes_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "scene_memberships" (
    "id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "user_id" TEXT NOT NULL,
    "scene_slug" TEXT NOT NULL,

    CONSTRAINT "scene_memberships_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "release_splits" (
    "id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "release_id" TEXT NOT NULL,
    "beneficiary_id" TEXT NOT NULL,
    "share_bps" INTEGER NOT NULL,

    CONSTRAINT "release_splits_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "human_verifications" (
    "id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "creator_id" TEXT NOT NULL,
    "proof_asset_id" TEXT,
    "proof_profile_url" TEXT,
    "attested_at" TIMESTAMP(3) NOT NULL,
    "attestation_version" TEXT NOT NULL,
    "status" "VerificationStatus" NOT NULL DEFAULT 'pending',
    "auto_check_status" "AutoCheckStatus" NOT NULL DEFAULT 'not_run',
    "auto_check_metadata" JSONB,
    "reviewer_id" TEXT,
    "reviewed_at" TIMESTAMP(3),
    "review_reason" TEXT,

    CONSTRAINT "human_verifications_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "dynamic_epks" (
    "id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "creator_id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "headline" TEXT,
    "bio" TEXT,
    "tech_rider" TEXT,
    "tech_rider_url" TEXT,
    "press_links" JSONB NOT NULL DEFAULT '[]',
    "press_photos" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "highlights" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "published" BOOLEAN NOT NULL DEFAULT false,
    "booking_enabled" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "dynamic_epks_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "booking_inquiries" (
    "id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "epk_id" TEXT NOT NULL,
    "contact_name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "organization" TEXT,
    "city" TEXT,
    "event_date" TIMESTAMP(3),
    "budget_cents" INTEGER,
    "message" TEXT NOT NULL,
    "status" "InquiryStatus" NOT NULL DEFAULT 'new',

    CONSTRAINT "booking_inquiries_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "wallet_accounts" (
    "id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "account_key" TEXT NOT NULL,
    "owner_id" TEXT,
    "kind" "AccountKind" NOT NULL,
    "environment" "LedgerEnvironment" NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'usd',
    "balance_micros" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "wallet_accounts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "wallet_transactions" (
    "id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "kind" "TransactionKind" NOT NULL,
    "environment" "LedgerEnvironment" NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'usd',
    "actor_id" TEXT,
    "gross_micros" BIGINT NOT NULL,
    "business_key" TEXT NOT NULL,
    "external_ref" TEXT,
    "reversal_of_id" TEXT,
    "metadata" JSONB NOT NULL,

    CONSTRAINT "wallet_transactions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ledger_entries" (
    "id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "transaction_id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "amount_micros" BIGINT NOT NULL,

    CONSTRAINT "ledger_entries_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "idempotency_keys" (
    "id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actor_scope" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "request_hash" TEXT NOT NULL,
    "transaction_id" TEXT,
    "response_status" INTEGER NOT NULL,
    "response_body" JSONB NOT NULL,

    CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "wallet_fundings" (
    "id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "user_id" TEXT NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "checkout_id" TEXT,
    "payment_id" TEXT,
    "event_id" TEXT,
    "transaction_id" TEXT,

    CONSTRAINT "wallet_fundings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "micro_sync_licenses" (
    "id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "release_id" TEXT NOT NULL,
    "track_id" TEXT,
    "buyer_id" TEXT NOT NULL,
    "creator_id" TEXT NOT NULL,
    "tier" "SyncTier" NOT NULL,
    "price_cents" INTEGER NOT NULL,
    "artist_micros" BIGINT NOT NULL,
    "platform_micros" BIGINT NOT NULL,
    "license_code" TEXT NOT NULL,
    "issued_at" TIMESTAMP(3) NOT NULL,
    "licensee_name" TEXT NOT NULL,
    "project_name" TEXT NOT NULL,
    "intended_use" TEXT NOT NULL,
    "rights_attested_at" TIMESTAMP(3) NOT NULL,
    "rights_version" TEXT NOT NULL,
    "terms_version" TEXT NOT NULL,
    "receipt_payload" JSONB NOT NULL,
    "receipt_hash" TEXT NOT NULL,
    "wallet_transaction_id" TEXT NOT NULL,

    CONSTRAINT "micro_sync_licenses_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "collector_series" (
    "id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "release_id" TEXT NOT NULL,
    "tier" "EditionTier" NOT NULL,
    "title" TEXT NOT NULL,
    "supply" INTEGER NOT NULL,
    "primary_price_cents" INTEGER NOT NULL,
    "perks" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "published" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "collector_series_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "collector_editions" (
    "id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "series_id" TEXT NOT NULL,
    "serial_number" INTEGER NOT NULL,
    "owner_id" TEXT,
    "primary_buyer_id" TEXT,
    "acquired_at" TIMESTAMP(3),
    "transfer_count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "collector_editions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "collector_listings" (
    "id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "edition_id" TEXT NOT NULL,
    "seller_id" TEXT NOT NULL,
    "price_cents" INTEGER NOT NULL,
    "status" "ListingStatus" NOT NULL DEFAULT 'active',
    "buyer_id" TEXT,
    "sold_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),

    CONSTRAINT "collector_listings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "collector_transfers" (
    "id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "edition_id" TEXT NOT NULL,
    "from_user_id" TEXT,
    "to_user_id" TEXT NOT NULL,
    "listing_id" TEXT,
    "wallet_transaction_id" TEXT NOT NULL,
    "price_cents" INTEGER NOT NULL,
    "artist_micros" BIGINT NOT NULL,
    "platform_micros" BIGINT NOT NULL,
    "seller_micros" BIGINT NOT NULL,

    CONSTRAINT "collector_transfers_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "supporter_subscriptions" (
    "id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "user_id" TEXT NOT NULL,
    "status" "SubscriptionStatus" NOT NULL DEFAULT 'active',
    "price_cents" INTEGER NOT NULL DEFAULT 599,
    "anniversary_day" INTEGER NOT NULL,
    "period_start" TIMESTAMP(3) NOT NULL,
    "period_end" TIMESTAMP(3) NOT NULL,
    "cancel_at_period_end" BOOLEAN NOT NULL DEFAULT false,
    "cancelled_at" TIMESTAMP(3),

    CONSTRAINT "supporter_subscriptions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "monthly_payout_pools" (
    "id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "subscription_id" TEXT NOT NULL,
    "period_start" TIMESTAMP(3) NOT NULL,
    "period_end" TIMESTAMP(3) NOT NULL,
    "gross_micros" BIGINT NOT NULL,
    "net_micros" BIGINT NOT NULL,
    "pool_micros" BIGINT NOT NULL,
    "platform_micros" BIGINT NOT NULL,
    "eligible_ms" BIGINT NOT NULL DEFAULT 0,
    "status" "PoolStatus" NOT NULL DEFAULT 'open',
    "charge_transaction_id" TEXT NOT NULL,
    "settlement_transaction_id" TEXT,
    "settled_at" TIMESTAMP(3),

    CONSTRAINT "monthly_payout_pools_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "payout_allocations" (
    "id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "pool_id" TEXT NOT NULL,
    "release_id" TEXT NOT NULL,
    "beneficiary_id" TEXT NOT NULL,
    "eligible_ms" BIGINT NOT NULL,
    "amount_micros" BIGINT NOT NULL,

    CONSTRAINT "payout_allocations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "alpha_cohort_invites" (
    "id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "token_hash" TEXT NOT NULL,
    "email_hash" TEXT,
    "cohort" TEXT NOT NULL,
    "issued_by_id" TEXT NOT NULL,
    "redeemed_by_id" TEXT,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "redeemed_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "allowed_roles" "AlphaRole"[],
    "active_role" "AlphaRole",

    CONSTRAINT "alpha_cohort_invites_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "alpha_feedback" (
    "id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "user_id" TEXT NOT NULL,
    "category" "FeedbackCategory" NOT NULL,
    "screen" TEXT,
    "message" TEXT NOT NULL,
    "rating" INTEGER,
    "client_version" TEXT,
    "status" "FeedbackStatus" NOT NULL DEFAULT 'new',
    "diagnostics" JSONB,

    CONSTRAINT "alpha_feedback_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "alpha_events" (
    "id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "user_id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "release_id" TEXT,
    "elapsed_ms" INTEGER,

    CONSTRAINT "alpha_events_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "alpha_rate_limits" (
    "id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "bucket" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 1,
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "alpha_rate_limits_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "scenes_slug_key" ON "scenes"("slug");

CREATE UNIQUE INDEX "scene_memberships_user_id_scene_slug_key" ON "scene_memberships"("user_id", "scene_slug");

CREATE UNIQUE INDEX "release_splits_release_id_beneficiary_id_key" ON "release_splits"("release_id", "beneficiary_id");

CREATE INDEX "human_verifications_creator_id_created_at_idx" ON "human_verifications"("creator_id", "created_at");

CREATE INDEX "human_verifications_status_created_at_idx" ON "human_verifications"("status", "created_at");

CREATE UNIQUE INDEX "dynamic_epks_creator_id_key" ON "dynamic_epks"("creator_id");

CREATE UNIQUE INDEX "dynamic_epks_slug_key" ON "dynamic_epks"("slug");

CREATE INDEX "booking_inquiries_epk_id_status_created_at_idx" ON "booking_inquiries"("epk_id", "status", "created_at");

CREATE UNIQUE INDEX "wallet_accounts_account_key_key" ON "wallet_accounts"("account_key");

CREATE INDEX "wallet_accounts_owner_id_environment_kind_idx" ON "wallet_accounts"("owner_id", "environment", "kind");

CREATE UNIQUE INDEX "wallet_transactions_business_key_key" ON "wallet_transactions"("business_key");

CREATE UNIQUE INDEX "wallet_transactions_external_ref_key" ON "wallet_transactions"("external_ref");

CREATE UNIQUE INDEX "wallet_transactions_reversal_of_id_key" ON "wallet_transactions"("reversal_of_id");

CREATE INDEX "wallet_transactions_actor_id_created_at_idx" ON "wallet_transactions"("actor_id", "created_at");

CREATE INDEX "wallet_transactions_kind_created_at_idx" ON "wallet_transactions"("kind", "created_at");

CREATE INDEX "ledger_entries_account_id_created_at_idx" ON "ledger_entries"("account_id", "created_at");

CREATE UNIQUE INDEX "ledger_entries_transaction_id_account_id_key" ON "ledger_entries"("transaction_id", "account_id");

CREATE UNIQUE INDEX "idempotency_keys_actor_scope_operation_key_key" ON "idempotency_keys"("actor_scope", "operation", "key");

CREATE UNIQUE INDEX "wallet_fundings_checkout_id_key" ON "wallet_fundings"("checkout_id");

CREATE UNIQUE INDEX "wallet_fundings_payment_id_key" ON "wallet_fundings"("payment_id");

CREATE UNIQUE INDEX "wallet_fundings_event_id_key" ON "wallet_fundings"("event_id");

CREATE UNIQUE INDEX "wallet_fundings_transaction_id_key" ON "wallet_fundings"("transaction_id");

CREATE UNIQUE INDEX "micro_sync_licenses_license_code_key" ON "micro_sync_licenses"("license_code");

CREATE UNIQUE INDEX "micro_sync_licenses_wallet_transaction_id_key" ON "micro_sync_licenses"("wallet_transaction_id");

CREATE INDEX "micro_sync_licenses_buyer_id_issued_at_idx" ON "micro_sync_licenses"("buyer_id", "issued_at");

CREATE INDEX "micro_sync_licenses_creator_id_issued_at_idx" ON "micro_sync_licenses"("creator_id", "issued_at");

CREATE INDEX "collector_series_release_id_published_idx" ON "collector_series"("release_id", "published");

CREATE INDEX "collector_editions_owner_id_acquired_at_idx" ON "collector_editions"("owner_id", "acquired_at");

CREATE UNIQUE INDEX "collector_editions_series_id_serial_number_key" ON "collector_editions"("series_id", "serial_number");

CREATE UNIQUE INDEX "collector_editions_series_id_primary_buyer_id_key" ON "collector_editions"("series_id", "primary_buyer_id");

CREATE INDEX "collector_listings_status_created_at_idx" ON "collector_listings"("status", "created_at");

CREATE INDEX "collector_listings_seller_id_status_idx" ON "collector_listings"("seller_id", "status");

CREATE UNIQUE INDEX "collector_transfers_listing_id_key" ON "collector_transfers"("listing_id");

CREATE UNIQUE INDEX "collector_transfers_wallet_transaction_id_key" ON "collector_transfers"("wallet_transaction_id");

CREATE INDEX "collector_transfers_edition_id_created_at_idx" ON "collector_transfers"("edition_id", "created_at");

CREATE INDEX "collector_transfers_to_user_id_created_at_idx" ON "collector_transfers"("to_user_id", "created_at");

CREATE INDEX "collector_transfers_from_user_id_created_at_idx" ON "collector_transfers"("from_user_id", "created_at");

CREATE UNIQUE INDEX "supporter_subscriptions_user_id_key" ON "supporter_subscriptions"("user_id");

CREATE UNIQUE INDEX "monthly_payout_pools_charge_transaction_id_key" ON "monthly_payout_pools"("charge_transaction_id");

CREATE UNIQUE INDEX "monthly_payout_pools_settlement_transaction_id_key" ON "monthly_payout_pools"("settlement_transaction_id");

CREATE INDEX "monthly_payout_pools_status_period_end_idx" ON "monthly_payout_pools"("status", "period_end");

CREATE UNIQUE INDEX "monthly_payout_pools_subscription_id_period_start_key" ON "monthly_payout_pools"("subscription_id", "period_start");

CREATE UNIQUE INDEX "payout_allocations_pool_id_release_id_beneficiary_id_key" ON "payout_allocations"("pool_id", "release_id", "beneficiary_id");

CREATE UNIQUE INDEX "alpha_cohort_invites_token_hash_key" ON "alpha_cohort_invites"("token_hash");

CREATE UNIQUE INDEX "alpha_cohort_invites_redeemed_by_id_key" ON "alpha_cohort_invites"("redeemed_by_id");

CREATE INDEX "alpha_feedback_status_created_at_idx" ON "alpha_feedback"("status", "created_at");

CREATE INDEX "alpha_feedback_user_id_created_at_idx" ON "alpha_feedback"("user_id", "created_at");

CREATE UNIQUE INDEX "alpha_events_user_id_event_id_key" ON "alpha_events"("user_id", "event_id");

CREATE UNIQUE INDEX "alpha_rate_limits_bucket_key" ON "alpha_rate_limits"("bucket");

CREATE INDEX "alpha_rate_limits_expires_at_idx" ON "alpha_rate_limits"("expires_at");

CREATE INDEX "play_events_scene_slug_created_at_idx" ON "play_events"("scene_slug", "created_at");

CREATE INDEX "play_events_release_id_city_created_at_idx" ON "play_events"("release_id", "city", "created_at");

CREATE INDEX "play_events_user_id_kind_created_at_idx" ON "play_events"("user_id", "kind", "created_at");

CREATE UNIQUE INDEX "play_events_user_id_event_id_key" ON "play_events"("user_id", "event_id");

CREATE INDEX "playback_sessions_user_id_kind_created_at_idx" ON "playback_sessions"("user_id", "kind", "created_at");

CREATE UNIQUE INDEX "playback_sessions_parent_hook_session_id_key" ON "playback_sessions"("parent_hook_session_id");

CREATE UNIQUE INDEX "purchases_wallet_transaction_id_key" ON "purchases"("wallet_transaction_id");

CREATE INDEX "releases_mood_tags_idx" ON "releases" USING GIN ("mood_tags");

CREATE INDEX "releases_published_published_at_id_idx" ON "releases"("published", "published_at", "id");

CREATE INDEX "releases_freshness_tier_published_at_idx" ON "releases"("freshness_tier", "published_at");

CREATE INDEX "releases_scene_slug_published_at_idx" ON "releases"("scene_slug", "published_at");

ALTER TABLE "releases" ADD CONSTRAINT "releases_scene_slug_fkey" FOREIGN KEY ("scene_slug") REFERENCES "scenes"("slug") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "releases" ADD CONSTRAINT "releases_hook_track_id_fkey" FOREIGN KEY ("hook_track_id") REFERENCES "tracks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "purchases" ADD CONSTRAINT "purchases_wallet_transaction_id_fkey" FOREIGN KEY ("wallet_transaction_id") REFERENCES "wallet_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "play_events" ADD CONSTRAINT "play_events_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "playback_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "scene_memberships" ADD CONSTRAINT "scene_memberships_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "scene_memberships" ADD CONSTRAINT "scene_memberships_scene_slug_fkey" FOREIGN KEY ("scene_slug") REFERENCES "scenes"("slug") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "release_splits" ADD CONSTRAINT "release_splits_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "releases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "release_splits" ADD CONSTRAINT "release_splits_beneficiary_id_fkey" FOREIGN KEY ("beneficiary_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "human_verifications" ADD CONSTRAINT "human_verifications_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "human_verifications" ADD CONSTRAINT "human_verifications_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "human_verifications" ADD CONSTRAINT "human_verifications_proof_asset_id_fkey" FOREIGN KEY ("proof_asset_id") REFERENCES "media_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "dynamic_epks" ADD CONSTRAINT "dynamic_epks_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "booking_inquiries" ADD CONSTRAINT "booking_inquiries_epk_id_fkey" FOREIGN KEY ("epk_id") REFERENCES "dynamic_epks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "wallet_accounts" ADD CONSTRAINT "wallet_accounts_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "wallet_transactions" ADD CONSTRAINT "wallet_transactions_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "wallet_transactions" ADD CONSTRAINT "wallet_transactions_reversal_of_id_fkey" FOREIGN KEY ("reversal_of_id") REFERENCES "wallet_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "wallet_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "wallet_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "wallet_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "wallet_fundings" ADD CONSTRAINT "wallet_fundings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "wallet_fundings" ADD CONSTRAINT "wallet_fundings_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "wallet_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "micro_sync_licenses" ADD CONSTRAINT "micro_sync_licenses_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "releases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "micro_sync_licenses" ADD CONSTRAINT "micro_sync_licenses_track_id_fkey" FOREIGN KEY ("track_id") REFERENCES "tracks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "micro_sync_licenses" ADD CONSTRAINT "micro_sync_licenses_buyer_id_fkey" FOREIGN KEY ("buyer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "micro_sync_licenses" ADD CONSTRAINT "micro_sync_licenses_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "micro_sync_licenses" ADD CONSTRAINT "micro_sync_licenses_wallet_transaction_id_fkey" FOREIGN KEY ("wallet_transaction_id") REFERENCES "wallet_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "collector_series" ADD CONSTRAINT "collector_series_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "releases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "collector_editions" ADD CONSTRAINT "collector_editions_series_id_fkey" FOREIGN KEY ("series_id") REFERENCES "collector_series"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "collector_editions" ADD CONSTRAINT "collector_editions_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "collector_editions" ADD CONSTRAINT "collector_editions_primary_buyer_id_fkey" FOREIGN KEY ("primary_buyer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "collector_listings" ADD CONSTRAINT "collector_listings_edition_id_fkey" FOREIGN KEY ("edition_id") REFERENCES "collector_editions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "collector_listings" ADD CONSTRAINT "collector_listings_seller_id_fkey" FOREIGN KEY ("seller_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "collector_listings" ADD CONSTRAINT "collector_listings_buyer_id_fkey" FOREIGN KEY ("buyer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "collector_transfers" ADD CONSTRAINT "collector_transfers_edition_id_fkey" FOREIGN KEY ("edition_id") REFERENCES "collector_editions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "collector_transfers" ADD CONSTRAINT "collector_transfers_from_user_id_fkey" FOREIGN KEY ("from_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "collector_transfers" ADD CONSTRAINT "collector_transfers_to_user_id_fkey" FOREIGN KEY ("to_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "collector_transfers" ADD CONSTRAINT "collector_transfers_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "collector_listings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "collector_transfers" ADD CONSTRAINT "collector_transfers_wallet_transaction_id_fkey" FOREIGN KEY ("wallet_transaction_id") REFERENCES "wallet_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "supporter_subscriptions" ADD CONSTRAINT "supporter_subscriptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "monthly_payout_pools" ADD CONSTRAINT "monthly_payout_pools_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "supporter_subscriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "monthly_payout_pools" ADD CONSTRAINT "monthly_payout_pools_charge_transaction_id_fkey" FOREIGN KEY ("charge_transaction_id") REFERENCES "wallet_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "monthly_payout_pools" ADD CONSTRAINT "monthly_payout_pools_settlement_transaction_id_fkey" FOREIGN KEY ("settlement_transaction_id") REFERENCES "wallet_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "payout_allocations" ADD CONSTRAINT "payout_allocations_pool_id_fkey" FOREIGN KEY ("pool_id") REFERENCES "monthly_payout_pools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "payout_allocations" ADD CONSTRAINT "payout_allocations_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "releases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "payout_allocations" ADD CONSTRAINT "payout_allocations_beneficiary_id_fkey" FOREIGN KEY ("beneficiary_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "alpha_cohort_invites" ADD CONSTRAINT "alpha_cohort_invites_issued_by_id_fkey" FOREIGN KEY ("issued_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "alpha_cohort_invites" ADD CONSTRAINT "alpha_cohort_invites_redeemed_by_id_fkey" FOREIGN KEY ("redeemed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "alpha_feedback" ADD CONSTRAINT "alpha_feedback_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "alpha_events" ADD CONSTRAINT "alpha_events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE UNIQUE INDEX one_active_listing ON collector_listings(edition_id) WHERE status = 'active';
CREATE UNIQUE INDEX one_verification ON human_verifications(creator_id) WHERE status IN ('pending','approved');
ALTER TABLE media_assets ADD CHECK ((hook_start_ms IS NULL AND hook_end_ms IS NULL) OR
  (hook_start_ms IS NOT NULL AND hook_end_ms IS NOT NULL AND duration_ms IS NOT NULL AND
   hook_start_ms >= 0 AND hook_end_ms - hook_start_ms = 15000 AND hook_end_ms <= duration_ms));
ALTER TABLE releases ADD CHECK (tempo_bpm BETWEEN 30 AND 300),
  ADD CHECK (offer_type <> 'micro_drop' OR (price_cents = 25 AND currency = 'usd' AND stream_policy = 'owned'));
ALTER TABLE release_splits ADD CHECK (share_bps BETWEEN 1 AND 10000);
ALTER TABLE wallet_accounts ADD CHECK (currency = 'usd'), ADD CHECK (kind = 'funding_clearing' OR balance_micros >= 0),
  ADD CHECK ((owner_id IS NULL) = (kind IN ('platform','funding_clearing')));
ALTER TABLE wallet_transactions ADD CHECK (currency = 'usd' AND gross_micros > 0),
  ADD CHECK ((kind = 'reversal') = (reversal_of_id IS NOT NULL));
ALTER TABLE ledger_entries ADD CHECK (amount_micros <> 0);
ALTER TABLE collector_listings ADD CHECK (price_cents BETWEEN 300 AND 2500);
ALTER TABLE collector_editions ADD CHECK (serial_number > 0);
ALTER TABLE collector_series ADD CHECK (
  (tier = 'discovery' AND supply BETWEEN 100 AND 500 AND primary_price_cents BETWEEN 199 AND 499) OR
  (tier = 'core' AND supply BETWEEN 25 AND 100 AND primary_price_cents BETWEEN 799 AND 1499));
ALTER TABLE monthly_payout_pools ADD CHECK (period_end > period_start AND pool_micros + platform_micros = net_micros);
ALTER TABLE micro_sync_licenses ADD CHECK (artist_micros + platform_micros = price_cents::bigint * 10000);
ALTER TABLE collector_transfers ADD CHECK (artist_micros + seller_micros + platform_micros = price_cents::bigint * 10000);

CREATE FUNCTION reject_edits() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END $$;
CREATE TRIGGER immutable_transactions BEFORE UPDATE OR DELETE ON wallet_transactions FOR EACH ROW EXECUTE FUNCTION reject_edits();
CREATE TRIGGER immutable_entries BEFORE UPDATE OR DELETE ON ledger_entries FOR EACH ROW EXECUTE FUNCTION reject_edits();
CREATE TRIGGER immutable_transfers BEFORE UPDATE OR DELETE ON collector_transfers FOR EACH ROW EXECUTE FUNCTION reject_edits();
CREATE TRIGGER immutable_receipts BEFORE UPDATE OR DELETE ON micro_sync_licenses FOR EACH ROW EXECUTE FUNCTION reject_edits();
CREATE TRIGGER immutable_allocations BEFORE UPDATE OR DELETE ON payout_allocations FOR EACH ROW EXECUTE FUNCTION reject_edits();
CREATE TRIGGER frozen_series BEFORE UPDATE OR DELETE ON collector_series FOR EACH ROW WHEN (OLD.published) EXECUTE FUNCTION reject_edits();
CREATE TRIGGER immutable_splits BEFORE UPDATE OR DELETE ON release_splits FOR EACH ROW EXECUTE FUNCTION reject_edits();

CREATE FUNCTION guard_account() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.balance_micros <> 0 THEN RAISE EXCEPTION 'opening balance must be zero'; END IF;
  ELSIF pg_trigger_depth() = 1 OR NEW.account_key <> OLD.account_key OR NEW.environment <> OLD.environment OR
        NEW.kind <> OLD.kind OR NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
    RAISE EXCEPTION 'only journal entries may update accounts';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_account BEFORE INSERT OR UPDATE ON wallet_accounts FOR EACH ROW EXECUTE FUNCTION guard_account();

CREATE FUNCTION apply_entry() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE wallet_accounts AS account SET balance_micros = balance_micros + NEW.amount_micros, updated_at = now()
    FROM wallet_transactions AS journal
    WHERE account.id = NEW.account_id AND journal.id = NEW.transaction_id
      AND journal.xmin = pg_current_xact_id()::xid AND account.environment = journal.environment
      AND account.currency = journal.currency;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid account or sealed transaction'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER post_entry AFTER INSERT ON ledger_entries FOR EACH ROW EXECUTE FUNCTION apply_entry();

CREATE FUNCTION check_journal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM ledger_entries WHERE transaction_id = NEW.id
      HAVING count(*) >= 2 AND sum(amount_micros) = 0 AND sum(amount_micros) FILTER (WHERE amount_micros > 0) = NEW.gross_micros) THEN
    RAISE EXCEPTION 'unbalanced journal';
  END IF;
  IF NEW.reversal_of_id IS NOT NULL AND EXISTS (
    SELECT account_id FROM ledger_entries WHERE transaction_id IN (NEW.id, NEW.reversal_of_id)
    GROUP BY account_id HAVING sum(amount_micros) <> 0) THEN RAISE EXCEPTION 'invalid reversal'; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER check_journal AFTER INSERT ON wallet_transactions
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_journal();

INSERT INTO creator_profiles (id,user_id,display_name,updated_at)
  SELECT 'profile_' || id,id,name,now() FROM users WHERE creator_status='approved' ON CONFLICT DO NOTHING;
INSERT INTO dynamic_epks (id,creator_id,slug,updated_at)
  SELECT 'epk_' || user_id,user_id,'artist-' || md5(user_id),now() FROM creator_profiles;
COMMIT;
