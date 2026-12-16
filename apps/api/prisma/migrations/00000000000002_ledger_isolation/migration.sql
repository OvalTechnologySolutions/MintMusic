BEGIN;

CREATE TABLE ledger_deployment (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  environment "LedgerEnvironment" NOT NULL
);
INSERT INTO ledger_deployment(environment)
  SELECT DISTINCT environment FROM wallet_accounts
  UNION SELECT 'live'::"LedgerEnvironment" FROM wallet_fundings
  UNION SELECT 'sandbox'::"LedgerEnvironment" FROM media_assets WHERE is_demo;
CREATE TRIGGER immutable_mode BEFORE UPDATE OR DELETE ON ledger_deployment FOR EACH ROW EXECUTE FUNCTION reject_edits();

CREATE FUNCTION enforce_ledger_mode() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  requested "LedgerEnvironment";
BEGIN
  IF TG_TABLE_NAME = 'wallet_accounts' THEN requested := NEW.environment;
  ELSIF TG_TABLE_NAME = 'wallet_fundings' THEN requested := 'live';
  ELSE requested := 'sandbox'; END IF;
  INSERT INTO ledger_deployment(environment) VALUES (requested) ON CONFLICT DO NOTHING;
  IF NOT EXISTS (SELECT 1 FROM ledger_deployment WHERE environment = requested) THEN
    RAISE EXCEPTION 'Mixed ledger environments prohibited';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER check_account_mode BEFORE INSERT ON wallet_accounts FOR EACH ROW EXECUTE FUNCTION enforce_ledger_mode();
CREATE TRIGGER check_checkout_mode BEFORE INSERT ON wallet_fundings FOR EACH ROW EXECUTE FUNCTION enforce_ledger_mode();
CREATE TRIGGER check_fixture_mode BEFORE INSERT OR UPDATE ON media_assets FOR EACH ROW WHEN (NEW.is_demo) EXECUTE FUNCTION enforce_ledger_mode();

CREATE FUNCTION check_entry_totals() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT sum(amount_micros) FROM ledger_entries WHERE transaction_id = NEW.transaction_id) <> 0
    OR (SELECT sum(amount_micros) FROM ledger_entries WHERE transaction_id = NEW.transaction_id AND amount_micros > 0)
       <> (SELECT gross_micros FROM wallet_transactions WHERE id = NEW.transaction_id) THEN
    RAISE EXCEPTION 'inconsistent journal totals';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER check_entry_totals AFTER INSERT ON ledger_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_entry_totals();

CREATE FUNCTION check_release_splits() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT sum(share_bps) FROM release_splits WHERE release_id = NEW.release_id) <> 10000 THEN
    RAISE EXCEPTION 'invalid release splits';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER check_release_splits AFTER INSERT ON release_splits
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_release_splits();
UPDATE playback_sessions SET closed_at = now() WHERE id IN (
  SELECT id FROM (SELECT id, row_number() OVER (PARTITION BY user_id ORDER BY created_at DESC, id DESC) AS position
    FROM playback_sessions WHERE kind = 'full' AND closed_at IS NULL AND media_asset_id IS NOT NULL) ranked WHERE position > 1
);
CREATE UNIQUE INDEX one_current_full_session ON playback_sessions(user_id) WHERE kind = 'full' AND closed_at IS NULL AND media_asset_id IS NOT NULL;
CREATE INDEX play_event_session ON play_events(session_id);
COMMIT;
