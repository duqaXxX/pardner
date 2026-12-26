/**
 * What the app reads of the bot's `updates.json` and `update.json` (docs/setup/updating.md, "The Updates panel"; the shapes are
 * `UpdatesPanel` and `UpdateAnswer` of `src/chat/seam.ts`): what is read, and what is refused whole.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readUpdate, readUpdates } from "../../../app/pages/updates/answer.ts";

const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

/** A bot's `updates.json`, synthetic, with the fields of the contract. */
const STATE = {
  installed: "0.17.0",
  newer: "0.18.0",
  checkedAt: 1_800_000_000,
  checkFailure: null,
  phase: { kind: "idle" },
  blocked: null,
  build: null,
  relays: [{ name: "relay-a", version: "0.17.0" }],
};

/** What the app keeps of `STATE`: no page draws the time of the check. */
const { checkedAt: _, ...READ } = STATE;

test("a state is read whole, with its relays", () => {
  assert.deepEqual(readUpdates(bytes(STATE)), READ);
});

test("a bot whose first check has not ended is read as not checked yet", () => {
  const unchecked = { ...STATE, newer: null, checkedAt: null };
  assert.deepEqual(readUpdates(bytes(unchecked)), { ...READ, newer: null, unchecked: true });
});

test("a field no page draws refuses nothing: the check's time, and a refusal's code", () => {
  for (const checkedAt of [undefined, "now"])
    assert.deepEqual(readUpdates(bytes({ ...STATE, checkedAt })), READ, String(checkedAt));
  for (const why of [undefined, "", 4]) {
    const outcome = { kind: "refused", why, text: "An update is under way." };
    assert.deepEqual(
      readUpdate(bytes({ ...STATE, outcome }))?.outcome,
      { kind: "refused", text: "An update is under way." },
      String(why),
    );
  }
});

test("a relay a bot of an earlier version marks `stale` reads, and the mark is dropped", () => {
  const relays = [
    { name: "relay-a", version: "0.17.0", stale: true },
    { name: "relay-b", version: "0.17.0", stale: "yes" },
  ];
  assert.deepEqual(readUpdates(bytes({ ...STATE, relays }))?.relays, [
    { name: "relay-a", version: "0.17.0" },
    { name: "relay-b", version: "0.17.0" },
  ]);
});

test("a state with no `relays` (a bot older than the list) has none", () => {
  const { relays: _, ...older } = STATE;
  const { relays: __, ...read } = READ;
  assert.deepEqual(readUpdates(bytes(older)), { ...read, relays: [] });
});

test("each phase of the bot reads, and a phase it does not know refuses the state", () => {
  for (const phase of [
    { kind: "installing", version: "0.18.0" },
    { kind: "restarting", version: "0.18.0", note: null },
    { kind: "restarting", version: "0.18.0", note: "one did not restart" },
    { kind: "failed", version: "0.18.0", text: "npm failed" },
  ])
    assert.deepEqual(readUpdates(bytes({ ...STATE, phase }))?.phase, phase);
  assert.equal(readUpdates(bytes({ ...STATE, phase: { kind: "paused" } })), undefined);
});

test("a copy that runs a relay is blocked with the bot's own sentence, whether or not its services could be listed", () => {
  for (const kind of ["by-hand", "by-hand-unlisted"]) {
    const blocked = { kind, text: "A sentence the bot gave." };
    assert.deepEqual(readUpdates(bytes({ ...STATE, blocked }))?.blocked, blocked, kind);
  }
});

test("a dev pack and a copy that updates outside the chat read as they are", () => {
  const blocked = { kind: "outside", text: "This copy updates outside the chat." };
  const read = readUpdates(bytes({ ...STATE, build: "abc1234", blocked, newer: null }));
  assert.equal(read?.build, "abc1234");
  assert.deepEqual(read?.blocked, blocked);
  assert.equal(read?.newer, null);
});

test("a version no page may show, or a field of the wrong type, refuses the state", () => {
  for (const bad of [
    { installed: "" },
    { installed: "1".repeat(65) },
    { installed: 17 },
    { newer: "" },
    { newer: 18 },
    // Not the project's version grammar: a direction mark, a space, a newline, a leading zero, a word, a missing part.
    { newer: "0.18.0\u202e1.0.0" },
    { newer: "0.18.0 now" },
    { installed: "0.17.0\n" },
    { installed: "01.2.3" },
    { installed: "latest" },
    { installed: "1.2" },
    { phase: { kind: "installing", version: "0.18.0\u202e1.0.0" } },
    { checkFailure: 3 },
    { blocked: { kind: "outside" } },
    { blocked: { kind: "other", text: "t" } },
    { build: 4 },
  ])
    assert.equal(readUpdates(bytes({ ...STATE, ...bad })), undefined, JSON.stringify(bad));
  assert.equal(readUpdates(new TextEncoder().encode("not json")), undefined);
  assert.equal(readUpdates(bytes([STATE])), undefined);
});

