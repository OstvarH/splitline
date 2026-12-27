/** Rates are whole numbers of basis points: 250 is 2.5%, 10,000 is 100%. */
export const WHOLE = 10_000;

/** A share of an amount of zero or more, rounded once to the cent, with half a cent rounded up. */
export function percentOf(cents: bigint, rate: number): bigint {
  return (cents * BigInt(rate) * 2n + BigInt(WHOLE)) / BigInt(2 * WHOLE);
}

/**
 * Divides an amount by weights so that the parts add up to it exactly. Each cent left over by
 * rounding goes to the part that lost the most, and to the earlier one when they tie.
 */
export function allocate(cents: bigint, weights: readonly number[]): bigint[] {
  const total = BigInt(weights.reduce((sum, w) => sum + w, 0));
  if (total <= 0n) throw new RangeError('The weights must add up to more than zero');
  const parts = weights.map((w, i) => {
    const exact = cents * BigInt(w);
    return { i, share: exact / total, lost: exact % total };
  });
  let left = cents - parts.reduce((sum, p) => sum + p.share, 0n);
  for (const p of [...parts].sort((a, b) =>
    a.lost === b.lost ? a.i - b.i : a.lost > b.lost ? -1 : 1,
  )) {
    if (left === 0n) break;
    p.share += 1n;
    left -= 1n;
  }
  return parts.map((p) => p.share);
}
