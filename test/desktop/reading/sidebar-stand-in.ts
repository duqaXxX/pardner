/**
 * A sidebar source of its own, driven directly by the contract's changes (plan 2.6): what P3's first unit builds its rows against until
 * R's store exists, and the proof that the contract can be passed. It keeps the contract's identities by the rule the plan states: a part
 * of the snapshot is replaced only when it changed, and the snapshot only when a part did.
 */
import type { Hex } from "../../../app/pages/shared/reading/ids.ts";
import type {
  Arrangement,
  Names,
  Section,
  SidebarChannel,
  SidebarSnapshot,
  SidebarSource,
} from "../../../app/pages/shared/reading/sidebar-types.ts";
import type { Change, Harness } from "./sidebar-changes.ts";

const EMPTY_NAMES: Names = {
  channels: new Map(),
  persons: new Map(),
  personIcons: new Map(),
  devices: new Map(),
};
const NO_ARRANGEMENT: Arrangement = {
  askBeside: true,
  current: false,
  behind: false,
  notApplied: false,
};

/** The sections with `section` in place of the one of its id, or added. */
const withSection = (sections: readonly Section[] = [], section: Section): Section[] =>
  sections.some((s) => s.id === section.id)
    ? sections.map((s) => (s.id === section.id ? section : s))
    : [...sections, section];

/** A stand-in source and the harness that drives it with the contract's changes. */
export function standIn(): Harness & { readonly source: SidebarSource } {
  const waiting = new Map<Hex, number>();
  const listeners = new Set<() => void>();
  let snapshot: SidebarSnapshot = {
    channels: [],
    erased: new Set(),
    startEnded: false,
    names: EMPTY_NAMES,
    arrangement: NO_ARRANGEMENT,
    generation: 0,
  };

  /** The entries of `waiting` by id without the Panels channel, each kept as it was when its count is the same, the list kept when no entry changed. */
  function entries(panels: Hex | undefined): readonly SidebarChannel[] {
    const old = new Map(snapshot.channels.map((entry) => [entry.id, entry]));
    const next = [...waiting.keys()]
      .sort()
      .filter((id) => id !== panels)
      .map((id) => {
        const count = waiting.get(id) ?? 0;
        const kept = old.get(id);
        return kept && kept.waiting === count ? kept : { id, waiting: count };
      });
    const same =
      next.length === snapshot.channels.length && next.every((e, i) => e === snapshot.channels[i]);
    return same ? snapshot.channels : next;
  }

  const publish = (change: Partial<SidebarSnapshot>) => {
    const merged = { ...snapshot, ...change };
    const next = { ...merged, channels: entries(merged.arrangement.panels) };
    const changed = (Object.keys(next) as (keyof SidebarSnapshot)[]).some(
      (key) => next[key] !== snapshot[key],
    );
    if (!changed) return;
    snapshot = next;
    for (const listener of [...listeners]) listener();
  };

  const source: SidebarSource = {
    get: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };

  return {
    source,
    apply(change: Change) {
      switch (change.is) {
        case "add":
          if (!waiting.has(change.channel)) waiting.set(change.channel, 0);
          return publish({});
        case "remove":
          waiting.delete(change.channel);
          return publish({});
        case "waiting":
          if (waiting.has(change.channel)) waiting.set(change.channel, change.count);
          return publish({});
        case "name":
          return publish({
            names: {
              ...snapshot.names,
              channels: new Map(snapshot.names.channels).set(change.channel, change.name),
            },
          });
        case "section": {
          const { is: _, ...section } = change;
          return publish({
            arrangement: {
              ...snapshot.arrangement,
              current: true,
              sections: withSection(snapshot.arrangement.sections, section),
            },
          });
        }
        case "erase":
          waiting.delete(change.channel);
          return publish(
            snapshot.erased.has(change.channel)
              ? {}
              : { erased: new Set(snapshot.erased).add(change.channel) },
          );
        case "panels":
          return publish({ arrangement: { ...snapshot.arrangement, panels: change.channel } });
        case "startEnded":
          return publish({ startEnded: true });
        case "nothing":
          return publish({});
        case "reset":
          waiting.clear();
          return publish({
            erased: new Set(),
            startEnded: false,
            names: EMPTY_NAMES,
            arrangement: NO_ARRANGEMENT,
            generation: snapshot.generation + 1,
          });
      }
    },
  };
}