test("a pre-release version reads, and a version of 64 characters is the longest", () => {
  const longest = `1.0.0-${"a".repeat(58)}`;
  assert.equal(longest.length, 64);
  for (const good of ["0.18.0-beta.1", "10.20.30-rc-1", longest])
    assert.equal(readUpdates(bytes({ ...STATE, newer: good }))?.newer, good);
  assert.equal(readUpdates(bytes({ ...STATE, newer: `${longest}a` })), undefined);
});

test("a relay that does not read is left out of the list, and the list is cut to the contract's own limit", () => {
  const relays = [
    { name: "ok", version: "0.17.0" },
    { name: "", version: "0.17.0" },
    { name: "no version" },
    { name: "marked", version: "0.17.0\u202e1.0.0" },
    "not an object",
    ...Array.from({ length: 80 }, (_, i) => ({ name: `r${i}`, version: "0.17.0" })),
  ];
  const read = readUpdates(bytes({ ...STATE, relays }));
  assert.equal(read?.relays.length, 64);
  assert.deepEqual(read?.relays[0], { name: "ok", version: "0.17.0" });
  assert.equal(
    read?.relays.some((relay) => relay.name === "marked"),
    false,
  );
});

test("a sentence longer than the contract takes is cut, not refused", () => {
  const long = "x".repeat(5000);
  const read = readUpdates(
    bytes({
      ...STATE,
      checkFailure: long,
      phase: { kind: "failed", version: "0.18.0", text: long },
    }),
  );
  assert.equal(read?.checkFailure?.length, 500);
  assert.equal(read?.phase.kind === "failed" && read.phase.text.length, 2000);
});

test("an answer to `update` is the state with its outcome", () => {
  for (const outcome of [{ kind: "started" }, { kind: "stale" }])
    assert.deepEqual(readUpdate(bytes({ ...STATE, outcome }))?.outcome, outcome);
  const refused = { kind: "refused", text: "An update is under way." };
  const outcome = { ...refused, why: "under-way" };
  assert.deepEqual(readUpdate(bytes({ ...STATE, outcome }))?.outcome, refused);
});

test("an answer to `update` with no outcome, or one that does not read, is refused", () => {
  assert.equal(readUpdate(bytes(STATE)), undefined);
  for (const outcome of [{ kind: "done" }, { kind: "refused", why: "x" }, "started", null])
    assert.equal(readUpdate(bytes({ ...STATE, outcome })), undefined, JSON.stringify(outcome));
});

// ---- what the newer version declares it needs of the other parts

const DECLARATION = {
  version: "0.18.0",
  kind: "declared",
  requires: { bot: { app: "0.17.0", relay: "0.18.0" }, app: { bot: "0.16.0" } },
};

test("a state with no declaration (a bot older than the field) has none, and is not changed by it", () => {
  assert.equal("declaration" in (readUpdates(bytes(STATE)) ?? {}), false);
  assert.deepEqual(
    readUpdates(bytes({ ...STATE, declaration: DECLARATION }))?.declaration,
    DECLARATION,
  );
  // The answer to an ask carries it the same way.
  const outcome = { kind: "started" };
  assert.deepEqual(
    readUpdate(bytes({ ...STATE, outcome, declaration: DECLARATION }))?.declaration,
    DECLARATION,
  );
});

test("a release that declares nothing, and one whose declaration the bot could not read, read as they are", () => {
  for (const kind of ["none", "unknown"]) {
    const declaration = { version: "0.18.0", kind };
    assert.deepEqual(readUpdates(bytes({ ...STATE, declaration }))?.declaration, declaration);
  }
  const empty = { version: "0.18.0", kind: "declared", requires: { app: {}, bot: {}, relay: {} } };
  assert.deepEqual(readUpdates(bytes({ ...STATE, declaration: empty }))?.declaration, empty);
});

