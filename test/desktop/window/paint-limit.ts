/**
 * How long the drawing of a large screen may take in a test, with room for a slow runner: a hosted macOS runner has shown 849 and 1478 ms
 * for one drawing (2026-12-08 and 09) that takes about 200 ms on an Apple silicon Mac. It stops a drawing that has become many times
 * slower, and lets a smaller regression pass.
 */
export const PAINT_LIMIT_MS = 10_000;
