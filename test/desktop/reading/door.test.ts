/**
 * The door never throws (design 4.1, plan 2.1): every reader is fed random and hostile values of every shape a structured clone
 * carries, and views mutated one field at a time, and none of them throws. What it cannot read is skipped.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readMessage } from "../../../desktop/pages/shared/reading/message.ts";
import { readOwnerRequest } from "../../../desktop/pages/shared/reading/owner-request.ts";
import {
  readChoice,
  readProfileModel,
  readThreadSettings,
} from "../../../desktop/pages/shared/reading/session-settings.ts";
import {
  readSessionUsage,
  readUsageWindow,
} from "../../../desktop/pages/shared/reading/session-text.ts";
import { fileView, messageView } from "./fixtures.ts";

/** A small deterministic generator (mulberry32), so that a failure repeats. */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** U+FEFF, written by its code so that no tool turns the escape into the invisible character. */
const BOM = String.fromCharCode(0xfeff);

const KEYS = [
  "do",
  "position",
  "channel",
  "sender",
  "name",
  "time",
  "kind",
  "to",
  "re",
  "thread",
  "files",
  "text",
  "device",
  "blob",
  "size",
  "type",
  "markdown",
  "say",
  "images",
  "at",
  "sha256",
  "task",
  "status",
  "title",
  "defaults",
  "settings",
  "model",
  "effort",
  "mode",
  "bypass",
  "usage",
  "session",
  "week",
  "percent",
  "resetsAt",
  "cost",
  "request",
  "answer",
  "folder",
  "state",
  "working",
  "sender",
  "__proto__",
  "constructor",
  "toString",
  "valueOf",
  "length",
  "hasOwnProperty",
];
const WORDS = [
  "message",
  "task",
  "footer",
  "turn-end",
  "title",
  "run",
  "next",
  "file",
  "image",
  "notice",
  "pending",
  "in_progress",
  "complete",
  "error",
  "plan",
  "bypass",
  "normal",
  "usable",
  "setup",
  "permission",
  "question",
  "shell",
  "hold",
  "terminal",
  "/stop",
  "/model",
  "",
  " ",
  BOM,
  "\u0000",
  "\u{1F600}",
  "\uD800",
  "a".repeat(70),
];

function value(next: () => number, depth = 0): unknown {
  const pick = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)] as T;
  switch (Math.floor(next() * (depth > 3 ? 12 : 20))) {
    case 0:
      return null;
    case 1:
      return undefined;
    case 2:
      return next() < 0.5;
    case 3:
      return pick([
        0,
        -0,
        1,
        -1,
        1.5,
        1e15,
        1e300,
        -1e300,
        2 ** 53,
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
        16,
        32,
        64,
      ]);
    case 4:
      return Math.floor(next() * 100);
    case 5:
      return 10n;
    case 6:
      return pick(WORDS);
    case 7:
      return pick(WORDS) + pick(WORDS);
    case 8:
      return new Uint8Array(pick([0, 1, 15, 16, 31, 32, 33, 64])).fill(Math.floor(next() * 256));
    case 9:
      return pick([
        new Date(0),
        new Date(Number.NaN),
        new Map(),
        new Set([1]),
        new ArrayBuffer(4),
        new Uint16Array(16),
        /x/,
        Symbol.iterator.description,
      ]);
    case 10:
      return pick(WORDS).toUpperCase();
    case 11:
      return JSON.stringify(
        Object.fromEntries(Array.from({ length: 3 }, () => [pick(KEYS), pick(WORDS)])),
      );
    case 12:
    case 13:
    case 14:
      return Array.from({ length: Math.floor(next() * 4) }, () => value(next, depth + 1));
    default: {
      const object: Record<string, unknown> = {};
      for (let i = Math.floor(next() * 6); i > 0; i--) object[pick(KEYS)] = value(next, depth + 1);
      return object;
    }
  }
}

