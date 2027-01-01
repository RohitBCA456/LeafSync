// Money is handled in integer paise and weights in hundredths of a kg,
// so shares always add up exactly.
export interface BatchInput {
  userId: number;
  acceptedWeightKg: number;
  qualityMultiplier: number;
}

const effectiveWeight = (b: BatchInput): bigint =>
  BigInt(Math.round(b.acceptedWeightKg * 100)) * BigInt(Math.round(b.qualityMultiplier * 10000));

const roundDiv = (a: bigint, b: bigint): bigint => (a + b / 2n) / b;

export const calculateSettlement = (
  batches: BatchInput[],
  ratePaisePerKg: number,
  freightPaise: number,
  platformFeeBps: number,
) => {
  const weights = new Map<number, bigint>();
  for (const b of batches) {
    weights.set(b.userId, (weights.get(b.userId) ?? 0n) + effectiveWeight(b));
  }
  const total = [...weights.values()].reduce((a, w) => a + w, 0n);

  const leafValue = roundDiv(total * BigInt(ratePaisePerKg), 1_000_000n);
  const growerPool = roundDiv(leafValue * BigInt(10000 - platformFeeBps), 10000n);

  // Largest remainder: leftover paise go to the biggest fractions
  const shares = [...weights].map(([userId, w]) => ({
    userId,
    amount: total === 0n ? 0n : (growerPool * w) / total,
    remainder: total === 0n ? 0n : (growerPool * w) % total,
  }));
  let left = total === 0n ? 0n : growerPool - shares.reduce((a, s) => a + s.amount, 0n);
  for (const s of [...shares].sort((a, b) =>
    a.remainder === b.remainder ? a.userId - b.userId : a.remainder > b.remainder ? -1 : 1,
  )) {
    if (left === 0n) break;
    s.amount += 1n;
    left -= 1n;
  }

  return {
    leafValuePaise: Number(leafValue),
    invoiceTotalPaise: Number(leafValue) + freightPaise,
    platformFeePaise: Number(leafValue - growerPool),
    growerShares: shares.map((s) => ({ userId: s.userId, amountPaise: Number(s.amount) })),
  };
};

export const weightedPluckTime = (batches: { weightKg: number; pluckedAt: Date }[]): Date => {
  const total = batches.reduce((a, b) => a + b.weightKg, 0);
  if (total <= 0) throw new Error("Total weight cannot be zero");
  return new Date(
    Math.round(batches.reduce((a, b) => a + b.weightKg * b.pluckedAt.getTime(), 0) / total),
  );
};
