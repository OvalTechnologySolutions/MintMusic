BEGIN;
-- Empty keys preserve prior whole-release grants, including free claims and gifts.
ALTER TABLE purchases ADD COLUMN song_key TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX purchases_collector_id_release_id_song_key_key ON purchases(collector_id, release_id, song_key);
DROP INDEX purchases_collector_id_release_id_key;

UPDATE releases SET price_cents = 25 WHERE type IN ('single', 'ep', 'album') AND price_cents <> 25;
ALTER TABLE releases ADD CONSTRAINT song_price CHECK (type NOT IN ('single', 'ep', 'album') OR price_cents = 25);
COMMIT;
