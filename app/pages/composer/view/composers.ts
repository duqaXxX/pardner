/**
 * The controllers of a window's places, one for each: the channel's, each thread's and the panels' own, made when
 * first asked and told what the main process says of their place. What a panel's composer queued is told to the channel's others, which
 * then draw none of it. `stop` is the one function the activity row and a board row call (plan 5.8).
 */

import { opensThread, placeKey } from "../../../composer-rules.ts";
import type { Device, HostApi } from "../../../host-interface.ts";
import type { ReadingStore } from "../../shared/reading/store.ts";
import { joined } from "../../shared/store.ts";
import { canCommand, stop as stopWord } from "../model/control.ts";
import type { Place } from "../model/place.ts";
import type { Claims } from "../model/rows.ts";
import { type Controller, createController, type World } from "./controller.ts";
import { createPart, type FieldPart, type PartDeps, type PartHost } from "./field-part.ts";
import type { LinkStore } from "./hooks.ts";

export interface ComposersDeps {
  host: PartHost & Pick<HostApi, "onComposerChanged">;
  /** Moves what one place's draft holds to another's in the main process; only the main window moves a draft. */
  move?: HostApi["moveDraft"];
  world(): World;
  changes(listener: () => void): () => void;
  frame(run: () => void): () => void;
  /** What makes the field of a place's card (`webField`); a window with none has no field to mount. */
  field?: PartDeps["kit"];
  /** Whether Return sends (the default, the small composer) or Command-Return does (the composer's window). */
  sends?: boolean;
  /** Opens the place's window: the small composer's Control-G, its window button and the stub's `Show`. */
  expand?: (place: Place) => void;
  /** Opens a channel's settings window, for a bare `/bind`; a window that may not open one has none and shows a notice. */
  openSettings?: (channel: string) => void;
  /** The device a refusal's line names; the Mac where none. */
  device?: Device;
  /**
   * Hears a send of a channel's own composer that opens a thread, when it starts; what it gives back is told once how it ended: the
   * message's name, or nothing when it was not queued.
   */
  sending?: (channel: string) => (name: string | undefined) => void;
}

/** A composer's `world` and `changes` over a page's reading and link stores. */
export const composerSources = (
  reading: Pick<ReadingStore, "subscribe" | "snapshot">,
  link: LinkStore,
): Pick<ComposersDeps, "world" | "changes"> => ({
  world: () => {
    const { devices, channels } = link.get();
    return { reading: reading.snapshot().reading, devices, channels };
  },
  changes: joined(reading, link),
});

/** The Stop of a session: whether it can be pressed, and its press. */
export interface Stopper {
  subscribe(listener: () => void): () => void;
  can(channel: string, thread: string): boolean;
  /** `/stop` once for a press (a held key sends nothing); a failure leaves a failed row in the thread's composer. */
  press(channel: string, thread: string, key?: { repeat?: boolean }): Promise<void>;
}

export interface Composers {
  of(place: Place): Controller;
  /** The field's part of a place, made once and mounted on each field the card shows. */
  part(place: Place): FieldPart;
  readonly stop: Stopper;
  /** The panel's `Send to`: what the draft of `from` holds goes to that of `to`, both panel places. */
  hand(from: Place, to: Place): void;
  /** Opens the place's window with the draft the page has typed set first, so that the window reads it; none where the page opens no window. */
  readonly expand: ((place: Place) => void) | undefined;
  /** The pairing ended: every controller is closed and forgotten; the registry stays for the next. */
  drop(): void;
}

/** Follows each send of `controller` from its `calling` entry to the answer; an entry first seen later is none of this page's sends. */
function followSends(controller: Controller, sending: NonNullable<ComposersDeps["sending"]>) {
  const { channel } = controller.place;
  const seen = new Set<string>();
  const calls = new Map<string, (name: string | undefined) => void>();
  return () => {
    const { entries } = controller.get();
    for (const entry of entries) {
      if (seen.has(entry.id)) continue;
      seen.add(entry.id);
      // Judged now: the entry's files are emptied once the call has answered.
      if (
        entry.phase === "calling" &&
        entry.label !== undefined &&
        opensThread(entry.text, (entry.files?.length ?? 0) > 0)
      )
        calls.set(entry.id, sending(channel));
    }
    for (const [id, answer] of calls) {
      const entry = entries.find((one) => one.id === id);
      if (entry?.phase === "calling") continue;
      calls.delete(id);
      answer(entry?.phase === "queued" ? entry.name : undefined);
    }
  };
}

