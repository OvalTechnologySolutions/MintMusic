CREATE TABLE "listener_profiles" (
  "user_id" TEXT PRIMARY KEY REFERENCES "users"("id") ON DELETE CASCADE,
  "bio" TEXT NOT NULL,
  "photo" TEXT,
  "genres" TEXT[] NOT NULL,
  "links" TEXT[] NOT NULL,
  "artists" TEXT[] NOT NULL
);
