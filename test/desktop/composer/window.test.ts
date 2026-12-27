/**
 * The composer's window and the small composer's stub (P7 plan 5.5 and 5.6):
 * the content a window is opened with and the place it names, its title, the words of the stub, of the key that sends and of the held
 * message, the wiring of Control-G and of the window button through the host, and the draft a window's closing gives back to the small
 * composer. A fake host that checks the shapes as the real one does; the frame is the test's.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { placeKey } from "../../../app/composer-rules.ts";
import type { DraftState, HostApi } from "../../../app/host-interface.ts";
import {
  composerContent,
  composerPlace,
  HELD_LINE,
  heldLine,
  STUB,
  sendHint,
  windowTitle,
} from "../../../app/pages/composer/model/window.ts";
import { createComposers } from "../../../app/pages/composer/view/composers.ts";
import { opensComposer } from "../../../app/pages/composer/view/expand.ts";
import { linkStore } from "../../../app/pages/composer/view/hooks.ts";
import { shownBot } from "../../../app/pages/shared/reading/naming.ts";
import { fakeHost } from "../fake-host.ts";
import {
  CHANNEL_ID,
  CHANNEL_PLACE,
  conversation,
  devices,
  id,
  MINE,
  MINI,
  shows,
  threadPlace,
} from "./rig.ts";

const settle = () => new Promise<void>((done) => setImmediate(done));

const state = (over: Partial<DraftState> = {}): DraftState => ({
  text: "",
  files: [],
  generation: 1,
  entries: [],
  window: false,
  ...over,
});

// MARK: the content and the place

test("a place is opened as the content that names it, and the content names the place back", () => {
  for (const place of [
    CHANNEL_PLACE,
    threadPlace(MINE),
    { channel: CHANNEL_ID, panel: true },
    { channel: CHANNEL_ID, panel: true, bot: MINE.slice(0, 64) },
    { channel: CHANNEL_ID, thread: MINE, panel: true },
  ]) {
    const content = composerContent(place);
    assert.equal(content.kind, "composer");
    assert.equal(content.panel, place.panel === true);
    assert.equal(content.thread, place.thread);
    assert.equal(content.bot, "bot" in place ? place.bot : undefined);
    // One window for each place: the main process keys it as the page keys its draft.
    assert.equal(placeKey(composerPlace(content) ?? { channel: "" }), placeKey(place));
  }
  assert.deepEqual(composerContent(CHANNEL_PLACE), {
    kind: "composer",
    channel: CHANNEL_ID,
    panel: false,
  });
});

test("a window opened with anything but a composer's content has no place, and a place carries a flag and a thread only when it has them", () => {
  assert.equal(composerPlace(undefined), undefined);
  assert.equal(composerPlace({ kind: "main", channel: CHANNEL_ID }), undefined);
  assert.deepEqual(composerPlace({ kind: "composer", channel: CHANNEL_ID, panel: false }), {
    channel: CHANNEL_ID,
  });
  assert.deepEqual(
    composerPlace({ kind: "composer", channel: CHANNEL_ID, thread: MINE, panel: true }),
    { channel: CHANNEL_ID, thread: MINE, panel: true },
  );
});

test("the window's title is the Swift window's: the channel's name, the thread's, or the panel's own", () => {
  const reading = conversation();
  assert.match(windowTitle(CHANNEL_PLACE, reading), /^Message #/);
  assert.equal(windowTitle(threadPlace(MINE), reading), "Message in thread");
  assert.equal(
    windowTitle({ channel: CHANNEL_ID, panel: true }, reading),
    "Message from the panel",
  );
  assert.equal(
    windowTitle({ channel: CHANNEL_ID, panel: true, bot: id(MINI) }, reading),
    `Message to ${shownBot(id(MINI), reading)}`,
  );
  // A thread of the panel is the panel's own composer.
  assert.equal(
    windowTitle({ channel: CHANNEL_ID, thread: MINE, panel: true }, reading),
    "Message from the panel",
  );
});

// MARK: the words

test("the stub says what Swift's says, and the window names its key", () => {
  assert.deepEqual(STUB, { text: "Writing in a window.", show: "Show", label: "Show the window" });
  assert.equal(sendHint(false), "Return to send");
  assert.equal(sendHint(true), "⌘Return to send");
});

test("a held first mention says it waits for the set-up, and nothing is said otherwise", () => {
  assert.equal(heldLine(false), undefined);
  assert.equal(heldLine(true), HELD_LINE);
  assert.equal(HELD_LINE, "Your message will be sent when the set-up is done.");
});

// MARK: Control-G and the window button

test("the window is opened with its place's content, once for a call, and a refusal leaves nothing unhandled", async () => {
  const { host, calls } = fakeHost({ openWindow: undefined });
  opensComposer(host)({ channel: CHANNEL_ID, thread: MINE });
  await settle();
  assert.deepEqual(calls, [
    {
      method: "openWindow",
      argument: { content: { kind: "composer", channel: CHANNEL_ID, thread: MINE, panel: false } },
    },
  ]);
  // No fixture: the host rejects the call, which the opener swallows (the window did not open; the button is pressed again).
  const refused = fakeHost({});
  opensComposer(refused.host)(CHANNEL_PLACE);
  await settle();
  assert.equal(refused.calls.length, 1);
});

/** A registry on a host that records the calls in order, with the page's frame in the test's hand. */
function rig(opens = true) {
  const log: string[] = [];
  const frames: (() => void)[] = [];
  const heard = new Set<(heard: { place: object; state: DraftState }) => void>();
  const answers = { draft: state() };
  const host = {
    draft: async () => answers.draft,
    setDraft: async (argument: { text: string }) => {
      log.push(`setDraft ${argument.text}`);
      return { kept: true, generation: answers.draft.generation };
    },
    onComposerChanged: (listener: (heard: { place: object; state: DraftState }) => void) => {
      heard.add(listener);
      return () => void heard.delete(listener);
    },
  } as unknown as HostApi;
  const composers = createComposers({
    host,
    world: () => ({ reading: conversation(), devices: devices(), channels: undefined }),
    changes: () => () => {},
    frame: (run) => {
      frames.push(run);
      return () => void frames.splice(frames.indexOf(run), 1);
    },
    ...(opens && {
      expand: (place: { channel: string }) => void log.push(`expand ${place.channel}`),
    }),
  });
  return {
    log,
    answers,
    composers,
    told: (next: DraftState, place = CHANNEL_PLACE) => {
      for (const listener of heard) listener({ place, state: next });
    },
    async loaded() {
      const controller = composers.of(CHANNEL_PLACE);
      await controller.load();
      return controller;
    },
  };
}

