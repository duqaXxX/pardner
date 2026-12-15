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
): UsageBot => ({
  id: hexOf(byte, 32),
  name,
  ...(read && {
    profile: { ...(account && { account }), ...(plan && { plan }), ...(login && { login }) },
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
  assert.deepEqual(boxes, [{ title: "mini", plan: "API" }]);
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
    title: "owner@example.com",
    plan: "Claude Max",
    usage: usage(1_763_999_820_000, 39.6, 35, 1_764_007_500_000),
  };
  assert.deepEqual(usageRows(box, NOW), [
    { label: "5 hours · 40%", percent: 39.6, resets: "Resets in 2h" },
    { label: "7 days · 35%", percent: 35 },
  ]);
});

test("a reset that has passed and an unknown window are left out", () => {
  const box = {
    title: "owner@example.com",
    plan: "Claude Max",
    usage: usage(1_763_999_820_000, 10, undefined, 1_763_990_000_000),
  };
  assert.deepEqual(usageRows(box, NOW), [{ label: "5 hours · 10%", percent: 10 }]);
  assert.deepEqual(usageRows({ title: "mini", plan: "API" }, NOW), []);
  assert.deepEqual(
    usageRows({ title: "x", plan: "p", usage: usage(1, 5, undefined, NOW) }, NOW),
    [{ label: "5 hours · 5%", percent: 5 }],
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
      title: "owner@example.com",
      plan: "Claude Max",
      signedOut: ["mini", "studio"],
    },
  ]);
});

test("one signed-out bot with its own box keeps the box and loses its windows", () => {
  const mini = bot(1, "mini", undefined, "Claude Max", true, "signed-out");
  const boxes = usageBoxes([mini], windows([mini, usage(2_000, 80)]), new Set());
  assert.deepEqual(boxes, [{ title: "mini", plan: "Claude Max", signedOut: ["mini"] }]);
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