test("a declaration that does not read is unknown and refuses nothing else: the state still reads", () => {
  for (const declaration of [
    null,
    "declared",
    [],
    {},
    { kind: "declared", requires: {} },
    { version: "0.18.0" },
    { version: "latest", kind: "none" },
    { version: "0.18.0", kind: "maybe" },
    { version: "0.18.0", kind: "declared" },
    { version: "0.18.0", kind: "declared", requires: null },
    { version: "0.18.0", kind: "declared", requires: [] },
    { version: "0.18.0", kind: "declared", requires: { bot: "0.17.0" } },
    { version: "0.18.0", kind: "declared", requires: { bot: { app: 17 } } },
    { version: "0.18.0", kind: "declared", requires: { bot: { app: "^0.17.0" } } },
    { version: "0.18.0", kind: "declared", requires: { bot: { app: "0.17.0\u202e1.0.0" } } },
    { version: "0.18.0", kind: "declared", requires: { bot: { app: "1".repeat(65) } } },
    { version: "0.18.0", kind: "declared", requires: { app: {}, bot: null } },
  ]) {
    const read = readUpdates(bytes({ ...STATE, declaration }));
    assert.equal(read?.installed, "0.17.0", JSON.stringify(declaration));
    assert.equal(read?.declaration?.kind, "unknown", JSON.stringify(declaration));
  }
});

test("a part the app has no name for is not read, and one that is the app's own is", () => {
  const declaration = {
    version: "0.18.0",
    kind: "declared",
    requires: { cli: { app: "0.1.0" }, bot: { cli: "0.1.0", app: "0.17.0" } },
  };
  assert.deepEqual(readUpdates(bytes({ ...STATE, declaration }))?.declaration, {
    version: "0.18.0",
    kind: "declared",
    requires: { bot: { app: "0.17.0" } },
  });
});

// ---- `work`, what runs in the bot (#632)

const ROW = {
  channel: "a1".repeat(32),
  thread: "t-1",
  title: "Fix the login",
  hold: "a turn is running",
  call: "Bash: npm test",
};
const workOf = (work: unknown) => readUpdates(bytes({ ...STATE, work }))?.work;

test("the running work is read with its rows and what is queued; a bot with none has no `work`", () => {
  const bare = { channel: ROW.channel, thread: "t-2", title: "", hold: "2 shells running" };
  assert.deepEqual(workOf({ rows: [ROW, bare], unsent: 2 }), { rows: [ROW, bare], unsent: 2 });
  assert.equal("work" in (readUpdates(bytes(STATE)) as object), false);
  assert.deepEqual(
    readUpdate(bytes({ ...STATE, work: { rows: [ROW] }, outcome: { kind: "stale" } }))?.work,
    {
      rows: [ROW],
    },
  );
});

test("a row that does not read is left out; with no row left there is no work, and the state still reads", () => {
  for (const bad of [
    null,
    "row",
    { ...ROW, channel: "general" },
    { ...ROW, channel: undefined },
    { ...ROW, thread: "" },
    { ...ROW, title: 3 },
    { ...ROW, hold: "" },
  ]) {
    assert.deepEqual(workOf({ rows: [bad, ROW] })?.rows, [ROW], JSON.stringify(bad));
    assert.equal(workOf({ rows: [bad] }), undefined, JSON.stringify(bad));
  }
  for (const work of [null, 5, "x", {}, { rows: {} }, { rows: [] }])
    assert.equal(workOf(work), undefined, JSON.stringify(work));
  assert.equal(readUpdates(bytes({ ...STATE, work: 5 }))?.newer, "0.18.0");
  for (const unsent of [0, -1, 1.5, "2"])
    assert.equal("unsent" in (workOf({ rows: [ROW], unsent }) as object), false, String(unsent));
  const uncalled = workOf({ rows: [{ ...ROW, call: 4 }] })?.rows[0] ?? ROW;
  assert.equal("call" in uncalled, false);
});

test("a long title or call is cut to the host contract's limit, and rows past 256 are counted", () => {
  const long = "x".repeat(600);
  const [row] = workOf({ rows: [{ ...ROW, title: long, call: long, hold: long }] })?.rows ?? [];
  assert.deepEqual([row?.title.length, row?.call?.length, row?.hold.length], [500, 500, 500]);
  const many = (count: number) => workOf({ rows: Array.from({ length: count }, () => ROW) });
  assert.deepEqual([many(256)?.rows.length, many(256)?.more], [256, undefined]);
  assert.deepEqual([many(257)?.rows.length, many(257)?.more], [256, 1]);
});
