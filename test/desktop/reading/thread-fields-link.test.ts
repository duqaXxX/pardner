/**
 * Issue #451: a thread's title, settings, session line and cost, whatever part of the thread the app holds (thread fields design 13). Over the real
 * `AppLink` (real sealed messages, the relay's side played by the protocol tests' rig) and the app's real fold. The bot writes each value as the field
 * message of its slot (design 5), so that the link's rule (design 6) and the fold (design 7) carry it. Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { refKey } from "../../../app/pages/shared/reading/ids.ts";
import { threadTitle } from "../../../app/pages/shared/reading/naming.ts";
import { emptyReading, takeDropped, takeViews } from "../../../app/pages/shared/reading/reading.ts";
import type { Thread } from "../../../app/pages/shared/reading/thread.ts";
import { toHex } from "../../../src/protocol/bytes.ts";
import { type FieldValue, fieldDraft } from "../../../src/protocol/fields.ts";
import type { AppEffect } from "../../../src/protocol/index.ts";
import { head } from "../../../src/protocol/items.ts";
import { spaceNonce } from "../../../src/protocol/member-log.ts";
import { type MessageHeader, type Reference, sealMessage } from "../../../src/protocol/messages.ts";
import type { Bytes } from "../../../src/protocol/platform.ts";
import type { RowName } from "../../../src/protocol/table.ts";
import { rig } from "../../protocol/app-link-rig.ts";
import { addChannel, scene } from "../../protocol/reading-world.ts";
import { platform } from "../../relay/support.ts";
import { fill, type Keyed, keyed, sentBy } from "../../relay/world.ts";

const named = (n: number): Bytes => Uint8Array.from([n >> 8, n & 255, ...new Array(14).fill(7)]);

const SETTINGS = {
  model: "opus",
  effort: "high",
  mode: "bypass",
  advisor: "sonnet",
  bypass: true,
} as const;
const LINE = "Opus · effort high · main · ctx 34% · dev/app";
const COST = { at: 1_700_000_000_000, cost: 1.84 };

/** One person, one bot, one conversation channel on the relay; `second` is another Mac of the same person. */
function world() {
  const s = scene();
  const second = keyed("app");
  s.entry(s.alice.add(s.log, second));
  addChannel(s, spaceNonce(platform, s.alice.id)).epoch();
  const epoch = s.epoch();
  let n = 0;
  const put = (
    from: Keyed,
    row: RowName,
    content: unknown,
    over: Partial<MessageHeader> = {},
  ): Reference => {
    n++;
    s.wire.put(
      4,
      sentBy(
        from,
        sealMessage(
          platform,
          epoch.key,
          {
            channel: s.channel,
            counter: n,
            epoch: epoch.id,
            sender: from.id,
            run: fill(4, 16),
            incarnation: s.wire.incarnation,
            time: 1_700_000_000_000 + n * 1000,
            ...head(row),
            name: named(n),
            ...over,
          },
          { files: [], content: typeof content === "string" ? content : JSON.stringify(content) },
        ),
      ),
    );
    return { device: from.id, name: named(n) };
  };
  const me = s.alice.first;
  const bot = s.bot;
  /** The field message of `value`'s slot, as the writers build it. */
  const field = (from: Keyed, root: Reference, value: FieldValue) => {
    const draft = fieldDraft(root, value);
    assert.ok(draft.ok);
    const { thread, content } = draft.value;
    return put(from, value.slot, content, { thread });
  };
  const open = (text = "please fix the login") => put(me, "prompt", { text }, { to: bot.id });
  const say = (root: Reference, content: unknown) => put(bot, "text", content, { thread: root });
  /** The start of the newest turn of each thread. */
  const turns = new Map<Reference, Reference>();
  const start = (prompt: Reference, root = prompt) => {
    const turn = put(bot, "started", {}, { re: prompt, thread: root });
    turns.set(root, turn);
    return turn;
  };
  const turnOf = (root: Reference) => turns.get(root) as Reference;
  const close = (root: Reference, text: string) =>
    put(bot, "closing", { texts: [text] }, { re: turnOf(root), thread: root });
  const title = (root: Reference) => {
    field(bot, root, { slot: "title", title: "Fix the login" });
  };
  const workEnd = (root: Reference) => {
    const done = { duration: "42s", session: LINE, usage: COST };
    put(bot, "work-done", done, { re: turnOf(root), thread: root });
    field(bot, root, { slot: "settings", settings: SETTINGS });
    field(bot, root, { slot: "work", session: LINE, usage: COST });
  };
  /** A session as a bot writes its first turn: the prompt, its start, the title, the work's end, the answer. */
  const session = () => {
    const root = open();
    start(root);
    title(root);
    workEnd(root);
    close(root, "Done.");
    return root;
  };
  /** `calls` tool calls of the bot: each is a line and the edit that closes it, two messages. */
  const toolCalls = (root: Reference, calls: number) => {
    for (let i = 0; i < calls; i++) {
      const running = { at: 0, title: "Bash", status: "in_progress", calls: 1 };
      const line = put(bot, "line", running, { re: turnOf(root), thread: root });
      const ended = { title: "Bash", status: "complete", calls: 1 };
      put(bot, "line-change", ended, { re: line, thread: root, closes: true });
    }
  };
  /** `count` exchanges in the thread: a prompt of the owner's and the bot's answer, two replies each. */
  const exchanges = (root: Reference, count: number) => {
    for (let i = 0; i < count; i++) {
      const prompt = put(me, "prompt", { text: "and then?" }, { to: bot.id, thread: root });
      start(prompt, root);
      close(root, "This.");
    }
  };
  /** Other talk in the channel, outside the thread: it pushes the thread out of the channel's newest page. */
  const elsewhere = (count: number) => {
    for (let i = 0; i < count; i++) put(me, "text", { markdown: "other" });
  };
  return {
    s,
    second,
    put,
    me,
    bot,
    open,
    start,
    close,
    say,
    title,
    workEnd,
    session,
    toolCalls,
    exchanges,
    elsewhere,
  };
}
type World = ReturnType<typeof world>;

