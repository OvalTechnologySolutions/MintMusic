export function micros(cents: number): bigint {
  if (!Number.isSafeInteger(cents) || cents < 0) throw new RangeError('Invalid cents');
  return BigInt(cents) * 10_000n;
}

export function allocate(total: bigint, weights: { id: string; weight: bigint }[]) {
  const sum = weights.reduce((value, part) => value + part.weight, 0n);
  if (total < 0n || sum <= 0n || weights.some(part => part.weight < 0n) || new Set(weights.map(part => part.id)).size !== weights.length) {
    throw new RangeError('Invalid allocation');
  }
  const parts = weights.map(({ id, weight }) => ({ id, amount: total * weight / sum, remainder: total * weight % sum }));
  parts.sort((left, right) => left.remainder === right.remainder ? (left.id < right.id ? -1 : 1) : left.remainder > right.remainder ? -1 : 1);
  let residue = total - parts.reduce((value, part) => value + part.amount, 0n);
  return parts.map(({ id, amount }) => ({ id, amount: amount + (residue-- > 0n ? 1n : 0n) }));
}
