/**
 * This Mac's settings as the read marks see them: what `prefs:get` answers, each `prefs:set` held and checked by the contract, and what
 * `prefs:changed` tells when a test makes another writer's change.
 */
import assert from "node:assert/strict";
import { type ArgOf, type Prefs, REQUESTS } from "../../../desktop/host-interface.ts";
import { DEFAULT_PREFS } from "../../../desktop/main/prefs.ts";
import { startReadMarks } from "../../../desktop/pages/requests/board/read-marks.ts";

export function marksHost(read?: Prefs["read"]) {
  const writes: ArgOf<"prefs:set">[] = [];
  let prefs: Prefs = { ...DEFAULT_PREFS, ...(read && { read }) };
  const listeners = new Set<(prefs: Prefs) => void>();
  return {
    writes,
    onPrefs(listener: (prefs: Prefs) => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** `prefs:changed`: the settings, with `read` in them when given, told to every listener. */
    hear(read?: Prefs["read"]) {
      prefs = { ...prefs, ...(read && { read }) };
      for (const listener of listeners) listener(structuredClone(prefs));
    },
    /** What the settings hold. */
    get read() {
      return prefs.read;
    },
    prefs: async () => prefs,
    setPrefs: async (change: ArgOf<"prefs:set">) => {
      assert.ok(REQUESTS["prefs:set"].arg.is(change), "the contract takes what is written");
      writes.push(structuredClone(change));
      prefs = { ...prefs, ...(change.read && { read: structuredClone(change.read) }) };
      return undefined;
    },
  };
}

/** The marks over `host` once the settings are read. */
export async function loadedMarks(host = marksHost(), now: () => number = () => 1000) {
  const marks = startReadMarks(host, now);
  await host.prefs();
  return marks;
}
