/**
 * What the sidebar reads of the reading model (plan 2.6) and nothing else: the types P3 builds its rows and its stand-in against, and the
 * contract file `test/desktop/reading/sidebar-contract.ts` both sides run. `Names`, `Arrangement` and `Section` are declared here and
 * `reading.ts` imports them, so that this file compiles alone.
 */
import type { NotifyToggles } from "../../../../src/protocol/notify-toggles.ts";
import type { Hex } from "./ids.ts";

/** The names the link shows (names design 3), by the id each names: a channel's, the person's and a device's. A bot is named by its profile. */
export interface Names {
  readonly channels: ReadonlyMap<Hex, string>;
  readonly persons: ReadonlyMap<Hex, string>;
  /** The picture of the profile the person's name belongs to, by the person; absent when the profile has none. */
  readonly personIcons: ReadonlyMap<Hex, Uint8Array>;
  readonly devices: ReadonlyMap<Hex, string>;
}

/** A section as the sidebar draws it: its channels in order and the section it sits in, none for the top level. */
export interface Section {
  readonly id: string;
  readonly name: string;
  readonly channels: readonly Hex[];
  readonly parent?: string;
}

/** What the arrangement effect tells (sections design 4.1): the tree, the Panels channel, the person's `askBeside` (#682) and notification toggles (push design 6), and the flags of the lines of 3.1 and 3.2. */
export interface Arrangement {
  readonly sections?: readonly Section[];
  readonly panels?: Hex;
  readonly askBeside: boolean;
  readonly notify?: NotifyToggles;
  readonly current: boolean;
  readonly behind: boolean;
  readonly notApplied: boolean;
}

/** A held channel and the threads waiting for the person in it; 0 for none. */
export interface SidebarChannel {
  readonly id: Hex;
  readonly waiting: number;
  /** A thread of it is on its way: the count may lack it. */
  readonly coming?: boolean;
}

export interface SidebarSnapshot {
  /** The held channels, the Panels channel left out, by id: a new list only when a channel came or went or a count changed, and an entry of the same count keeps its object. */
  readonly channels: readonly SidebarChannel[];
  readonly erased: ReadonlySet<Hex>;
  readonly startEnded: boolean;
  readonly names: Names;
  readonly arrangement: Arrangement;
  readonly personName?: string;
  readonly personIcon?: Uint8Array;
  readonly generation: number;
}

export interface SidebarSource {
  get(): SidebarSnapshot;
  subscribe(listener: () => void): () => void;
}
