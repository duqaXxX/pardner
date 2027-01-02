/**
 * A window opened late (P1 design 2.8), through the path the app uses: the hub, the wire, the main
 * process's client and router, and the page's own reducer. After `link:sync` it holds the whole
 * `ReadingState` of a window that heard every event, and a window that did not ask hears nothing again.
 */
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { type DevicesState, type Reading, WINDOWS } from "../../../app/host-interface.ts";
import type { RelayEvent } from "../../../app/link/connection.ts";
import { Hub } from "../../../app/link/hub.ts";
import type { ToLink } from "../../../app/link-wire.ts";
import { createLinkClient } from "../../../app/main/link-client.ts";
import { createRouter, unbuilt } from "../../../app/main/router.ts";
import { startReading } from "../../../app/pages/shared/reading/store.ts";
import { nodeTime } from "../../../desktop/link-node/time.ts";
import { fakeLink, taken } from "../reading/fake-link.ts";
import { filled, hexOf, messageView, type ViewOptions } from "../reading/fixtures.ts";
import { batch } from "../search/rig.ts";

const ALICE = 3;
const BOT = 8;
const GENERAL = 1;
const GONE = 4;

const view = (
  position: number,
  content: unknown,
  { channel = GENERAL, ...options }: Partial<ViewOptions> & { channel?: number } = {},
) => ({
  ...messageView({ sender: ALICE, name: position, position, text: content, ...options }),
  channel: filled(channel, 32),
});

/** What the driver tells of one connection: names, a bot's state, a channel deleted, a message dropped. */
const SESSION = [
  { do: "names", names: [{ row: "channel-name", target: filled(GENERAL, 32), name: "general" }] },
  { do: "names", names: [{ row: "device", target: filled(BOT, 32), name: "mini" }] },
  {
    do: "delivered",
    views: [
      view(1, { markdown: "one" }),
      view(
        2,
        {
          folder: "/srv/code/demo",
          state: "usable",
          defaults: { model: "m", effort: "e", mode: "plan" },
          working: [],
          github: true,
        },
        { row: "channel", sender: BOT },
      ),
      view(3, { markdown: "three" }),
      view(4, { markdown: "elsewhere" }, { channel: GONE }),
    ],
  },
  { do: "loaded" },
  {
    do: "delivered",
    views: [{ do: "deletion", channel: filled(GONE, 32), scope: "channel", covered: [] }],
  },
  {
    do: "dropped",
    channel: filled(GENERAL, 32),
    gone: [{ device: filled(ALICE, 32), name: filled(1, 16) }],
  },
  { do: "delivered", views: [{ do: "rest", first: true }] },
] as unknown as RelayEvent[];

const DEVICES: DevicesState = {
  rows: [
    { id: hexOf(ALICE, 32), kind: "app", active: true },
    { id: hexOf(BOT, 32), kind: "bot", active: true },
  ] as DevicesState["rows"],
  pendingEntry: false,
  removing: [],
  seenTogether: false,
  notes: {},
  avatars: {},
  cards: {},
};

/** The link's process with its hub, as the main process's client sees it: it answers `link:sync`. */
class Link extends EventEmitter {
  readonly hub = new Hub((message) => void this.emit("message", structuredClone(message)));
  postMessage(message: ToLink): void {
    if (message.is !== "call" || message.channel !== "link:sync") return;
    this.hub.sync(message.window);
    this.emit("message", { is: "result", id: message.id, value: undefined });
  }
  kill(): boolean {
    return true;
  }
}

/** What a page that was told `readings` holds. */
async function held(readings: readonly Reading[]) {
  const page = fakeLink();
  const store = startReading(page.host, { messages: true, pages: page.host });
  page.devices(DEVICES);
  for (const event of readings) page.reading(event);
  await taken(page, store, { is: "found", value: batch(1) });
  const { reading, history } = store.snapshot();
  const { loaded, stopped, startEnded } = history;
  return { reading: { ...reading, generation: 0 }, loaded, stopped, startEnded };
}

test("a window opened late holds the whole reading of a window that heard every event", async () => {
  const link = new Link();
  const link_ = unbuilt("link");
  const router = createRouter({ main: unbuilt("main"), link: link_ });
  const client = createLinkClient({
    ...nodeTime,
    fork: () => link,
    init: { data: "/tmp/data", set: "dev" },
    router,
  });
  Object.assign(link_, client.link);
  const open = (id: number) => {
    const readings: Reading[] = [];
    router.add(
      {
        id,
        send: (event, payload) => {
          if (event === "link:reading") readings.push(structuredClone(payload) as Reading);
        },
        once: () => {},
        on: () => {},
      },
      "main",
    );
    return readings;
  };

  const live = open(1);
  link.hub.start();
  for (const event of SESSION) link.hub.heard(event);
  const heard = live.length;
  const late = open(2);
  await router.route({ id: 2, origin: WINDOWS.main.origin }, "link:sync", []);
  assert.equal(live.length, heard, "the replay is the asking window's alone");

  const whole = await held(live);
  const general = whole.reading.channels.get(hexOf(GENERAL, 32));
  // The comparison below holds what it is meant to hold.
  assert.equal(general?.bound.size, 1);
  assert.equal(general?.defaults.size, 1);
  assert.equal(general?.github.size, 1);
  assert.equal(whole.reading.erased.size, 1);
  assert.equal(whole.reading.names.channels.size, 1);
  assert.equal(whole.reading.names.devices.size, 1);
  assert.deepEqual(await held(late), whole);
});
