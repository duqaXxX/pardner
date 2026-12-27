import type { TurnEndFields } from "../../../src/chat/seam.ts";

/** A turn that worked and reported nothing else, `over` it what a test is about. */
export const turnEnd = (over: Partial<TurnEndFields> = {}): TurnEndFields => ({
  bypass: false,
  planning: false,
  model: null,
  advisor: null,
  effort: null,
  effortObserved: null,
  folder: null,
  branch: null,
  gitUntrusted: false,
  changes: null,
  sessionTokens: null,
  contextPercent: null,
  sessionLimit: null,
  weekLimit: null,
  account: null,
  accountPlan: null,
  sessionCost: null,
  work: { durationMs: 12_000, doneAt: 1_763_999_820_000 },
  ...over,
});
