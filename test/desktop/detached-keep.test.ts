/**
 * What the main process adds to each drop of the older history while threads have their own windows (`desktop/main/detached.ts`, #115):
 * over the link's own `history:drop` (`desktop/link/channels.ts`) and the protocol's paging and drop, on a scene's wire.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type ArgOf,
  type DetachedThread,
  MAX_KEPT,
  REQUESTS,
} from "../../desktop/host-interface.ts";
import { createChannels } from "../../desktop/link/channels.ts";
import { Hub } from "../../desktop/link/hub.ts";
import type { PairingCore } from "../../desktop/link/pairing.ts";
import { keepingDetached } from "../../desktop/main/detached.ts";
import type { Sender } from "../../desktop/main/router.ts";
import { refKey } from "../../desktop/pages/shared/reading/ids.ts";
import { toHex } from "../../src/protocol/bytes.ts";
import { spaceNonce } from "../../src/protocol/member-log.ts";
import type { MessageHeader, Reference } from "../../src/protocol/messages.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { rig } from "../protocol/app-link-rig.ts";
import { addChannel, scene } from "../protocol/reading-world.ts";
import { platform } from "../relay/support.ts";
import { message } from "../relay/world.ts";

const FROM: Sender = { id: 1, kind: "main", binding: null };

/** A message's reference as the pages name it. */
const inHex = (ref: Reference) => ({ device: toHex(ref.device), name: toHex(ref.name) });
const keyOf = (ref: Reference) => refKey(inHex(ref));

/**
 * The app's link on a wire of two threads of `replies` each, under 250 later messages of the channel: nothing is open or running, so a
 * drop spares only what it is asked to keep. `drop` is the main window's request on its way to the link, through the wrapper.
 */
function world(replies = 250) {
  const s = scene();
  addChannel(s, spaceNonce(platform, s.alice.id)).epoch();
  const epoch = s.epoch();
  let n = 0;
  const say = (over: Partial<MessageHeader> = {}): Reference => {
    n++;
    const name: Bytes = Uint8Array.from([n >> 8, n & 255, ...new Array(14).fill(7)]);
    const header = { name, counter: n, incarnation: s.wire.incarnation, ...over };
    s.wire.put(4, message(s.alice.first, s.channel, epoch, header));
    return { device: s.alice.first.id, name };
  };
  const thread = () => {
    const root = say();
    return {
      root,
      members: [root, ...Array.from({ length: replies }, () => say({ thread: root }))],
    };
  };
  const first = thread();
  const second = thread();
  const own = Array.from({ length: 250 }, () => say());

  const link = rig(s, {}, s.alice.first);
  link.answering(false);
  link.serve(link.connect(0, 0), 0);

  const onScreen = new Set<string>();
  const told = (effects: ReturnType<typeof link.settle>) => {
    for (const e of effects)
      if (e.do === "deliver" && e.out.do === "message")
        onScreen.add(keyOf({ device: e.out.sender, name: e.out.name }));
  };
  /** Asks one page and leaves its `get` unanswered; `answer` is the relay answering it. */
  const ask = (root?: Reference) => {
    const asked = link.link.page(s.channel, 1, root);
    assert.ok(typeof asked === "object", `a page is asked, not ${String(asked)}`);
    const fx = link.settle(asked.effects, 1);
    return { answer: () => told(link.serve(fx, 1)) };
  };
  const page = (root?: Reference) => ask(root).answer();

  // The link's own request, over a connection that is the protocol's link and nothing more.
  const drops: ArgOf<"history:drop">[] = [];
  const { handlers } = createChannels({
    env: { hub: new Hub(() => {}) },
    connection: () => ({
      drop: async (channel: Bytes, upTo: number, keep: Reference[]) => {
        for (const ref of link.link.drop(channel, upTo, keep)) onScreen.delete(keyOf(ref));
      },
    }),
    use: () => {},
  } as unknown as PairingCore);
  const detached: DetachedThread[] = [];
  const wrapped = keepingDetached(
    {
      drop: (from, argument) => {
        // The link's process takes a call only when the contract takes its argument (`isToLink`).
        assert.ok(REQUESTS["history:drop"].arg.is(argument), "the argument passes the contract");
        drops.push(argument);
        return handlers["history:drop"](argument, from.id);
      },
    },
    () => detached,
  );
  const channel = toHex(s.channel);
  return {
    first,
    second,
    own,
    channel,
    drops,
    ask,
    page,
    /** The floor of the channel, or of the thread at `root`. */
    floor: (root?: Reference) => link.link.floor(s.channel, root),
    detach: (root: Reference, of = channel) => detached.push({ channel: of, thread: keyOf(root) }),
    /** How many of `refs` the screens hold. */
    held: (refs: Reference[]) => refs.filter((ref) => onScreen.has(keyOf(ref))).length,
    drop: (upTo: number, keep: ArgOf<"history:drop">["keep"] = []) =>
      wrapped.drop(FROM, { channel, upTo, keep }),
  };
}

