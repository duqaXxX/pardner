/**
 * A device that keeps a copy of its conversation, as the tests of the app's link take it: the app on a disk in memory, a run that read all
 * and saved it, and the next one. Shared by `app-link-copy.test.ts` and `app-link-search.test.ts`.
 */
import { AppCopy } from "../../src/protocol/app-copy.ts";
import type { AppLinkOptions } from "../../src/protocol/index.ts";
import type { Platform } from "../../src/protocol/platform.ts";
import { platform } from "../relay/support.ts";
import { app, stateField, storedOf, type World } from "./app-link-world.ts";
import { Disk } from "./copy-rig.ts";

/** The time every message of `world` says, which is today's here: a thread is as old as its messages say. */
export const NOW = 1_700_000_000_000;
export const today: Platform = Object.assign(Object.create(platform), { now: () => NOW });

/** The scene of a `world`, of this file's tests or of the search's. */
type Scene = Pick<World, "s">;

/** What a run of the app leaves the next one in the store and the outbox's file. */
export type Before = Pick<ReturnType<typeof app>, "writes" | "outWrites">;

/** The same after two runs, the second a `next` of the first. */
export const after = (first: Before, second: Before): Before => ({
  writes: [...first.writes, ...second.writes],
  outWrites: [...first.outWrites, ...second.outWrites],
});

/** The app of `w` with its copy on `disk`, and with `before` as the next run of the app after it. */
export function device(
  w: Scene,
  disk = new Disk(),
  before?: Before,
  over: Partial<AppLinkOptions> = {},
) {
  const outbox = before?.outWrites.at(-1);
  const a = app(
    w,
    {
      copy: (of) => new AppCopy({ ...of, disk }),
      ...(before && { stored: storedOf(before.writes), ...(outbox && { outbox }) }),
      ...over,
    },
    today,
  );
  return {
    ...a,
    disk,
    /** The start with no relay: what it told. */
    offline: () => a.settle(a.link.start(0), 0),
    /** What came since the position `since`, taken live. */
    push: (since: number, now = 1) => a.give(w.s.wire.push(since), now),
  };
}
/** A device that read all of `w` and saved it: the next launch goes on `from` there. */
export function saved(w: Scene, over: Partial<AppLinkOptions> = {}) {
  const d = device(w, undefined, undefined, over);
  const first = d.launch();
  d.link.saveCopy(true);
  return { ...d, first, from: w.s.wire.items.length };
}
export type Saved = ReturnType<typeof saved>;

/** The next run of `d`, on a folder of its own. */
export function next(w: Scene, d: Saved, over: Partial<AppLinkOptions> = {}) {
  const a = device(w, d.disk.clone(), d, over);
  return {
    ...a,
    /** The start and the first pass, which reads on from where `d` saved, no `get` answered. */
    online: (shape?: Parameters<typeof a.connect>[2]) => a.connect(0, d.from, shape),
  };
}

/** A thread closed whose messages are of the time `time`. */
export function talkedAt(w: World, time: number) {
  const root = w.prompt({ time });
  const answer = w.bot("not-run", { re: root.ref, thread: root.ref, time });
  const state = stateField(w, w.s.alice.first, root.ref, "done", time);
  return { ...root, answer, state };
}
