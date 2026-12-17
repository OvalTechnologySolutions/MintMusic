-- Existing artist invitations used to include listening by default.
UPDATE alpha_cohort_invites i SET allowed_roles = ARRAY['artist']::"AlphaRole"[], active_role = CASE WHEN redeemed_by_id IS NOT NULL THEN 'artist'::"AlphaRole" END
WHERE cohort = 'alpha-artist' AND NOT EXISTS (
  SELECT 1 FROM supporter_subscriptions s WHERE s.user_id=i.redeemed_by_id AND s.status='active' AND s.period_end > now()
);
UPDATE alpha_cohort_invites SET artist_pro_until=expires_at
WHERE cohort='alpha-artist' AND redeemed_by_id IS NOT NULL AND artist_pro_until IS NULL;

CREATE TABLE song_gifts (
  id TEXT PRIMARY KEY, code_hash TEXT NOT NULL UNIQUE, release_id TEXT NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
  track_id TEXT REFERENCES tracks(id) ON DELETE CASCADE, created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMP(3) NOT NULL, claimed_at TIMESTAMP(3), claimed_by_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  UNIQUE(claimed_by_id, track_id)
);
CREATE INDEX song_gifts_release_id_idx ON song_gifts(release_id);
CREATE TABLE song_downloads (
  id TEXT PRIMARY KEY, release_id TEXT NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
  track_id TEXT REFERENCES tracks(id) ON DELETE CASCADE, created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX song_downloads_release_id_track_id_idx ON song_downloads(release_id,track_id);
ALTER TABLE saved_hooks ADD COLUMN track_id TEXT REFERENCES tracks(id) ON DELETE SET NULL;
UPDATE saved_hooks s SET track_id=r.hook_track_id FROM releases r WHERE r.id=s.release_id AND r.hook_track_id IS NOT NULL;
