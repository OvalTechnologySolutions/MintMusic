BEGIN;
ALTER TABLE "listener_profiles"
  ADD COLUMN "username" TEXT,
  ADD COLUMN "city" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "favorite_songs" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD CONSTRAINT "listener_profiles_five_songs" CHECK (cardinality("favorite_songs") <= 5);
CREATE UNIQUE INDEX "listener_profiles_username_key" ON "listener_profiles"("username");
COMMIT;
