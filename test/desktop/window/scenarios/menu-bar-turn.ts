/**
 * The turn of the working arc (menu bar item, `createMenuBar`), on a clock the run moves: an item of its own over `tray.ts`'s, beside the
 * app's, with a lock, a sleep and an appearance that are the scenario's.
 */
import { mock } from "node:test";
import { createLock } from "../../../../desktop/main/os/gate.ts";
import { createMenuBar } from "../../../../desktop/main/os/menu-bar.ts";
import type { PanelState } from "../../../../desktop/main/os/menu-bar-look.ts";
import { nameOf } from "../menu-images.ts";
import { FakeTray } from "../tray.ts";

export default async function () {
  mock.timers.enable({ apis: ["setInterval"] });
  try {
    return drive();
  } finally {
    mock.timers.reset();
  }
}

function drive() {
  const lock = createLock();
  const here = { dark: false, still: false, changed: () => {} };
  const sleep = { suspend: () => {}, resume: () => {} };
  const items: FakeTray[] = [];
  const bar = createMenuBar(
    lock,
    (image) => {
      const item = new FakeTray(image);
      items.push(item);
      return item;
    },
    {
      dark: () => here.dark,
      reducedMotion: () => here.still,
      watch: (changed) => {
        here.changed = changed;
      },
    },
    {
      watch: (suspended, resumed) => {
        sleep.suspend = suspended;
        sleep.resume = resumed;
      },
    },
  );
  const item = () => items.at(-1) as FakeTray;
  const state = (face: PanelState["face"]) => bar.state({ face, waiting: 0, canCreate: true });
  const image = () => nameOf(item().image);
  /** One eighth of a second: how many images the item was given in it, and the one it has. */
  const eighth = () => {
    const before = item().sets;
    mock.timers.tick(125);
    return `${item().sets - before} ${image()}`;
  };
  const eighths = (count: number) => Array.from({ length: count }, eighth);

  bar.shown(true);
  const before = { image: image(), next: eighth() };
  state("working");
  const start = { image: image(), turn: eighths(9) };
  // The same state again, as the panel says it when only `canCreate` changes: one timer, and the turn goes on.
  state("working");
  state("working");
  const again = { image: image(), next: eighth() };
  here.dark = true;
  here.changed();
  const dark = { image: image(), next: eighth() };
  here.dark = false;
  here.changed();

  /** A condition that stops the turn: what the item shows at once and after, and what it shows once it ends. */
  const stops = (stop: () => void, end: () => void) => {
    eighths(2);
    stop();
    const stopped = { image: image(), next: eighths(3) };
    end();
    return { ...stopped, ended: image(), turns: eighth() };
  };
  const conditions = {
    locked: stops(lock.locked, lock.unlocked),
    typed: stops(lock.locked, () => lock.input("keyDown")),
    asleep: stops(
      () => sleep.suspend(),
      () => sleep.resume(),
    ),
    reducedMotion: stops(
      () => {
        here.still = true;
        state("working");
      },
      () => {
        here.still = false;
        state("working");
      },
    ),
    otherFace: stops(
      () => state("waiting"),
      () => state("working"),
    ),
  };

  // Reduce Motion switched on with no event: the next tick reads it.
  eighths(2);
  here.still = true;
  const unsaid = eighths(3);
  here.still = false;
  state("working");

  // The item removed: nothing more reaches it, whatever happens after.
  eighths(2);
  bar.shown(false);
  const removed = item();
  const drawn = removed.sets;
  mock.timers.tick(1000);
  state("working");
  here.changed();
  sleep.suspend();
  sleep.resume();
  const gone = { destroyed: removed.destroyed, drawn: removed.sets - drawn };
  bar.shown(true);
  const back = { image: image(), next: eighth() };

  eighths(2);
  bar.quitting();
  const quitting = { image: image(), next: eighths(3) };
  // A state told during the quit starts nothing again.
  state("working");
  const after = { image: image(), next: eighths(3) };

  return { before, start, again, dark, conditions, unsaid, gone, back, quitting, after };
}