/** The app on one Mac: a new link and an empty reading, as after a launch. */
function mac(w: World, device: Keyed = w.s.alice.first) {
  const r = rig(w.s, {}, device);
  r.answering(false);
  let state = emptyReading();
  const take = (fx: AppEffect[]) => {
    state = takeViews(
      state,
      fx.flatMap((e) => (e.do === "deliver" && e.out.do === "message" ? [e.out] : [])),
    );
  };
  const page = (root?: Reference): boolean => {
    const asked = r.link.page(w.s.channel, 120_000, root);
    assert.ok(typeof asked !== "string", `page refused: ${asked as string}`);
    const fx = r.serve(r.settle(asked.effects, 120_000), 120_000);
    take(fx);
    const end = fx.find((e) => e.do === "page");
    return end?.do === "page" && end.done;
  };
  take(r.serve(r.connect(0, 0)));
  return {
    /** The channel comes on screen: its newest page. */
    showChannel: () => void page(),
    /** The thread panel opens: the thread's newest page, with its root. */
    openThread: (root: Reference) => void page(root),
    /** The owner scrolls the thread up to its first message. */
    scrollToTop(root: Reference) {
      while (!page(root));
    },
    /** The panel closes on another thread: the app drops the thread's pages below the channel's floor. */
    closeThread() {
      const gone = r.link.drop(w.s.channel, r.link.floor(w.s.channel));
      state = takeDropped(state, { channel: w.s.channel, gone });
    },
    thread(root: Reference): Thread {
      const t = state.channels
        .get(toHex(w.s.channel))
        ?.threads.get(refKey({ device: toHex(root.device), name: toHex(root.name) }));
      assert.ok(t, "the thread is not held at all");
      return t;
    },
    /** The socket drops, `meanwhile` happens on the relay, and the same link dials again. */
    networkBlip(meanwhile: () => void) {
      r.drop(1_000);
      meanwhile();
      take(r.serve(r.connect(120_000, 0), 120_000));
    },
  };
}
type App = ReturnType<typeof mac>;

