/** The sidebar's usage boxes: the listed bots grouped by the login they run under, and the words of one box. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionUsage } from "../../../desktop/pages/shared/reading/session-text.ts";
import {
  type UsageBot,
  usageBoxes,
  usageRows,
} from "../../../desktop/pages/shared/reading/usage-box.ts";
import { hexOf } from "./fixtures.ts";

const bot = (
  byte: number,
  name: string,
  account?: string,
  plan?: string,
  read = true,
  login?: "signed-out",
  loginEndsAt?: number,
): UsageBot => ({
  id: hexOf(byte, 32),
  name,
  ...(read && {
    profile: {
      ...(account && { account }),
      ...(plan && { plan }),
      ...(login && { login }),
      ...(loginEndsAt !== undefined && { loginEndsAt }),
    },
  }),
});

const usage = (
  at: number,
  session?: number,
  week?: number,
  resets?: number,
  cost?: number,
): SessionUsage => ({
  at,
  ...(session !== undefined && {
    session: { percent: session, ...(resets !== undefined && { resetsAt: resets }) },
  }),
  ...(week !== undefined && { week: { percent: week } }),
  ...(cost !== undefined && { cost }),
});

const windows = (...entries: [UsageBot, SessionUsage][]) =>
  new Map(entries.map(([b, u]) => [b.id, u]));

test("two bots on one account share a box that draws the newest usage", () => {
  const mini = bot(1, "mini", "owner@example.com", "Claude Max");
  const studio = bot(2, "studio", "owner@example.com", "Claude Max");
  const boxes = usageBoxes(
    [mini, studio],
    windows([mini, usage(2_000, 80)], [studio, usage(3_000, 5)]),
    new Set(),
  );
  assert.equal(boxes.length, 1);
  assert.equal(boxes[0]?.title, "owner@example.com");
  assert.equal(boxes[0]?.plan, "Claude Max");
  assert.equal(boxes[0]?.usage?.session?.percent, 5, "the newest by `at`, whichever bot wrote it");
});

test("the shared box takes the plan of the bot whose usage it draws", () => {
  const mini = bot(1, "mini", "owner@example.com", "Claude Pro");
  const studio = bot(2, "studio", "owner@example.com", "Claude Max");
  const drawn = usageBoxes(
    [mini, studio],
    windows([mini, usage(2_000, 80)], [studio, usage(3_000, 5)]),
    new Set(),
  );
  assert.deepEqual(
    drawn.map((b) => b.plan),
    ["Claude Max"],
    "the later-listed bot wrote the newer usage",
  );
  const older = usageBoxes(
    [mini, studio],
    windows([mini, usage(3_000, 80)], [studio, usage(2_000, 5)]),
    new Set(),
  );
  assert.deepEqual(
    older.map((b) => b.plan),
    ["Claude Pro"],
    "the first-listed bot wrote the newer usage",
  );
  const none = usageBoxes([mini, studio], new Map(), new Set());
  assert.deepEqual(
    none.map((b) => b.plan),
    ["Claude Pro"],
    "no usage: the first bot listed",
  );
});

test("two accounts are two boxes in the bots' order", () => {
  const boxes = usageBoxes(
    [
      bot(1, "mini", "b@example.com", "Claude Pro"),
      bot(2, "studio", "a@example.com", "Claude Max"),
    ],
    new Map(),
    new Set(),
  );
  assert.deepEqual(
    boxes.map((b) => b.title),
    ["b@example.com", "a@example.com"],
  );
  assert.equal(boxes[0]?.usage, undefined, "a plan with no window read yet: the box with no bars");
});

test("a bot with a plan and no account has a box named by the bot", () => {
  const boxes = usageBoxes(
    [bot(1, "mini", undefined, "Claude Max"), bot(2, "studio", undefined, "Claude Max")],
    new Map(),
    new Set(),
  );
  assert.deepEqual(
    boxes.map((b) => b.title),
    ["mini", "studio"],
    "no shared login to group by",
  );
});

test("a bot with no plan that costed gets an API box with no bars", () => {
  const api = bot(1, "mini");
  const boxes = usageBoxes([api], windows([api, usage(1, 10)]), new Set([api.id]));
  assert.deepEqual(boxes, [
    { id: `bot:${api.id}`, title: "mini", plan: "API", api: true, bots: [api.id] },
  ]);
});

test("a bot with no plan and no cost has no box", () => {
  assert.deepEqual(usageBoxes([bot(1, "mini")], new Map(), new Set()), []);
});

test("a bot whose profile is not read has no box", () => {
  const unread = bot(1, "mini", undefined, undefined, false);
  assert.deepEqual(usageBoxes([unread], windows([unread, usage(1, 10)]), new Set([unread.id])), []);
});

test("no bots, no boxes", () => {
  assert.deepEqual(usageBoxes([], new Map(), new Set()), []);
});

test("a bot's id keeps two bots with no login apart, and a login named like a bot", () => {
  const one = bot(1, "same", undefined, "Claude Max");
  const two = bot(2, "same", undefined, "Claude Max");
  const login = bot(3, "x", `bot:${hexOf(1, 32)}`, "Claude Max");
  assert.equal(usageBoxes([one, two, login], new Map(), new Set()).length, 3);
});

const NOW = 1_764_000_000_000;

test("the rows name each known window with its reset when it is ahead", () => {
  const box = {
    id: "account:owner@example.com",
    title: "owner@example.com",
    plan: "Claude Max",
    bots: [],
    usage: usage(1_763_999_820_000, 39.6, 35, 1_764_007_500_000),
  };
  assert.deepEqual(usageRows(box, NOW), [
    { label: "5 hours · 40%", short: "5h 40%", percent: 39.6, resets: "Resets in 2h" },
    { label: "7 days · 35%", short: "7d 35%", percent: 35 },
  ]);
});

test("a reset that has passed and an unknown window are left out", () => {
  const box = {
    id: "account:owner@example.com",
    title: "owner@example.com",
    plan: "Claude Max",
    bots: [],
    usage: usage(1_763_999_820_000, 10, undefined, 1_763_990_000_000),
  };
  assert.deepEqual(usageRows(box, NOW), [{ label: "5 hours · 10%", short: "5h 10%", percent: 10 }]);
  assert.deepEqual(usageRows({ id: "bot:mini", title: "mini", plan: "API", bots: [] }, NOW), []);
  assert.deepEqual(
    usageRows(
      { id: "bot:x", title: "x", plan: "p", bots: [], usage: usage(1, 5, undefined, NOW) },
      NOW,
    ),
    [{ label: "5 hours · 5%", short: "5h 5%", percent: 5 }],
    "a reset at this very moment is not ahead",
  );
});

// The login's state (login-expired warning design, the app paragraph).

test("a box whose account has a signed-out bot names it and keeps the windows while another bot is signed in", () => {
  const mini = bot(1, "mini", "owner@example.com", "Claude Max", true, "signed-out");
  const studio = bot(2, "studio", "owner@example.com", "Claude Max");
  const boxes = usageBoxes([mini, studio], windows([studio, usage(3_000, 5)]), new Set());
  assert.equal(boxes.length, 1);
  assert.deepEqual(boxes[0]?.signedOut, ["mini"]);
  assert.equal(boxes[0]?.usage?.session?.percent, 5);
});

test("a box whose bots are all signed out names each and leaves the windows out", () => {
  const mini = bot(1, "mini", "owner@example.com", "Claude Max", true, "signed-out");
  const studio = bot(2, "studio", "owner@example.com", "Claude Max", true, "signed-out");
  const boxes = usageBoxes(
    [mini, studio],
    windows([mini, usage(2_000, 80)], [studio, usage(3_000, 5)]),
    new Set(),
  );
  assert.deepEqual(boxes, [
    {
      id: "account:owner@example.com",
      title: "owner@example.com",
      plan: "Claude Max",
      bots: [mini.id, studio.id],
      signedOut: ["mini", "studio"],
    },
  ]);
});

test("one signed-out bot with its own box keeps the box and loses its windows", () => {
  const mini = bot(1, "mini", undefined, "Claude Max", true, "signed-out");
  const boxes = usageBoxes([mini], windows([mini, usage(2_000, 80)]), new Set());
  assert.deepEqual(boxes, [
    {
      id: `bot:${mini.id}`,
      title: "mini",
      plan: "Claude Max",
      bots: [mini.id],
      signedOut: ["mini"],
    },
  ]);
});

test("a box with no signed-out bot carries no signedOut", () => {
  const boxes = usageBoxes([bot(1, "mini", "a@example.com", "Claude Max")], new Map(), new Set());
  assert.equal("signedOut" in (boxes[0] as object), false);
});

test("a signed-out bot whose profile names no plan has no box, as before", () => {
  assert.deepEqual(
    usageBoxes(
      [bot(1, "mini", "a@example.com", undefined, true, "signed-out")],
      new Map(),
      new Set(),
    ),
    [],
  );
});

// The login's end (login-end notice design, 3.4): a line from 5 days before the date on, for the
// earliest date among the account's bots that are not signed out.

const END_NOW = 1_800_000_000_000;
const DAY = 86_400_000;
const ends = (name: string, id: number, at: number | undefined, login?: "signed-out") =>
  bot(id, name, "owner@example.com", "Claude Max", true, login, at);

test("a login that ends within 5 days adds endsSoon with the days rounded up and the bot's name", () => {
  const days = (ahead: number) =>
    usageBoxes([ends("mini", 1, END_NOW + ahead)], new Map(), new Set(), END_NOW)[0]?.endsSoon;
  assert.deepEqual(days(2 * DAY), { bot: "mini", days: 2 });
  assert.deepEqual(days(2 * DAY + 1), { bot: "mini", days: 3 });
  assert.deepEqual(days(DAY), { bot: "mini", days: 1 });
  assert.deepEqual(days(1), { bot: "mini", days: 1 });
  assert.deepEqual(days(5 * DAY), { bot: "mini", days: 5 }, "5 days exactly is within");
  assert.equal(days(5 * DAY + 1), undefined, "one millisecond past the threshold");
  assert.equal(days(29 * DAY), undefined);
});

test("a date that has passed adds ended, a renewal past the threshold removes the line", () => {
  const box = (at: number | undefined) =>
    usageBoxes([ends("mini", 1, at)], new Map(), new Set(), END_NOW)[0];
  assert.deepEqual(box(END_NOW - 1)?.ended, { bot: "mini" });
  assert.deepEqual(box(END_NOW)?.ended, { bot: "mini" }, "this very moment is no longer ahead");
  assert.equal(box(END_NOW - 1)?.endsSoon, undefined);
  assert.equal(box(END_NOW + 30 * DAY)?.ended, undefined);
  assert.equal("endsSoon" in (box(undefined) as object), false, "a bot with no date has no line");
  assert.equal("ended" in (box(undefined) as object), false);
});

test("the earliest date among the bots that are not signed out names its bot", () => {
  const boxes = usageBoxes(
    [
      ends("mini", 1, END_NOW + 4 * DAY),
      ends("studio", 2, END_NOW + 2 * DAY),
      ends("lab", 3, undefined),
    ],
    new Map(),
    new Set(),
    END_NOW,
  );
  assert.deepEqual(boxes[0]?.endsSoon, { bot: "studio", days: 2 });
});

// Ledger row 7: a revoked login keeps its date, which would hide the other bot's line.
test("a signed-out bot's date is no candidate: the line is the other bot's", () => {
  const boxes = usageBoxes(
    [ends("mini", 1, END_NOW + DAY, "signed-out"), ends("studio", 2, END_NOW + 4 * DAY)],
    new Map(),
    new Set(),
    END_NOW,
  );
  assert.deepEqual(boxes[0]?.signedOut, ["mini"]);
  assert.deepEqual(boxes[0]?.endsSoon, { bot: "studio", days: 4 });
});

test("the signed-out line wins for the same bot: a box of one signed-out bot has no end line", () => {
  const mini = ends("mini", 1, END_NOW - DAY, "signed-out");
  assert.deepEqual(usageBoxes([mini], new Map(), new Set(), END_NOW), [
    {
      id: "account:owner@example.com",
      title: "owner@example.com",
      plan: "Claude Max",
      bots: [mini.id],
      signedOut: ["mini"],
    },
  ]);
});

test("a date that is earliest but beyond the threshold gives no line, however many bots", () => {
  const boxes = usageBoxes(
    [ends("mini", 1, END_NOW + 9 * DAY), ends("studio", 2, END_NOW + 20 * DAY)],
    new Map(),
    new Set(),
    END_NOW,
  );
  assert.equal("endsSoon" in (boxes[0] as object), false);
});

test("a bot's own box with no account names the bot, and an API box has no line", () => {
  const alone = bot(1, "mini", undefined, "Claude Max", true, undefined, END_NOW + 2 * DAY);
  assert.deepEqual(usageBoxes([alone], new Map(), new Set(), END_NOW)[0]?.endsSoon, {
    bot: "mini",
    days: 2,
  });
  const api = bot(2, "key");
  assert.equal(
    "endsSoon" in (usageBoxes([api], new Map(), new Set([api.id]), END_NOW)[0] as object),
    false,
  );
});

// What the sidebar keeps open or closed: a box is known by its bots, and only an API box has nothing to open onto.

test("a box carries the ids of its bots, the signed-out ones too, and only a bot with no plan is marked api", () => {
  const mini = bot(1, "mini", "owner@example.com", "Claude Max", true, "signed-out");
  const alone = bot(2, "laptop", undefined, "API");
  const studio = bot(3, "studio", "owner@example.com", "Claude Max");
  const keyed = bot(4, "ci");
  const boxes = usageBoxes(
    [mini, alone, studio, keyed],
    windows([keyed, usage(1, undefined, undefined, undefined, 2)]),
    new Set([keyed.id]),
  );
  assert.deepEqual(
    boxes.map((b) => [b.title, b.bots, b.api]),
    [
      ["owner@example.com", [mini.id, studio.id], undefined],
      ["laptop", [alone.id], undefined],
      ["ci", [keyed.id], true],
    ],
    "a plan that reads `API` is a plan all the same",
  );
});