const readers: [string, (v: unknown) => unknown][] = [
  ["readMessage", readMessage],
  ["readOwnerRequest", (v) => readOwnerRequest(v as string)],
  ["readSessionUsage", readSessionUsage],
  ["readUsageWindow", readUsageWindow],
  ["readChoice", readChoice],
  ["readThreadSettings", readThreadSettings],
  ["readProfileModel", readProfileModel],
];

test("no reader throws on a value of any shape", () => {
  const next = random(7);
  for (let i = 0; i < 4000; i++) {
    const hostile = value(next);
    for (const [name, read] of readers)
      assert.doesNotThrow(() => read(hostile), `${name} on iteration ${i}`);
  }
});

test("no reader throws on a good view with one field replaced by a hostile value", () => {
  const next = random(11);
  const goods = [
    messageView({
      kind: 1,
      text: {
        markdown: "x",
        say: "notice",
        bind: { folder: "/a", state: "usable" },
        defaults: { model: "m", effort: "e", mode: "plan" },
        settings: { model: "m", effort: "e", mode: "plan", bypass: false },
        answers: "ab".repeat(48),
      },
      files: [fileView(1, "a.png")],
      thread: [5, 6],
      re: [5, 6],
      to: 9,
    }),
    messageView({
      kind: 2,
      text: {
        text: "go",
        images: [{ at: 1, sha256: "a".repeat(64), name: "a.png" }],
        control: true,
        open: true,
        panel: "files",
      },
      files: [fileView(1, "a.png")],
    }),
    messageView({
      kind: 8,
      text: {
        folder: "/a",
        state: "usable",
        defaults: { model: "m", effort: "e", mode: "plan" },
        working: [{ sender: "a".repeat(64), name: "b".repeat(32) }],
      },
    }),
    messageView({
      kind: 9,
      text: {
        title: "t",
        request: {
          type: "setup",
          models: [],
          efforts: [],
          bypassOffered: true,
          selection: { model: "m", effort: "e", bypass: false },
        },
      },
    }),
    messageView({
      kind: 1,
      text: {
        say: "task",
        task: {
          title: "t",
          status: "pending",
          preview: { title: "t", summary: "s", body: "b" },
          fold: ["a", "b"],
        },
      },
    }),
    messageView({
      kind: 1,
      text: {
        say: "footer",
        markdown: "5s",
        usage: { at: 1, session: { percent: 1, resetsAt: null } },
      },
    }),
    messageView({
      kind: 1,
      text: {
        say: "turn-end",
        markdown: "5s",
        usage: { at: 1, session: { percent: 1, resetsAt: null } },
      },
    }),
  ];
  for (let i = 0; i < 3000; i++) {
    const good = structuredClone(goods[i % goods.length]) as unknown as Record<string, unknown>;
    const key = Object.keys(good)[Math.floor(next() * Object.keys(good).length)] as string;
    good[key] = value(next);
    assert.doesNotThrow(() => readMessage(good), `iteration ${i}, field ${key}`);
    const text = good.text;
    if (typeof text === "string") assert.doesNotThrow(() => readOwnerRequest(text));
  }
});

test("a content mutated at one place of its JSON is read or skipped, never thrown", () => {
  const next = random(13);
  const content = JSON.stringify({
    say: "task",
    markdown: "x",
    task: {
      title: "t",
      status: "pending",
      fold: ["a", "b"],
      preview: { title: "t", summary: "s", body: "b\nc" },
    },
    images: [{ at: 1, sha256: "a".repeat(64), name: "a.png" }],
    text: "abc",
    usage: { at: 1, week: { percent: 1, resetsAt: null } },
  });
  for (let i = 0; i < 2000; i++) {
    const cut = Math.floor(next() * content.length);
    const mutated =
      next() < 0.5
        ? content.slice(0, cut)
        : content.slice(0, cut) +
          String.fromCharCode(Math.floor(next() * 0xffff)) +
          content.slice(cut + 1);
    for (const kind of [1, 2, 5, 8, 9, 10, 11])
      assert.doesNotThrow(
        () => readMessage(messageView({ kind, text: mutated })),
        `kind ${kind}, ${mutated}`,
      );
    assert.doesNotThrow(() => readOwnerRequest(mutated));
  }
});
