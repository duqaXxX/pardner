/**
 * The phone page's logic with no page (iPhone app design M6): the screens over the channel list and
 * the link's state that decides them, the stand-ins it gives a shared component for what its window
 * kind does not list, and the pairing screens' phone form. Synthetic content.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { HostApi, Phase } from "../../app/host-interface.ts";
import type { PairingState } from "../../app/pages/pairing/model/pairing.ts";
import { screenOf } from "../../app/pages/pairing/model/screen.ts";
import {
  composing,
  cut,
  NAV,
  type Nav,
  phased,
  popped,
  pushed,
  sent,
  type View,
  viewKey,
  wanted,
} from "../../app/pages/phone/nav.ts";
import { phoneHost } from "../../app/pages/phone/phone-host.ts";
import { buttons, field, lines, rig, words } from "./pairing/rig.ts";

const PAGES = join(import.meta.dirname, "..", "..", "app", "pages");
const CHANNEL = "a".repeat(32) as never;
const ROOT = "b".repeat(96);
const channel: View = { is: "channel", channel: CHANNEL };
const thread: View = { is: "thread", channel: CHANNEL, root: ROOT };
const settings: View = { is: "settings", channel: CHANNEL };
/** The screen of a form the main half follows, as `window:content` gave it. */
const form = (is: "setup" | "start", bot = "c".repeat(64)): View => ({
  is: "form",
  form:
    is === "setup" ? { is, channel: CHANNEL, bot, mode: "first" } : { is, channel: CHANNEL, bot },
});

const paired = (...stack: View[]): Nav => ({ paired: true, stack });

test("a paired link draws the app and a restart keeps the screen", () => {
  const on = phased(NAV, "paired");
  assert.deepEqual(on, paired());
  const deep = paired(channel, thread);
  assert.equal(phased(deep, "starting"), deep, "a link that starts again keeps the screens");
  assert.equal(phased(NAV, "starting"), NAV, "and draws the pairing screens before the first");
});

test("every other phase takes the screens away", () => {
  for (const phase of ["unpaired", "removed", "joining", "fault", "keys-missing"] as const)
    assert.deepEqual(phased(paired(channel, thread), phase as Phase["is"]), NAV, phase);
});

test("a screen is pushed over the list and Back takes it", () => {
  let nav = pushed(paired(), channel);
  nav = pushed(nav, thread);
  assert.deepEqual(nav.stack, [channel, thread]);
  assert.deepEqual(popped(nav).stack, [channel]);
  assert.deepEqual(popped(popped(popped(nav))).stack, [], "Back on the list is nothing");
});

test("nothing is pushed on a phone that is not paired, and a screen is not pushed over itself", () => {
  assert.equal(pushed(NAV, channel), NAV);
  const nav = paired(channel, thread);
  assert.equal(pushed(nav, { ...thread }), nav);
});

test("a thread already under the screen is returned to, with what stood over it gone", () => {
  const other: View = { ...thread, root: "other" };
  const nav = paired(channel, thread, other);
  assert.deepEqual(pushed(nav, { ...thread }).stack, [channel, thread]);
});

test("a form screen replaces a form screen, as main ends the one before", () => {
  const nav = pushed(pushed(paired(channel), form("start")), form("setup"));
  assert.deepEqual(nav.stack, [channel, form("setup")]);
  // Another bot's set-up is another screen, with a state and a run of its own.
  const other = form("setup", "d".repeat(64));
  assert.deepEqual(pushed(nav, other).stack, [channel, other]);
  assert.notEqual(viewKey(other), viewKey(form("setup")));
});

test("a channel's settings are read from what stands under them, as a form's screen is", () => {
  assert.deepEqual(wanted(paired(thread, settings)), wanted(paired(thread)));
  assert.deepEqual(wanted(paired(channel, settings, form("setup"))), wanted(paired(channel)));
  assert.equal(composing(paired(channel, settings)), undefined, "the settings are elsewhere");
  const gone = (view: View) => "channel" in view && view.channel === CHANNEL;
  assert.deepEqual(cut(paired({ is: "sessions" }, settings), gone).stack, [{ is: "sessions" }]);
});

test("a screen whose channel is gone is cut with what stands over it", () => {
  const sessions: View = { is: "sessions" };
  const nav = paired(sessions, channel, thread);
  const gone = (view: View) => "channel" in view && view.channel === CHANNEL;
  assert.deepEqual(cut(nav, gone).stack, [sessions]);
  assert.equal(
    cut(nav, () => false),
    nav,
  );
});

test("the screen says which history is read", () => {
  assert.deepEqual(wanted(paired()), { board: false });
  assert.deepEqual(wanted(paired({ is: "sessions" })), { board: true });
  assert.deepEqual(wanted(paired(channel)), { board: false, channel: CHANNEL });
  assert.deepEqual(wanted(paired({ is: "sessions" }, thread)), {
    board: false,
    channel: CHANNEL,
    thread: { channel: CHANNEL, thread: ROOT },
  });
  // A form stands over the screen it came from, which is still the one read.
  assert.deepEqual(wanted(paired(channel, form("start"))), { board: false, channel: CHANNEL });
});

