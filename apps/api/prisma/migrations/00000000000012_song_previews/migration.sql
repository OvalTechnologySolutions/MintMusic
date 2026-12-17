BEGIN;
-- Only an offset is needed. Keep artist-selected starts when the new window fits.
ALTER TABLE media_assets ADD COLUMN preview_start_ms INTEGER NOT NULL DEFAULT 0;
UPDATE media_assets SET preview_start_ms = hook_start_ms
 WHERE NOT private_proof AND NOT is_demo AND hook_start_ms + 20000 <= duration_ms;
ALTER TABLE media_assets ADD CONSTRAINT preview_within_song CHECK
 (preview_start_ms >= 0 AND (preview_start_ms = 0 OR (duration_ms IS NOT NULL AND preview_start_ms + 20000 <= duration_ms)));
UPDATE media_assets SET hook_start_ms = NULL, hook_end_ms = NULL, hook_storage_key = NULL,
 hook_error = NULL, hook_status = NULL, hook_revision = hook_revision + 1 WHERE hook_status IS NOT NULL OR hook_start_ms IS NOT NULL;
-- Keep the original table so existing likes, timestamps and per-track counts survive.
ALTER TABLE saved_hooks ADD COLUMN song_key TEXT NOT NULL DEFAULT '';
UPDATE saved_hooks SET song_key = track_id WHERE track_id IS NOT NULL;
ALTER TABLE saved_hooks DROP CONSTRAINT saved_hooks_pkey, ADD PRIMARY KEY (user_id, release_id, song_key);
UPDATE releases r SET price_cents = 25
 FROM media_assets m WHERE m.id = r.media_asset_id AND m.is_demo AND m.storage_key LIKE 'demo/%'
 AND r.id = r.scene_slug || '-' || RIGHT(r.id, 1) AND RIGHT(r.id, 1) IN ('0','1','2') AND r.price_cents = 0;
UPDATE collector_series SET title = 'Mint Discovery Badge', perks = ARRAY['Numbered Dawn badge', 'Unlocks the limited-edition Chrome Mint layout']
 WHERE id = 'alpha-discovery';
UPDATE collector_series SET title = 'Mint Core Badge', perks = ARRAY['Numbered Dawn badge', 'Unlocks the limited-edition Gold Mint layout']
 WHERE id = 'alpha-core';
COMMIT;
