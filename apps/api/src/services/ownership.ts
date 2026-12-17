// A blank purchase key covers a single or a pre-existing whole release.
export function songAccess(collectorId: string) {
  return {
    purchases: { where: { collectorId }, select: { songKey: true } },
    gifts: { where: { claimedById: collectorId }, select: { trackId: true } },
  };
}

export function ownsSong(release: { purchases: { songKey: string }[]; gifts: { trackId: string | null }[] }, trackId?: string | null) {
  return release.purchases.some(p => !p.songKey || p.songKey === trackId) ||
    !!trackId && release.gifts.some(g => g.trackId === trackId);
}
