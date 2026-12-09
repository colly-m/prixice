const B = 1000000000000000000n; // 1e18 liquidity parameter (matches contracts)

function parseUnits(value: string, decimals: number): bigint {
  const [integerPart, fractionalPart = ""] = value.split(".");
  const padded = (fractionalPart + "0".repeat(decimals)).slice(0, decimals);
  return BigInt(integerPart + padded);
}

/**
 * LMSR price formula: price_i = exp(q_i/b) / sum(exp(q_j/b))
 * For binary markets this simplifies to:
 *   price(FASTER) = 1 / (1 + exp((q_SLOWER - q_FASTER) / b))
 * Uses log-sum-exp shift trick to avoid overflow.
 */
export function lmsrProbabilities(
  qFaster: bigint,
  qSlower: bigint,
  _b: bigint = B
): { faster: number; slower: number } {
  if (qFaster === 0n && qSlower === 0n) return { faster: 50, slower: 50 };

  const faster = Number(qFaster);
  const slower = Number(qSlower);
  const bNum = Number(B);

  // price = exp(q_faster/b) / (exp(q_faster/b) + exp(q_slower/b))
  // = 1 / (1 + exp((q_slower - q_faster) / b))
  const diff = (slower - faster) / bNum;
  const clamped = Math.max(-700, Math.min(700, diff)); // prevent overflow
  const fasterProb = 100 / (1 + Math.exp(clamped));
  return { faster: fasterProb, slower: 100 - fasterProb };
}

/**
 * Estimate USDC cost to buy `desiredUsdc` worth of shares at current price.
 * Returns (shares, maxCostUsdc) in contract units.
 * - shares: 18-decimal
 * - maxCostUsdc: 6-decimal (USDC)
 */
export function estimateBuyShares(
  _outcomeId: number,
  desiredUsdc: string,
  price: bigint | undefined
): { shares: bigint; maxCostUsdc: bigint } | null {
  if (!price || price === 0n) return null;
  const usdcRaw = parseUnits(desiredUsdc, 6);
  // shares = usdcAmount * SHARE_TO_USDC_SCALE / price
  // = usdcRaw * 1e12 / price_18decimal
  const shares = (usdcRaw * 1000000000000n) / price;
  return { shares, maxCostUsdc: (usdcRaw * 105n) / 100n };
}

/**
 * Estimate proceeds from selling `shares` of an outcome.
 */
export function estimateSellProceeds(
  _outcomeId: number,
  shares: string,
  price: bigint | undefined
): bigint {
  if (!price || price === 0n) return 0n;
  const sharesRaw = parseUnits(shares, 18);
  // proceeds = shares * price / 1e18 (approximate, ignoring LMSR curve)
  // For exact value, use quoteSellProceeds
  return (sharesRaw * price) / 1000000000000000000n;
}