const BYPASS = {
  choice: { model: "opus", effort: "high", mode: "bypass" },
  bypass: true,
};

// MARK: every field in every case, on one thread of 186 messages whose title, settings, session line and cost were written in its first turn

const FIELDS: { name: string; read: (t: Thread) => unknown; want: unknown }[] = [
  { name: "title", read: threadTitle, want: "Fix the login" },
  { name: "model, effort, mode", read: (t) => t.settings, want: BYPASS },
  { name: "context, branch, folder", read: (t) => t.session, want: LINE },
  { name: "cost", read: (t) => t.costUsage?.cost, want: 1.84 },
];

const CASES: {
  name: string;
  run: (w: World, root: Reference, check: (app: App) => void) => App;
}[] = [
  {
    name: "more than 100 messages",
    run: (w, root) => {
      const app = mac(w);
      app.openThread(root);
      return app;
    },
  },
  {
    name: "switch thread and come back",
    run: (w, root, check) => {
      const app = mac(w);
      app.showChannel();
      app.openThread(root);
      app.scrollToTop(root);
      check(app);
      app.closeThread();
      app.openThread(root);
      return app;
    },
  },
  {
    name: "network drops and comes back",
    run: (w, root, check) => {
      const app = mac(w);
      app.openThread(root);
      app.scrollToTop(root);
      check(app);
      app.networkBlip(() => void w.say(root, { say: "tell", markdown: "written while offline" }));
      return app;
    },
  },
  {
    name: "app restart, no bot running",
    run: (w, root, check) => {
      const before = mac(w);
      before.openThread(root);
      before.scrollToTop(root);
      check(before);
      const after = mac(w);
      after.openThread(root);
      return after;
    },
  },
  {
    name: "second Mac",
    run: (w, root, check) => {
      const first = mac(w);
      first.openThread(root);
      first.scrollToTop(root);
      check(first);
      const other = mac(w, w.second);
      other.openThread(root);
      return other;
    },
  },
];

for (const c of CASES)
  for (const f of FIELDS)
    test(`thread fields: the ${f.name} stays | ${c.name}`, () => {
      const w = world();
      const root = w.session();
      w.exchanges(root, 60);
      w.elsewhere(100);
      const app = c.run(w, root, (loaded) =>
        assert.deepEqual(
          f.read(loaded.thread(root)),
          f.want,
          "precondition: right once all is loaded",
        ),
      );
      assert.deepEqual(f.read(app.thread(root)), f.want);
    });

// MARK: the title's boundary, and two cases that need no long thread

// The title's own message and its field message both under the window of the thread's newest 100.
for (const after of [100, 150])
  test(`thread fields: the title stays with ${after} messages after it`, () => {
    const w = world();
    const root = w.open();
    w.start(root);
    w.close(root, "Done.");
    w.title(root);
    for (let i = 0; i < after; i++) w.say(root, { say: "tell", markdown: "note" });
    const app = mac(w);
    app.openThread(root);
    assert.equal(threadTitle(app.thread(root)), "Fix the login");
  });

test("thread fields: the settings stay through one long turn of 50 tool calls after the last work's end", () => {
  const w = world();
  const root = w.session();
  w.toolCalls(root, 50);
  const app = mac(w);
  app.openThread(root);
  assert.deepEqual(app.thread(root).settings, BYPASS);
});

test("thread fields: the title stays on the card in the channel of a 6 message thread, 100 messages of other talk since the title", () => {
  const w = world();
  const root = w.session();
  w.elsewhere(100);
  w.exchanges(root, 1);
  const app = mac(w);
  app.showChannel();
  assert.equal(threadTitle(app.thread(root)), "Fix the login");
});