/** The main window shows the channel, scrolls one page back and leaves it: its drop lets go of what lies below the first page. */
function leaving(w: ReturnType<typeof world>) {
  w.page();
  const home = w.floor();
  w.page();
  assert.equal(w.held(w.own), 200, "two pages of the channel");
  return () => w.drop(home);
}

test("the main window leaving a channel keeps every row of both detached threads, and lets go of the rest", async () => {
  const w = world();
  w.page(w.first.root);
  w.page(w.second.root);
  const before = [w.held(w.first.members), w.held(w.second.members)];
  assert.deepEqual(before, [101, 101], "a page of each thread, its root with it");
  w.detach(w.first.root);
  w.detach(w.second.root);
  const leave = leaving(w);
  await leave();
  assert.deepEqual([w.held(w.first.members), w.held(w.second.members)], before);
  assert.equal(w.held(w.own), 100, "the channel's scrolled page went");
});

test("a drop beside a detached thread's page in flight loses no row of it, and its next page still loads older rows", async () => {
  const w = world();
  w.page(w.first.root);
  w.page(w.second.root);
  w.detach(w.first.root);
  w.detach(w.second.root);
  const leave = leaving(w);
  const inFlight = w.ask(w.first.root);
  await leave();
  inFlight.answer();
  assert.equal(w.held(w.first.members), 201, "the page held and the one in flight");
  assert.equal(w.held(w.second.members), 101);
  w.page(w.first.root);
  assert.equal(w.held(w.first.members), 251, "the oldest page, after the drop");
  w.page(w.second.root);
  assert.equal(w.held(w.second.members), 201, "the other window pages on too");
});

test("only the dropped channel's detached threads are added to what the page keeps, each once", async () => {
  const w = world(3);
  const pageKeeps = inHex(w.second.root);
  w.detach(w.first.root, "08".repeat(32));
  await w.drop(1, [pageKeeps]);
  assert.deepEqual(w.drops[0]?.keep, [pageKeeps], "another channel's thread is not added");
  w.detach(w.second.root);
  w.detach(w.first.root);
  await w.drop(1, [pageKeeps]);
  assert.deepEqual(w.drops[1]?.keep, [pageKeeps, inHex(w.first.root)]);
});

test("what would keep more than the contract takes lets nothing go: the link would not answer such a call", async () => {
  const w = world(3);
  w.page();
  w.page();
  const full = Array.from({ length: MAX_KEPT }, (_, i) => ({
    device: "ab".repeat(32),
    name: i.toString(16).padStart(32, "0"),
  }));
  // At the bound with the thread added, and with a thread the page already keeps: the drop is made.
  await w.drop(0, full);
  w.detach(w.first.root);
  await w.drop(0, full.slice(1));
  await w.drop(0, [inHex(w.first.root), ...full.slice(1)]);
  assert.deepEqual(
    w.drops.map((d) => d.keep.length),
    [MAX_KEPT, MAX_KEPT, MAX_KEPT],
  );
  const held = w.held(w.own);
  assert.equal(await w.drop(2 ** 30, full), undefined);
  assert.equal(w.drops.length, 3, "one past the bound: the link is not asked");
  assert.equal(w.held(w.own), held);
});
