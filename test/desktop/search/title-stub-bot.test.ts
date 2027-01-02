/**
 * End to end, the package's guard of rule R5 of the stub headers design for the search by title (search by title design 2026-12-22, E1): the candidates come from the
 * real link, the batch is opened by its `searchOpen` and answered by the relay, and the effects it gives go to the page's search model as the hub would publish them.
 * A relay that relabels the root's stub with another `to` (a member M's, who wrote a title of her own) must never make M's title count: the root's signed header
 * is not its stub's, so opening it faults and the run stops.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ArgOf, Found, Results } from "../../../app/host-interface.ts";
import { hostCandidate, searchFilters, searchScope } from "../../../app/link/host-values.ts";
import { createSearch } from "../../../app/pages/shell/search/model.ts";
import type { AppEffect } from "../../../src/protocol/index.ts";
import { head } from "../../../src/protocol/items.ts";
import {
  type App,
  answer,
  app,
  asked,
  launchRelabelled,
  only,
  text,
  type World,
  world,
} from "../../protocol/search-world.ts";
import { type FakeHost, fakeReading, ManualClock, until } from "./rig.ts";

const title = (words: string) => JSON.stringify({ title: words });

/** The page's three search calls, served by the link of `a` and a relay that answers a batch in the order `relay` says. */
function linked(
  a: App,
  w: World,
  reading: ReturnType<typeof fakeReading>,
  relay: (positions: number[]) => number[],
) {
  let now = 1;
  return {
    searchCandidates: async (
      arg: ArgOf<"search:candidates">,
    ): Promise<Results["search:candidates"]> => {
      const list = a.link.searchCandidates(
        searchScope(arg.scope),
        searchFilters(arg.from, arg.since),
        ++now,
      );
      if (typeof list === "string") return { is: "refused", why: list };
      return { is: "candidates", list: list.map((c) => structuredClone(hostCandidate(c))) };
    },
    searchOpen: async ({
      run,
      positions,
    }: ArgOf<"search:open">): Promise<Results["search:open"]> => {
      const r = a.link.searchOpen(run, positions, ++now);
      if (typeof r === "string") return { is: "refused", why: r };
      const g = only(a.settle(r.effects, now));
      const effects: AppEffect[] = a.give(answer(w, g, 0, relay(asked(g))), ++now);
      // The hub publishes a `found` as it is and the screens' views as `delivered`; they reach the page after the call has answered.
      setImmediate(() => {
        for (const e of effects) {
          if (e.do === "found") reading.found(structuredClone(e) as Found);
          else if (e.do === "deliver" && e.out.do === "fault") reading.delivered({ do: "fault" });
        }
      });
      return { is: "asked" };
    },
    searchStop: async () => undefined,
  } satisfies Pick<FakeHost, "searchCandidates" | "searchOpen" | "searchStop">;
}

/** A thread of the bot's with a title from the bot and one from M, a member of the channel, the root oldest and 260 plain messages between it and the titles. */
function scene() {
  const w = world();
  const root = w.prompt(text("open the thread"));
  for (let i = 0; i < 260; i++) w.say(text(`message ${i}`));
  const botTitle = w.bot("title", title("the real needle title"), { thread: root.ref });
  const mTitle = w.say(title("the fake needle title"), { ...head("title"), thread: root.ref });
  return { w, root, botTitle, mTitle };
}

async function search(a: App, w: World, relay: (positions: number[]) => number[]) {
  const reading = fakeReading();
  const seen: { state: string; results: number[] }[] = [];
  const store = createSearch({
    host: linked(a, w, reading, relay),
    reading,
    clock: new ManualClock(),
    now: () => 1_800_000_000_000,
  });
  store.subscribe(() => {
    const s = store.snapshot();
    seen.push({ state: s.state, results: s.results.map((r) => r.position) });
  });
  store.start("needle", { is: "everywhere" });
  await until("the run ends", () => ["done", "stopped"].includes(store.snapshot().state));
  return { store, seen };
}

/** A lying relay answers the root last. */
const rootLast = (positions: number[]) => [...positions].sort((x, y) => y - x);

test("E1: a relay that relabels the root's stub with a member's `to` never makes the member's title count: the root faults and the run stops", async () => {
  const { w, root, botTitle, mTitle } = scene();
  const a = launchRelabelled(w, root.position, w.s.alice.first.id); // M is alice's device
  const { store, seen } = await search(a, w, rootLast);
  for (const snapshot of seen)
    assert.equal(
      snapshot.results.includes(mTitle.position),
      false,
      `no snapshot holds M's title: ${JSON.stringify(snapshot)}`,
    );
  assert.equal(store.snapshot().state, "stopped", "the root's got faults and the run stops");
  assert.equal(store.snapshot().results.length, 0);
  assert.ok(seen.length > 0);
  assert.notEqual(botTitle.position, mTitle.position);
});

test("E1 twin: with no relabelling the thread is found by the bot's title, never by M's", async () => {
  const { w, root, botTitle, mTitle } = scene();
  const a = app(w);
  a.launch();
  const { store, seen } = await search(a, w, (p) => [...p].sort((x, y) => x - y));
  assert.deepEqual(
    store.snapshot().results.map((r) => r.position),
    [botTitle.position],
  );
  for (const snapshot of seen) assert.equal(snapshot.results.includes(mTitle.position), false);
  assert.equal(store.snapshot().state, "done");
  assert.ok(root.position < botTitle.position);
});
