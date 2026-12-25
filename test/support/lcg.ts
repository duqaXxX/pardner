/** A seeded generator, each call a number under `count`: the writer oracle's, 64-bit, taking the bits above the 33rd. */
export function lcg(start: bigint): (count: number) => number {
  let seed = start;
  const MASK = (1n << 64n) - 1n;
  return (count) => {
    seed = (seed * 6364136223846793005n + 1442695040888963407n) & MASK;
    return Number((seed >> 33n) % BigInt(count));
  };
}
