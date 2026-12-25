/**
 * The channels the owner folded or opened on the sessions board (issue 620), as this device's settings keep them: a channel id and two
 * bits, never sent. The store owns the first read, the order of the writes and the echo of an older one; what a press makes of a fold
 * is the board's (`sessions.ts`). A write holds one channel's whole entry, which the main half merges (`main/prefs-store.ts`).
 */
import type { HostApi, Prefs } from "../../../host-interface.ts";
import { hearPrefs, prefsWriter } from "../../shared/prefs.ts";
import type { Hex } from "../../shared/reading/ids.ts";
import { heldValue } from "../../shared/store.ts";

type Entries = NonNullable<Prefs["folds"]>;
/** One channel's: `folded` shuts it in `To verify` and `To publish`, `openInActive` opens it in `Active`; neither is a channel never pressed. */
export type Fold = Entries[string];

export interface Folds {
  /** The folds by channel; none until the settings are read. */
  get(): Readonly<Entries> | undefined;
  subscribe(listener: () => void): () => void;
  /** `channel`'s fold is now `fold`, `{}` to remove it. */
  set(channel: Hex, fold: Fold): void;
  /** The folds of the channels `keep` says no to are removed, once the settings are read; with none to remove, nothing is written. */
  keep(keep: (channel: Hex) => boolean): void;
}

export function startFolds(host: Pick<HostApi, "prefs" | "setPrefs" | "onPrefs">): Folds {
  const state = heldValue<Readonly<Entries> | undefined>(undefined);
  /** The channels kept, of every `keep` asked before the settings were read. */
  let early: ((channel: Hex) => boolean) | undefined;
  // Nothing is written when the settings cannot be read.
  let read = false;
  const { write, writing } = prefsWriter(host);
  const keep = (kept: (channel: Hex) => boolean) => {
    // A refused first read leaves the stored folds unknown: the drop waits for the settings to be heard.
    if (!read) {
      const before = early;
      early = before ? (channel) => before(channel) && kept(channel) : kept;
      return;
    }
    const now = state.get() as Entries;
    const gone = Object.keys(now).filter((channel) => !kept(channel));
    if (gone.length === 0) return;
    state.put(Object.fromEntries(Object.entries(now).filter(([channel]) => kept(channel))));
    write({ folds: Object.fromEntries(gone.map((channel) => [channel, {}])) });
  };
  const heard = ({ folds }: Prefs) => {
    if (!read) {
      read = true;
      state.put(folds ?? {});
      if (early) keep(early);
      early = undefined;
    } else if (folds !== undefined && !writing()) {
      // While the page writes, what is heard is older than its own, or its echo.
      state.put(folds);
    }
  };
  // Settings that cannot be read draw every channel as never pressed; folds a change already brought stay.
  hearPrefs(host, heard, () => {
    if (!read) state.put({});
  });

  return {
    get: state.get,
    subscribe: state.subscribe,
    set(channel, fold) {
      const now = state.get();
      if (!now) return;
      const { [channel]: _, ...rest } = now;
      state.put(fold.folded || fold.openInActive ? { ...rest, [channel]: fold } : rest);
      if (read) write({ folds: { [channel]: fold } });
    },
    keep,
  };
}
