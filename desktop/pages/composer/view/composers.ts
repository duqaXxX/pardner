/**
 * The controllers of a window's places, one for each (Swift's `Composers`): the channel's and each thread's, made when first asked and
 * told what the main process says of their place. `stop` is the one function the activity row and a board row call (plan 5.8).
 */
import { placeKey } from "../../../composer-rules.ts";
import type { HostApi } from "../../../host-interface.ts";
import { canCommand, stop as stopWord } from "../model/control.ts";
import type { Place } from "../model/place.ts";
import { type Controller, createController, type World } from "./controller.ts";
import { createPart, type FieldPart, type PartDeps, type PartHost } from "./field-part.ts";

export interface ComposersDeps {
  host: PartHost & Pick<HostApi, "onComposerChanged">;
  world(): World;
  changes(listener: () => void): () => void;
  frame(run: () => void): () => void;
  /** What makes the field of a place's card (`webField`); a window with none has no field to mount. */
  field?: PartDeps["kit"];
  /** Whether Return sends (the default, the small composer) or Command-Return does (the composer's window). */
  sends?: boolean;
  /** Opens the place's window: the small composer's Control-G, its window button and the stub's `Show`. */
  expand?: (place: Place) => void;
}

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
  /** Opens the place's window with the draft the page has typed set first, so that the window reads it; none where the page opens no window. */
  readonly expand: ((place: Place) => void) | undefined;
  /** The pairing ended: every controller is closed and forgotten; the registry stays for the next. */
  drop(): void;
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
      });
      controllers.set(key, controller);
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
    drop() {
      for (const controller of controllers.values()) controller.close();
      controllers.clear();
      parts.clear();
    },
  };
}