test("the thread a channel's send started stands over the channel, under a form still open", () => {
  const sheet = form("start");
  assert.equal(composing(paired(channel)), channel);
  assert.equal(composing(paired(channel, sheet)), channel, "a form stands over it");
  assert.equal(composing(paired()), undefined);
  assert.equal(composing(paired(channel, thread)), undefined, "a thread stands over it");

  assert.deepEqual(sent(paired(channel), channel, ROOT).stack, [channel, thread]);
  assert.deepEqual(sent(paired(channel, sheet), channel, ROOT).stack, [channel, thread, sheet]);
  // The screen it was sent from is gone: the person's own way is kept.
  const left = paired();
  assert.equal(sent(left, channel, ROOT), left);
  const again = paired({ ...channel });
  assert.equal(sent(again, channel, ROOT), again, "the channel opened anew");
});

test("the phone's page takes no pinch zoom, which would squash the screens and read as the keyboard", () => {
  const html = readFileSync(join(PAGES, "phone", "index.html"), "utf8");
  assert.match(html, /name="viewport" content="[^"]*maximum-scale=1[,"]/);
});

/** A host that records the calls and answers as told. */
function fake(answers: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const host = new Proxy({} as Record<string, unknown>, {
    get: (_, name: string) => async () => {
      calls.push(name);
      return answers[name];
    },
    ownKeys: () => [
      "send",
      "askStart",
      "askSetup",
      "openWindow",
      "attach",
      "removeFile",
      "closeUpdate",
    ],
    getOwnPropertyDescriptor: (_, name: string) => ({
      enumerable: true,
      configurable: true,
      value: async () => {
        calls.push(name);
        return answers[name];
      },
    }),
  }) as unknown as HostApi;
  return { host, calls };
}

test("what a desktop alone has is answered without a call of the phone's host", async () => {
  const { host, calls } = fake();
  const own = phoneHost(host, () => assert.fail("no form"));
  assert.equal(await own.popMenu({ items: [] }), null);
  assert.deepEqual(calls, []);
});

test("the composer's files and notice are the main half's, which the phone's host asks", async () => {
  const { host, calls } = fake();
  const own = phoneHost(host, () => assert.fail("no form"));
  await own.attach({ place: { channel: CHANNEL } } as never);
  await own.removeFile({ place: { channel: CHANNEL }, file: "f1" });
  await own.closeUpdate({ place: { channel: CHANNEL } });
  assert.deepEqual(calls, ["attach", "removeFile", "closeUpdate"]);
});

test("each load of the page sweeps what earlier loads left of their agent views, older than its own start", async () => {
  const { host, calls } = fake();
  const before = Date.now();
  const own = phoneHost(host, () => assert.fail("no form"));
  const after = Date.now();
  const asked = await own.agentSweep();
  assert.ok(asked && asked.before >= before && asked.before <= after, JSON.stringify(asked));
  await own.agentSwept();
  assert.deepEqual(calls, [], "the phone's main half keeps no sweep");
});

test("a form the main half opened is told to the page, one that was not is not", async () => {
  const place = { channel: CHANNEL };
  for (const [method, answer, told] of [
    ["askStart", { is: "opened" }, 1],
    ["askStart", { is: "starting" }, 0],
    ["askStart", undefined, 0],
    ["askSetup", { is: "opened" }, 1],
    ["askSetup", { is: "busy" }, 0],
    ["askSetup", { is: "setting-up" }, 0],
  ] as const) {
    let opened = 0;
    const { host, calls } = fake({ [method]: answer });
    const own = phoneHost(host, () => opened++);
    assert.deepEqual(await own[method]({ place, bot: "c".repeat(64) }), answer);
    assert.deepEqual(calls, [method]);
    assert.equal(opened, told);
  }
});

test("a set-up opened from a channel's settings is told to the page", async () => {
  const setup = { kind: "form", form: { is: "setup", channel: CHANNEL, bot: "c".repeat(64) } };
  for (const [answer, told] of [
    [{ is: "opened" }, 1],
    [{ is: "busy" }, 0],
    [{ is: "setting-up" }, 0],
    [undefined, 0],
  ] as const) {
    let opened = 0;
    const { host } = fake({ openWindow: answer });
    const own = phoneHost(host, () => opened++);
    assert.deepEqual(await own.openWindow({ content: setup } as never), answer);
    assert.equal(opened, told);
  }
});

/** Every word a screen shows, field values and a device's own name left out. */
const said = (screen: ReturnType<typeof screenOf>): string =>
  JSON.stringify(screen, (key, value) => (key === "value" || key === "name" ? undefined : value));

const stateOf = (phase: Phase, change: Partial<PairingState> = {}): PairingState => ({
  ...rig(phase).model.get(),
  ...change,
});

test("the phone's first screen offers the join alone, in the approved words", () => {
  const screen = screenOf(stateOf({ is: "unpaired" }), "iPhone");
  assert.equal(screen.title, "Pardner needs a relay of your own");
  assert.deepEqual(words(screen), ["I already use Pardner on another device"]);
  assert.equal(buttons(screen)[0]?.prominent, true);
  assert.ok(
    said(screen).includes(
      "Your other device approves this iPhone. You need the three values its Devices screen shows under Add a device.",
    ),
  );
  assert.equal(words(screenOf(stateOf({ is: "unpaired" }))).length, 3, "the Mac's is as it was");
});

test("the phone's join form and pairing string name the iPhone", () => {
  const form = screenOf(stateOf({ is: "unpaired" }, { page: "join" }), "iPhone");
  assert.equal(form.title, "Add this iPhone to your devices");
  assert.equal(field(form, "joinName").title, "This iPhone's name");
  assert.equal(
    field(form, "joinName").hint,
    "Your other device shows it when you add this iPhone. Change it if you like.",
  );
  const waiting = screenOf(
    stateOf({
      is: "joining",
      pairingString: "pardner-join:Mac",
      shortForm: "3f9a-1c02",
      waiting: true,
      name: "Mac",
    }),
    "iPhone",
  );
  assert.equal(waiting.title, "Add this iPhone from your other device");
  const block = waiting.blocks.find((one) => one.is === "device");
  assert.equal(block?.is === "device" && block.name, "Mac", "a device's own name is not a word");
  const string = waiting.blocks.find((one) => one.is === "string");
  assert.equal(string?.is === "string" && string.text, "pardner-join:Mac");
});

test("no screen of the phone says Mac or offers what the phone cannot do", () => {
  const phases: Phase[] = [
    { is: "starting" },
    { is: "unpaired" },
    { is: "setting-up" },
    { is: "removed" },
    { is: "keys-missing" },
    { is: "put-back", advice: "Pair this Mac again." },
    { is: "link-faulted", advice: "This Mac faulted." },
    { is: "fault", kind: "join-mismatch", advice: "This Mac becomes a new device." },
  ];
  for (const phase of phases) {
    const screen = screenOf(stateOf(phase), "iPhone");
    assert.ok(!/\bMac\b/.test(said(screen)), `${phase.is}: ${said(screen)}`);
    for (const { act } of buttons(screen))
      assert.ok(act !== "open-first" && act !== "open-recover", `${phase.is} offers ${act}`);
  }
  assert.ok(lines(screenOf(stateOf({ is: "removed" }), "iPhone")).length > 0);
});

test("the phone's words name the iPhone without renaming what the owner or the link named", () => {
  const relay = { address: "alices-Mac-mini.local:7443", key: "04ab" };
  const enrolling = (link: object) => {
    const state = stateOf({ is: "enrolling", asksSecret: false });
    return { ...state, link: { ...state.link, relay, ...link } };
  };
  for (const [light, words] of [
    ["reconnecting", "Nothing answers at alices-Mac-mini.local:7443."],
    ["other-key", "The relay at alices-Mac-mini.local:7443 answered with another key."],
  ] as const) {
    const screen = screenOf(enrolling({ reachable: false, light }), "iPhone");
    assert.ok(
      lines(screen).some((line) => line.startsWith(words)),
      lines(screen).join(" | "),
    );
  }
  assert.ok(
    lines(screenOf(enrolling({ reachable: true }), "iPhone")).some((line) =>
      line.includes("This iPhone sends your first entry"),
    ),
  );
  const form = screenOf(
    stateOf(
      { is: "unpaired" },
      {
        page: "join",
        values: { ...stateOf({ is: "unpaired" }).values, joinAddress: relay.address },
        problem: "Joining could not finish: a key this Mac needs is missing. Try again.",
      },
    ),
    "iPhone",
  );
  assert.equal(field(form, "joinAddress").value, relay.address);
  assert.equal(field(form, "joinName").placeholder, "Name of this iPhone");
  assert.ok(
    lines(form).includes(
      "Joining could not finish: a key this iPhone needs is missing. Try again.",
    ),
  );
  const advised = screenOf(stateOf({ is: "put-back", advice: "Pair this Mac again." }), "iPhone");
  assert.ok(lines(advised).includes("Pair this iPhone again."));
  const mac = screenOf(stateOf({ is: "put-back", advice: "Pair this Mac again." }));
  assert.ok(lines(mac).includes("Pair this Mac again."), "the Mac's is as it was");
});

test("a phone that sets up is joining, also on a page loaded while its keys are made", () => {
  const screen = screenOf(stateOf({ is: "setting-up" }), "iPhone");
  assert.equal(screen.title, "Joining");
  assert.deepEqual(lines(screen), ["Making this iPhone's keys…"]);
});
