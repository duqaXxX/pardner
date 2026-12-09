/** This Mac's settings as the read marks see them: what `prefs:get` answers, and each `prefs:set` held and checked by the contract. */
import assert from "node:assert/strict";
import { type ArgOf, type Prefs, REQUESTS } from "../../../desktop/host-interface.ts";
import { DEFAULT_PREFS } from "../../../desktop/main/prefs.ts";
import { startReadMarks } from "../../../desktop/pages/requests/board/read-marks.ts";

export function marksHost(read?: Prefs["read"]) {
  const writes: ArgOf<"prefs:set">[] = [];
  let prefs: Prefs = { ...DEFAULT_PREFS, ...(read && { read }) };
  return {
    writes,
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