/**
 * The registry of a window's composers: `of(place)` makes the place's controller on its first ask and starts nothing (a render calls it
 * again and again); the first read is the view's effect, which asks `load()` of the controller.
 */
export function createComposers(deps: ComposersDeps): Composers {
  const controllers = new Map<string, Controller>();
  const parts = new Map<string, FieldPart>();
  const frame = deps.frame;
  deps.host.onComposerChanged(({ place, state }) =>
    controllers.get(placeKey(place))?.changed(state),
  );
  // By channel: the names its panels queued, which only grow while the pairing lasts, and what the others were last told.
  const queued = new Map<string, Set<string>>();
  const told = new Map<string, { claims: Claims; key: string }>();
  const gather = (channel: string) => {
    let names = queued.get(channel);
    if (!names) {
      names = new Set();
      queued.set(channel, names);
    }
    const calling: Claims["calling"][number][] = [];
    for (const { place, get } of controllers.values()) {
      if (!place.panel || place.channel !== channel) continue;
      for (const entry of get().entries) {
        if (entry.name !== undefined) names.add(entry.name);
        if (entry.phase === "calling")
          calling.push({ ...(place.thread !== undefined && { thread: place.thread }), entry });
      }
    }
    // Names only join the set, so its size says whether it changed.
    const key = JSON.stringify([names.size, calling.map((call) => call.entry.id)]);
    if (
      told.get(channel)?.key === key ||
      (names.size === 0 && !told.has(channel) && calling.length === 0)
    )
      return;
    const claims = { names: new Set(names), calling };
    told.set(channel, { claims, key });
    for (const controller of controllers.values())
      if (!controller.place.panel && controller.place.channel === channel) controller.claim(claims);
  };
  const of = (place: Place): Controller => {
    const key = placeKey(place);
    let controller = controllers.get(key);
    if (!controller) {
      controller = createController({
        host: deps.host,
        place,
        world: deps.world,
        changes: deps.changes,
        frame,
        ...(deps.openSettings && { openSettings: deps.openSettings }),
        ...(deps.device && { device: deps.device }),
      });
      controllers.set(key, controller);
      const { channel } = place;
      if (place.panel) controller.subscribe(() => gather(channel));
      else {
        const claimed = told.get(channel);
        if (claimed) controller.claim(claimed.claims);
        if (place.thread === undefined && deps.sending)
          controller.subscribe(followSends(controller, deps.sending));
      }
    }
    return controller;
  };
  // The text typed in the frame that has not come is set before the window asks for the draft: the window's page reads main's copy.
  const expand =
    deps.expand &&
    ((place: Place) => {
      of(place).flush();
      deps.expand?.(place);
    });
  const part = (place: Place): FieldPart => {
    const key = placeKey(place);
    let made = parts.get(key);
    if (!made) {
      const { field, sends } = deps;
      if (!field) throw new Error("This window has no field to make");
      made = createPart({
        controller: of(place),
        host: deps.host,
        world: deps.world,
        changes: deps.changes,
        frame,
        kit: field,
        ...(sends !== undefined && { sends }),
        ...(expand && { expand: () => expand(place) }),
      });
      parts.set(key, made);
    }
    return made;
  };
  const stopper: Stopper = {
    subscribe: deps.changes,
    can: (channel, thread) => canCommand({ place: { channel, thread }, ...deps.world() }),
    async press(channel, thread, key) {
      const place = { channel, thread };
      const word = stopWord({ place, ...deps.world() }, key);
      if (word) await of(place).command(word);
    },
  };
  return {
    of,
    part,
    expand,
    stop: stopper,
    hand(from, to) {
      const [source, target] = [placeKey(from), placeKey(to)];
      if (source === target) return;
      // What either field typed since its last frame is main's first: the move is of main's drafts.
      controllers.get(source)?.flush();
      controllers.get(target)?.flush();
      void deps.move?.({ from, to }).catch(() => {});
    },
    drop() {
      for (const controller of controllers.values()) controller.close();
      controllers.clear();
      parts.clear();
      queued.clear();
      told.clear();
    },
  };
}
