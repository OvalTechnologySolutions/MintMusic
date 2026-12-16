CREATE SCHEMA IF NOT EXISTS "public";

CREATE TYPE "UserRole" AS ENUM ('collector', 'creator');

CREATE TYPE "CreatorStatus" AS ENUM ('none', 'pending', 'approved', 'rejected');

CREATE TYPE "ReleaseType" AS ENUM ('single', 'album', 'music_video', 'visualizer');

CREATE TYPE "MediaFormat" AS ENUM ('mp3', 'wav', 'mp4');

CREATE TYPE "MediaProcessingStatus" AS ENUM ('pending', 'processing', 'ready', 'failed');

CREATE TYPE "PostType" AS ENUM ('announcement', 'release', 'behind_the_scenes', 'listening_party');

CREATE TYPE "DiscoveryChannelType" AS ENUM ('genre', 'mood', 'regional', 'editorial');

CREATE TYPE "TastePlatform" AS ENUM ('spotify', 'apple_music', 'soundcloud', 'tiktok');

CREATE TYPE "RadioOptInStatus" AS ENUM ('pending', 'active', 'paused', 'rejected');

CREATE TYPE "DrmPackagingStatus" AS ENUM ('none', 'queued', 'packaging', 'ready', 'failed');

CREATE TYPE "BroadcastLicenseType" AS ENUM ('mechanical', 'performance', 'sync', 'blanket');

CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "image" TEXT,
    "role" "UserRole" NOT NULL DEFAULT 'collector',
    "creator_status" "CreatorStatus" NOT NULL DEFAULT 'none',
    "wallet_address" TEXT,
    "stripe_connect_account_id" TEXT,
    "stripe_charges_enabled" BOOLEAN NOT NULL DEFAULT false,
    "stripe_payouts_enabled" BOOLEAN NOT NULL DEFAULT false,
    "provider" TEXT NOT NULL,
    "provider_account_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "account_deletion_requests" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "requested_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "account_deletion_requests_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "social_links" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "label" TEXT,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "connection_type" TEXT NOT NULL DEFAULT 'manual',
    "external_account_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "social_links_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "creator_profiles" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "bio" TEXT,
    "genre_tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "region_code" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "creator_profiles_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "media_assets" (
    "id" TEXT NOT NULL,
    "creator_id" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "format" "MediaFormat" NOT NULL,
    "byte_size" BIGINT NOT NULL,
    "duration_ms" INTEGER,
    "storage_key" TEXT NOT NULL,
    "stream_key" TEXT,
    "processing_status" "MediaProcessingStatus" NOT NULL DEFAULT 'pending',
    "checksum_sha256" TEXT,
    "drm_status" "DrmPackagingStatus" NOT NULL DEFAULT 'none',
    "content_key_id" TEXT,
    "hls_manifest_key" TEXT,
    "dash_manifest_key" TEXT,
    "widevine_ready" BOOLEAN NOT NULL DEFAULT false,
    "fairplay_ready" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "media_assets_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "releases" (
    "id" TEXT NOT NULL,
    "creator_id" TEXT NOT NULL,
    "media_asset_id" TEXT,
    "type" "ReleaseType" NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "cover_url" TEXT,
    "genre_tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "price_cents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'usd',
    "published" BOOLEAN NOT NULL DEFAULT false,
    "published_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "releases_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "tracks" (
    "id" TEXT NOT NULL,
    "release_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "track_number" INTEGER NOT NULL,
    "duration_ms" INTEGER,
    "media_asset_id" TEXT NOT NULL,

    CONSTRAINT "tracks_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "posts" (
    "id" TEXT NOT NULL,
    "creator_id" TEXT NOT NULL,
    "type" "PostType" NOT NULL DEFAULT 'announcement',
    "body" TEXT NOT NULL,
    "release_id" TEXT,
    "media_url" TEXT,
    "published_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "posts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "follows" (
    "id" TEXT NOT NULL,
    "collector_id" TEXT NOT NULL,
    "creator_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "follows_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "purchases" (
    "id" TEXT NOT NULL,
    "collector_id" TEXT NOT NULL,
    "release_id" TEXT NOT NULL,
    "stripe_payment_id" TEXT,
    "amount_cents" INTEGER NOT NULL,
    "purchased_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "purchases_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "play_events" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "release_id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "device_type" TEXT,
    "region_code" TEXT,
    "listened_ms" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "play_events_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "discovery_channels" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "type" "DiscoveryChannelType" NOT NULL,
    "genre_tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "region_code" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "discovery_channels_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "radio_opt_ins" (
    "id" TEXT NOT NULL,
    "creator_id" TEXT NOT NULL,
    "release_id" TEXT NOT NULL,
    "region_code" TEXT NOT NULL,
    "status" "RadioOptInStatus" NOT NULL DEFAULT 'active',
    "licensed_at" TIMESTAMP(3),
    "opted_in_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "radio_opt_ins_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "radio_rotations" (
    "id" TEXT NOT NULL,
    "channel_id" TEXT NOT NULL,
    "release_id" TEXT NOT NULL,
    "weight" INTEGER NOT NULL DEFAULT 1,
    "starts_at" TIMESTAMP(3) NOT NULL,
    "ends_at" TIMESTAMP(3),

    CONSTRAINT "radio_rotations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "taste_connections" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "platform" "TastePlatform" NOT NULL,
    "access_token_enc" TEXT NOT NULL,
    "refresh_token_enc" TEXT,
    "expires_at" TIMESTAMP(3),
    "scopes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "connected_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_synced_at" TIMESTAMP(3),

    CONSTRAINT "taste_connections_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "taste_profiles" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "top_genres" JSONB NOT NULL DEFAULT '[]',
    "top_artists" JSONB NOT NULL DEFAULT '[]',
    "top_tracks" JSONB NOT NULL DEFAULT '[]',
    "source_summary" JSONB NOT NULL DEFAULT '{}',
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "taste_profiles_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "playback_sessions" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "release_id" TEXT NOT NULL,
    "track_id" TEXT,
    "drm_system" TEXT,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "device_hint" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "playback_sessions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "broadcast_licenses" (
    "id" TEXT NOT NULL,
    "region_code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "license_type" "BroadcastLicenseType" NOT NULL,
    "rights_holder" TEXT NOT NULL,
    "territories" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "valid_from" TIMESTAMP(3) NOT NULL,
    "valid_to" TIMESTAMP(3),
    "document_url" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "broadcast_licenses_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "drm_packaging_jobs" (
    "id" TEXT NOT NULL,
    "media_asset_id" TEXT NOT NULL,
    "status" "DrmPackagingStatus" NOT NULL DEFAULT 'queued',
    "provider" TEXT NOT NULL DEFAULT 'aws_mediaconvert',
    "error_message" TEXT,
    "queued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMP(3),

    CONSTRAINT "drm_packaging_jobs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

CREATE UNIQUE INDEX "account_deletion_requests_user_id_key" ON "account_deletion_requests"("user_id");

CREATE UNIQUE INDEX "social_links_user_id_platform_key" ON "social_links"("user_id", "platform");

CREATE UNIQUE INDEX "creator_profiles_user_id_key" ON "creator_profiles"("user_id");

CREATE INDEX "media_assets_creator_id_idx" ON "media_assets"("creator_id");

CREATE INDEX "releases_creator_id_published_idx" ON "releases"("creator_id", "published");

CREATE INDEX "releases_type_idx" ON "releases"("type");

CREATE UNIQUE INDEX "tracks_release_id_track_number_key" ON "tracks"("release_id", "track_number");

CREATE INDEX "posts_creator_id_published_at_idx" ON "posts"("creator_id", "published_at" DESC);

CREATE INDEX "follows_collector_id_idx" ON "follows"("collector_id");

CREATE UNIQUE INDEX "follows_collector_id_creator_id_key" ON "follows"("collector_id", "creator_id");

CREATE INDEX "purchases_collector_id_idx" ON "purchases"("collector_id");

CREATE UNIQUE INDEX "purchases_collector_id_release_id_key" ON "purchases"("collector_id", "release_id");

CREATE INDEX "play_events_release_id_created_at_idx" ON "play_events"("release_id", "created_at");

CREATE INDEX "play_events_user_id_created_at_idx" ON "play_events"("user_id", "created_at");

CREATE UNIQUE INDEX "discovery_channels_slug_key" ON "discovery_channels"("slug");

CREATE INDEX "radio_opt_ins_region_code_status_idx" ON "radio_opt_ins"("region_code", "status");

CREATE UNIQUE INDEX "radio_opt_ins_release_id_region_code_key" ON "radio_opt_ins"("release_id", "region_code");

CREATE INDEX "radio_rotations_channel_id_starts_at_idx" ON "radio_rotations"("channel_id", "starts_at");

CREATE UNIQUE INDEX "taste_connections_user_id_platform_key" ON "taste_connections"("user_id", "platform");

CREATE UNIQUE INDEX "taste_profiles_user_id_key" ON "taste_profiles"("user_id");

CREATE INDEX "playback_sessions_token_hash_idx" ON "playback_sessions"("token_hash");

CREATE INDEX "playback_sessions_user_id_release_id_idx" ON "playback_sessions"("user_id", "release_id");

CREATE INDEX "broadcast_licenses_region_code_active_idx" ON "broadcast_licenses"("region_code", "active");

CREATE INDEX "drm_packaging_jobs_media_asset_id_status_idx" ON "drm_packaging_jobs"("media_asset_id", "status");

ALTER TABLE "account_deletion_requests" ADD CONSTRAINT "account_deletion_requests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "social_links" ADD CONSTRAINT "social_links_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "creator_profiles" ADD CONSTRAINT "creator_profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "releases" ADD CONSTRAINT "releases_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "releases" ADD CONSTRAINT "releases_media_asset_id_fkey" FOREIGN KEY ("media_asset_id") REFERENCES "media_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "tracks" ADD CONSTRAINT "tracks_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "releases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "tracks" ADD CONSTRAINT "tracks_media_asset_id_fkey" FOREIGN KEY ("media_asset_id") REFERENCES "media_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "posts" ADD CONSTRAINT "posts_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "posts" ADD CONSTRAINT "posts_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "releases"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "follows" ADD CONSTRAINT "follows_collector_id_fkey" FOREIGN KEY ("collector_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "follows" ADD CONSTRAINT "follows_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "purchases" ADD CONSTRAINT "purchases_collector_id_fkey" FOREIGN KEY ("collector_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "purchases" ADD CONSTRAINT "purchases_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "releases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "play_events" ADD CONSTRAINT "play_events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "play_events" ADD CONSTRAINT "play_events_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "releases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "radio_opt_ins" ADD CONSTRAINT "radio_opt_ins_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "radio_rotations" ADD CONSTRAINT "radio_rotations_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "discovery_channels"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "taste_connections" ADD CONSTRAINT "taste_connections_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "taste_profiles" ADD CONSTRAINT "taste_profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "playback_sessions" ADD CONSTRAINT "playback_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "drm_packaging_jobs" ADD CONSTRAINT "drm_packaging_jobs_media_asset_id_fkey" FOREIGN KEY ("media_asset_id") REFERENCES "media_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
