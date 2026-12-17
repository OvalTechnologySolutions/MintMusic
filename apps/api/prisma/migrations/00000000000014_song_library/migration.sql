BEGIN;
ALTER TABLE releases ADD COLUMN city TEXT, ADD COLUMN removed_at TIMESTAMP(3);
UPDATE releases r SET city = COALESCE(
  (SELECT city FROM scenes WHERE slug = r.scene_slug),
  (SELECT city FROM creator_profiles WHERE user_id = r.creator_id)
);
ALTER TABLE tracks ADD COLUMN city TEXT, ADD COLUMN genre_tags TEXT[] NOT NULL DEFAULT '{}', ADD COLUMN removed_at TIMESTAMP(3);
UPDATE tracks t SET city = r.city, genre_tags = COALESCE(r.genre_tags, '{}') FROM releases r WHERE t.release_id = r.id;
ALTER TABLE purchases ADD COLUMN hidden BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE song_gifts ADD COLUMN hidden BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE saved_hooks ADD COLUMN hidden BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE collector_editions ADD COLUMN hidden BOOLEAN NOT NULL DEFAULT false;
COMMIT;
