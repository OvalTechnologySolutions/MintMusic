import { AppError, NotFoundError } from '../lib/errors.js';
import { post, sandboxOnly, type Tx } from './ledger.js';

// Tie the refund to a specific acquisition so a stale dialog cannot return a later purchase.
export async function returnSong(tx: Tx, userId: string, purchaseId: string, expectedCents: number, key: string) {
  sandboxOnly();
  const purchase = await tx.purchase.findFirst({
    where: { id: purchaseId, collectorId: userId },
    include: { walletTransaction: { include: { entries: { include: { account: true } } } } },
  });
  if (!purchase) throw new NotFoundError('Song already removed or unavailable.');
  const { amountCents, walletTransaction: original, releaseId, songKey } = purchase;
  if (expectedCents !== amountCents || purchase.stripePaymentId) throw new AppError('Check the original payment.', 409, 'PAYMENT_CHANGED');
  let transactionId: string | undefined;
  if (amountCents) {
    if (!original || original.kind !== 'drop_purchase' || original.actorId !== userId || original.environment !== 'sandbox' ||
        original.grossMicros !== BigInt(amountCents) * 10000n) throw new AppError('Purchase could not be verified.', 409, 'INVALID_PAYMENT');
    const refund = await post(tx, userId, 'reversal', key, original.entries.map(({ account, amountMicros }) => ({
      kind: account.kind, ownerId: account.ownerId ?? undefined, amount: -amountMicros,
    })), { releaseId, songKey, purchaseId }, undefined, original.id);
    transactionId = refund.id;
  }
  await tx.purchase.delete({ where: { id: purchaseId } });
  await tx.playbackSession.updateMany({ where: { userId, releaseId, ...(songKey ? { trackId: songKey } : {}),
    kind: 'full', closedAt: null }, data: { closedAt: new Date(), expiresAt: new Date() } });
  return { transactionId, body: { refundedCents: amountCents } };
}