test("opening the window sets what was typed first, so that the window's page reads it", async () => {
  const r = rig();
  const controller = await r.loaded();
  // Typed, and the frame that would set it has not come.
  controller.edit({ read: () => shows({ text: "half a sentence" }) });
  r.composers.expand?.(CHANNEL_PLACE);
  assert.deepEqual(r.log, ["setDraft half a sentence", `expand ${CHANNEL_ID}`]);
});

test("a registry made with nothing to open has no expand: the button and the key stay off", () => {
  assert.equal(rig(false).composers.expand, undefined);
});

// MARK: the draft a window gives back

test("the window's closing gives its text back to the small composer, which kept the draft it had under the same generation", async () => {
  const r = rig();
  r.answers.draft = state({ text: "before", generation: 3 });
  const controller = await r.loaded();
  assert.equal(controller.get().text, "before");
  // The window opens: the small composer shows its stub and keeps what it has.
  r.told(state({ text: "before", generation: 3, window: true }));
  assert.equal(controller.get().window, true);
  assert.equal(controller.get().text, "before");
  const revision = controller.get().revision;
  // The window's own text, set under generation 3, is main's when the window has closed.
  r.told(state({ text: "written in the window", generation: 3, window: false }));
  assert.equal(controller.get().window, false);
  assert.equal(controller.get().text, "written in the window");
  assert.equal(controller.get().revision, revision + 1, "the field draws it again");
});

test("a state told under the same generation is not main's text while no window was open, nor in the window itself", async () => {
  const r = rig();
  r.answers.draft = state({ text: "mine", generation: 3 });
  const controller = await r.loaded();
  r.told(state({ text: "another", generation: 3 }));
  assert.equal(controller.get().text, "mine");
  // The window's page: told that its window is open, from its first read to its end.
  const inWindow = rig();
  inWindow.answers.draft = state({ text: "mine", generation: 3, window: true });
  const page = await inWindow.loaded();
  inWindow.told(state({ text: "another", generation: 3, window: true }));
  assert.equal(page.get().text, "mine");
  assert.equal(page.get().window, true);
});

test("an older state of a closed window does not take the text back", async () => {
  const r = rig();
  r.answers.draft = state({ text: "newer", generation: 5 });
  const controller = await r.loaded();
  r.told(state({ text: "newer", generation: 5, window: true }));
  r.told(state({ text: "stale", generation: 4, window: false }));
  assert.equal(controller.get().text, "newer");
});

// MARK: the window's own link state

test("a window with no shell holds the devices and the channels it hears, as a new object each time", () => {
  const { host, emit } = fakeHost(
    {},
    { kind: "composer", content: composerContent(CHANNEL_PLACE) },
  );
  const store = linkStore(host);
  const seen: unknown[] = [];
  const stop = store.subscribe(() => seen.push(store.get()));
  assert.deepEqual(store.get(), {});
  const list = devices();
  emit("link:devices", list);
  assert.deepEqual(store.get().devices, list);
  const channels = { outboxes: {}, undelivered: {}, faulted: [], creating: [] } as never;
  emit("link:channels", channels);
  assert.deepEqual(Object.keys(store.get()).sort(), ["channels", "devices"]);
  assert.equal(seen.length, 2);
  assert.notEqual(seen[0], seen[1]);
  stop();
  emit("link:devices", list);
  assert.equal(seen.length, 2, "a listener that stopped hears nothing");
});
