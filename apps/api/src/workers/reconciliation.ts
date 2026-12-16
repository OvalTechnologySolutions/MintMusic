import { assertLedgerMode, disconnectPrisma, getPrisma } from '../lib/prisma.js';

try {
  await assertLedgerMode();
  const db = await getPrisma();
  const [counts] = await db.$queryRaw<Record<string, number>[]>`
    SELECT
      (SELECT count(*)::integer FROM (
        SELECT journal.id FROM wallet_transactions journal LEFT JOIN ledger_entries line ON line.transaction_id = journal.id
        GROUP BY journal.id HAVING count(line.id) < 2 OR sum(line.amount_micros) <> 0 OR
          sum(line.amount_micros) FILTER (WHERE line.amount_micros > 0) <> journal.gross_micros
      ) unbalanced) AS unbalanced,
      (SELECT count(*)::integer FROM (
        SELECT account.id FROM wallet_accounts account LEFT JOIN ledger_entries line ON line.account_id = account.id
        GROUP BY account.id HAVING account.balance_micros <> coalesce(sum(line.amount_micros), 0)
          OR (account.balance_micros < 0 AND account.kind <> 'funding_clearing')
      ) balances) AS balances,
      (SELECT count(*)::integer FROM (
        SELECT edition_id FROM collector_listings WHERE status = 'active' GROUP BY edition_id HAVING count(*) > 1
      ) listings) AS duplicate_listings,
      (SELECT count(*)::integer FROM wallet_transactions journal WHERE
        (kind = 'sync_purchase' AND NOT EXISTS (SELECT 1 FROM micro_sync_licenses WHERE wallet_transaction_id = journal.id)) OR
        (kind = 'drop_purchase' AND NOT EXISTS (SELECT 1 FROM purchases WHERE wallet_transaction_id = journal.id)) OR
        (kind IN ('edition_primary','edition_resale') AND NOT EXISTS (SELECT 1 FROM collector_transfers WHERE wallet_transaction_id = journal.id))
      ) AS missing_fulfillment,
      (SELECT count(*)::integer FROM monthly_payout_pools WHERE status = 'open' AND period_end < now() - interval '5 minutes') AS overdue_pools`;
  console.info(JSON.stringify(counts));
  if (Object.values(counts).some(count => count !== 0)) process.exitCode = 1;
} finally {
  await disconnectPrisma();
}
