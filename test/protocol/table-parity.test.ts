/**
 * The oracle of "the table keeps the tolerance of today's readers" (messages design, section 7). For every row whose
 * content a reader of its own still judges, each field and subfield takes a set of wrong values, one at a time, and the
 * content goes to that reader and to the table: both must keep, drop and refuse the same. Its fixtures go through the
 * table too. A difference the design wants, or a rule across fields that the table does not hold yet, is in
 * `DIFFERENCES` with its reason; an entry that nothing meets fails as well. A row in `TABLE_ALONE` has no reader of its
 * own: the apps and the bot read it through the table, and `table-tolerance.test.ts`, its vectors and its own tests say
 * what it keeps.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { inspect, isDeepStrictEqual } from "node:util";
import { readSessionUsage } from "../../app/pages/shared/reading/session-text.ts";
import { readCardRequest } from "../../src/chat/relay/card.ts";
import {
  answerOf,
  issueOf,
  itemOf,
  panelAbout,
  questionsOf,
  type Waiting,
} from "../../src/chat/relay/inbound.ts";
import { readOwnerRequest } from "../../src/notification/owner-request.ts";
import { defaultsOf } from "../../src/protocol/bot-state.ts";
import { readImageList } from "../../src/protocol/image-list.ts";
import { readItem } from "../../src/protocol/items.ts";
import { readIcon } from "../../src/protocol/profile-rules.ts";
import type { Shape } from "../../src/protocol/shape.ts";
import { type RowName, TABLE } from "../../src/protocol/table.ts";
import { LAST_MOMENT } from "../../src/protocol/words.ts";

type Content = Record<string, unknown>;

interface Subject {
  readonly name: string;
  readonly row: RowName;
  /** A content of the row as the table writes it, with every field and subfield today's code reads. */
  readonly sample: Content;
  /** What today's code keeps of a content, or `undefined` when it refuses it. */
  readonly old: (text: string) => unknown;
  /** The same view of what the table reads; the value itself by default. */
  readonly now?: (value: Content) => unknown;
  /** A bot for an item addressed to it, whose unknown words are never skipped. */
  readonly by?: "bot";
  /** The keys of the sample to change, when the subject is about these alone. */
  readonly only?: readonly string[];
  /** Values that today's readers give for a field that is absent. */
  readonly none?: Content;
}

const isObject = (v: unknown): v is Content =>
  typeof v === "object" && v !== null && !Array.isArray(v) && !(v instanceof Uint8Array);

/** `v` without what says nothing: an absent or `null` field, and one that holds what `none` gives an absent one. */
const lean = (v: unknown, none: Content = {}): unknown => {
  if (Array.isArray(v)) return v.map((each) => lean(each, none));
  if (!isObject(v)) return v;
  return Object.fromEntries(
    Object.entries(v)
      .filter(([key, held]) => held !== undefined && held !== null && held !== none[key])
      .map(([key, held]) => [key, lean(held, none)]),
  );
};

const parse = (text: string) => JSON.parse(text) as Content;

/** `keys` of `v`. */
const pick = (v: Content, ...keys: string[]) =>
  Object.fromEntries(keys.map((key) => [key, v[key]]));

const hex = (digits: number, digit = "ab") => digit.repeat(digits / 2);
const image = { sha256: hex(64), name: "a.png" };
const start = { model: "m", effort: "e", mode: "bypass", plan: true };
// The header of a 16x16 PNG, which is all a reader of an icon reads.
const icon = "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQ";

// The prompt of a person, as the bot judges it (`#handOn` of the relay chat): in a thread no `start` is read.
const botPrompt = (c: Content, inThread = false) => {
  const start = inThread ? undefined : c.start;
  return typeof c.text !== "string" ||
    (c.beside !== undefined && c.beside !== true) ||
    (start !== undefined && !defaultsOf(start))
    ? undefined
    : {
        text: c.text,
        images: readImageList(c.images),
        start: defaultsOf(start),
        beside: c.beside,
      };
};

/** The question texts the bot's own read back of a request takes (`#ownRequest` of the relay chat). */
const asked = (request: unknown) =>
  isObject(request) && request.type === "question" ? questionsOf(request) : undefined;

/** A request of one `type`: the app's row and its card (`readOwnerRequest`), and the bot's own read back of it. */
const request = (type: string, more: Content): Subject => ({
  name: `request: ${type}`,
  row: "request",
  sample: { at: 0, title: "T", request: { type, ...more } },
  only: ["request"],
  old: (text) => ({
    card: readOwnerRequest(text),
    questions: asked(parse(text).request),
  }),
  now: (v) => ({
    card: readOwnerRequest(JSON.stringify({ request: v.request })),
    questions: asked(v.request),
  }),
});

/** An answer of one `type`, as the bot checks it against the request it waits on (`answerOf`). */
const decision = (type: Waiting["type"], answer: Content): Subject => {
  const waiting = {
    requestId: "r",
    ref: { channel: "c", thread: "t" },
    ...(type === "question" ? { type, questions: ["Q"] } : { type }),
  } as Waiting;
  const held = (c: Content) => answerOf(c.answer, waiting);
  return {
    name: `decision: ${type}`,
    row: "decision",
    by: "bot",
    sample: { answer: { type, ...answer } },
    old: (text) => held(parse(text)),
    // The bot keeps `answerOf` over what the table reads.
    now: held,
  };
};

const about = { channel: hex(64), thread: hex(96), repository: "web" };

/**
 * A panel's request with the fields that panel reads today (`#panel` of the relay chat). The bot keeps today's checks of
 * a panel over what the table reads, so the question is what the table drops or refuses beyond them.
 */
const panel = (
  name: string,
  sample: Content,
  read: (c: Content) => unknown,
  only?: string[],
): Subject => {
  const held = (c: Content) => (c.panel === name ? read(c) : undefined);
  return {
    name: `control: ${name}`,
    row: "control",
    by: "bot",
    sample: { panel: name, ...sample },
    old: (text) => held(parse(text)),
    now: held,
    ...(only && { only }),
  };
};

/** `read`, for a panel of a channel. */
const ofChannel = (read: (c: Content) => Content | undefined) => (c: Content) => {
  const asked = panelAbout(c.about);
  const got = asked && read(c);
  return got && { about: asked, ...got };
};

const cardRead = (c: Content) => {
  // The request's one file is the picture a `true` names.
  const pictures = [c.card, c.seed].filter((each) => isObject(each) && each.picture === true);
  return readCardRequest(
    c,
    pictures.map(() => readIcon(icon) as Uint8Array),
  );
};

const SUBJECTS: Subject[] = [
  {
    name: "prompt",
    row: "prompt",
    by: "bot",
    sample: { text: "go", images: [image], start, beside: true },
    old: (text) => botPrompt(parse(text)),
  },
  {
    name: "prompt in a thread",
    row: "prompt",
    by: "bot",
    sample: { text: "go", images: [image], start, beside: true },
    old: (text) => {
      const got = botPrompt(parse(text), true);
      return got && pick(got, "text", "images", "beside");
    },
    now: (v) => pick(v, "text", "images", "beside"),
  },
  request("permission", {
    toolName: "Bash",
    input: { command: "ls" },
    description: "d",
    plan: "p",
    subject: { key: "command", is: "command", quiet: ["a"] },
  }),
  request("question", {
    title: "t",
    questions: [
      {
        header: "h",
        text: "Q",
        multiSelect: true,
        options: [{ label: "l", description: "d", preview: "p" }],
      },
    ],
  }),
  request("hold", { other: { channel: hex(64), thread: hex(96) }, link: "l" }),
  request("shell", { command: "ls", folder: "/f" }),
  request("terminal", { state: "open", running: "r", command: "c" }),
  decision("permission", { allow: true }),
  decision("question", { answers: { Q: "a" }, notes: { Q: "n" } }),
  decision("question", { answers: { Q: ["a"] }, notes: {} }),
  decision("hold", { send: true }),
  decision("shell", { run: true }),
  decision("terminal", { go: true }),
  {
    // The app reads a work's usage with its own reader, over what the table keeps of it: the cost alone, since the
    // limits are the `usage` row's.
    name: "work-done: the usage",
    row: "work-done",
    sample: { usage: { at: 1, cost: 1 } },
    old: (text) => {
      const { at, cost } = readSessionUsage(parse(text).usage) ?? {};
      return { usage: cost === undefined ? undefined : { at, cost } };
    },
    now: (v) => {
      const { at, cost } = readSessionUsage(v.usage) ?? {};
      return { usage: cost === undefined ? undefined : { at, cost } };
    },
  },
  panel(
    "files",
    { about },
    ofChannel(() => ({})),
  ),
  panel("word", { about, text: "/context" }, (c) =>
    ofChannel((held) => (typeof held.text === "string" ? { text: held.text } : undefined))(c),
  ),
  panel(
    "agent",
    { about, run: "r", have: "h" },
    ofChannel((c) =>
      typeof c.run === "string"
        ? { run: c.run, have: typeof c.have === "string" ? c.have : null }
        : undefined,
    ),
  ),
  panel(
    "commit",
    { about, sha: "a" },
    ofChannel((c) => (typeof c.sha === "string" ? { sha: c.sha } : undefined)),
  ),
  panel(
    "github-item",
    { about, item: "issue", number: 1 },
    ofChannel((c) => itemOf(c)),
  ),
  panel(
    "issue",
    {
      about,
      title: "t",
      body: "b",
      by: "me",
      template: { file: "f", oid: "o" },
      answers: { text: "a", list: ["a"], flags: [true] },
    },
    ofChannel((c) => issueOf(c)),
  ),
  panel("update", { expect: "1.0.0", restart: "now" }, (c) => ({
    expect: typeof c.expect === "string" ? c.expect : null,
    restart: c.restart === "now" ? "now" : "wait",
  })),
  panel(
    "card",
    {
      card: { name: "atlas", description: "d", picture: null },
      seed: { name: "atlas", description: "d", picture: true },
    },
    cardRead,
  ),
  // `updates` and `usage` read no field: one of another panel that does not read is nothing to them.
  panel("usage", { about, run: "r", sha: "a", number: 1, by: "me", card: {} }, () => ({}), [
    "about",
    "run",
    "sha",
    "number",
    "by",
    "card",
  ]),
];

/** The fields of the table that no code reads in a content today: the design's own. */
const NEW = new Set([
  "request.at",
  "control.do",
  "control.folder",
  "control.model",
  "control.effort",
  "control.plan",
  "control.bypass",
  "control.path",
  "work-done.duration",
  "work-done.durationMs",
  "work-done.session",
]);

/** The rows the table alone reads. */
const TABLE_ALONE: ReadonlySet<RowName> = new Set([
  "text",
  "closing",
  "piece",
  "line",
  "line-change",
  "change",
  "outcome",
  "not-run",
  "ended",
  "control-answer",
  "title",
  "settings",
  "work",
  "next",
  "note",
  "state",
  "channel",
  "channel-name",
  "usage",
  "profile",
  "person",
  "sidebar",
  "device",
]);

/** The paths of the fields a shape holds; a codec's own shape is a leaf here. */
const paths = (shape: Shape<unknown>, above: string): string[] => [
  ...Object.entries(shape.fields ?? {}).flatMap(([key, field]) => [
    `${above}.${key}`,
    ...paths(field, `${above}.${key}`),
  ]),
  ...(shape.item ? paths(shape.item, above) : []),
  ...(shape.branches ?? []).flatMap((branch) => paths(branch, above)),
];

const sampled = (value: unknown, above: string): string[] => {
  if (Array.isArray(value)) return value.flatMap((each) => sampled(each, above));
  if (!isObject(value)) return [];
  return Object.entries(value).flatMap(([key, held]) => [
    `${above}.${key}`,
    ...sampled(held, `${above}.${key}`),
  ]);
};

test("every field and subfield of a row that has another reader is in a subject, or is the design's own", () => {
  const held = new Set(SUBJECTS.flatMap((s) => sampled(s.sample, s.row)));
  const all = (Object.keys(TABLE) as RowName[])
    .filter((name) => !TABLE_ALONE.has(name))
    .flatMap((name) => paths(TABLE[name].content, name));
  assert.deepEqual(
    all.filter((path) => !held.has(path) && !NEW.has(path)),
    [],
  );
});

/** A wrong value of each kind: no value, another type, an empty one, an unknown word, one over each limit. */
const WRONG: unknown[] = [
  null,
  true,
  false,
  0,
  -1,
  1.5,
  5,
  1001,
  1_000_000_001,
  LAST_MOMENT + 1,
  2 ** 60,
  -1e300,
  "",
  "x",
  "zzz",
  " a ",
  "a@b",
  "a\nb",
  "a\u200bb",
  // Over each limit of a text, and an even count of hex digits of another length than an id's.
  ...[2, 33, 34, 65, 66, 98, 121, 129, 130, 257, 501, 1025, 2001, 4097].map((length) =>
    "a".repeat(length),
  ),
  "\u{1F600}".repeat(65),
  "AB".repeat(16),
  "AB".repeat(32),
  "AB".repeat(48),
  [],
  [null],
  ["x"],
  {},
  { x: 1 },
];

/** Every value that differs from `value` in one place, with the place: a wrong value, a field left out, a list with a bad entry or many. */
function* changed(value: unknown, at: string): Generator<[string, unknown]> {
  for (const wrong of WRONG) yield [at, wrong];
  if (Array.isArray(value) && value.length > 0) {
    for (const bad of [null, 5, {}]) yield [`${at}+`, [...value, bad]];
    // Over the longest list the table holds.
    yield [`${at}+`, Array.from({ length: 1025 }, () => value[0])];
    for (const [deeper, first] of changed(value[0], `${at}.0`))
      yield [deeper, [first, ...value.slice(1)]];
  } else if (isObject(value))
    for (const [key, held] of Object.entries(value)) {
      const { [key]: _gone, ...rest } = value;
      yield [`${at}.${key}`, rest];
      for (const [deeper, other] of changed(held, `${at}.${key}`))
        yield [deeper, { ...value, [key]: other }];
    }
}

/** Every content of a subject: its sample, and the sample with one of its fields wrong or left out. */
function* contents({ sample, only }: Subject): Generator<[string, Content]> {
  yield ["", sample];
  for (const key of only ?? Object.keys(sample)) {
    const { [key]: held, ...rest } = sample;
    yield [key, rest];
    for (const [at, other] of changed(held, key)) yield [at, { ...sample, [key]: other }];
  }
}

/** A difference that stands: the subject, the changed place (or the vector's name), what its content holds, and why. */
interface Difference {
  readonly subject: RegExp;
  readonly at: RegExp;
  readonly holding?: RegExp;
  readonly why: string;
}

const UNKNOWN_WORD = "design 7: an app skips a word it does not know, and reads the rest";
const UPPERCASE =
  "no writer makes an uppercase id (`toHex`); today's `readHex` lowercases one, and the protocol may not import it";

const DIFFERENCES: Difference[] = [
  {
    subject: /^prompt in a thread$/,
    at: /^start(\.\w+)?$/,
    why: "today's bot reads no `start` of a prompt in a thread, so it runs one whose `start` does not read; the table has one reading wherever the prompt stands",
  },
  {
    subject: /^request: hold$/,
    at: /^request\.other\.channel$/,
    holding: /"channel":"(AB)+"/,
    why: UPPERCASE,
  },
  {
    subject: /^request: question$/,
    at: /^request\.questions\.0\.options(\+|\.0(\.label)?)?$/,
    why: "today's bot reads back the question texts of a request whose options do not read, which no app draws a card to answer",
  },
  { subject: /^request: terminal$/, at: /^request\.state$/, why: UNKNOWN_WORD },
  {
    subject: /^control: update$/,
    at: /^restart$/,
    holding: /"restart":"/,
    why: "design 7: a word unknown to a bot is never skipped in what is addressed to it; today's bot waits",
  },
  {
    subject: /^control: usage$/,
    at: /^(by|card)$/,
    why: "`by`, `card` and the like are refused rather than dropped, as their panels do; the row checks them whatever the panel",
  },
];

interface Found {
  subject: string;
  at: string;
  content: string;
  today: unknown;
  table: unknown;
}

const differs = (s: Subject, at: string, text: string): Found[] => {
  const got = readItem(s.row, text, s.by ?? "app");
  const table = got.is === "read" ? (s.now ?? ((v) => v))(got.value as Content) : undefined;
  const [today, mine] = [lean(s.old(text), s.none), lean(table, s.none)];
  return isDeepStrictEqual(today, mine)
    ? []
    : [{ subject: s.name, at, content: text, today, table: mine }];
};

const used = new Set<Difference>();

/** The differences no entry of `DIFFERENCES` explains, one of each place with its first case. */
const unexplained = (found: Found[]): string[] => {
  const left = new Map<string, string>();
  for (const each of found) {
    const why = DIFFERENCES.find(
      (d) =>
        d.subject.test(each.subject) &&
        d.at.test(each.at) &&
        (d.holding?.test(each.content) ?? true),
    );
    if (why) used.add(why);
    else if (!left.has(`${each.subject} ${each.at}`))
      left.set(
        `${each.subject} ${each.at}`,
        `${each.subject} | ${each.at} | ${each.content.slice(0, 160)} | today ${inspect(each.today, { breakLength: Infinity }).slice(0, 120)} | table ${inspect(each.table, { breakLength: Infinity }).slice(0, 120)}`,
      );
  }
  return [...left.values()];
};

test("each wrong value of each field is kept, dropped or refused as today's reader does", () => {
  const found: Found[] = [];
  for (const s of SUBJECTS) {
    const sample = JSON.stringify(s.sample);
    assert.notEqual(s.old(sample), undefined, `today reads the sample of ${s.name}`);
    for (const [at, content] of contents(s)) found.push(...differs(s, at, JSON.stringify(content)));
  }
  assert.deepEqual(unexplained(found), []);
});

const subject = (name: string): Subject => {
  const found = SUBJECTS.find((s) => s.name === name);
  assert.ok(found, name);
  return found;
};

const shared = <T>(folder: string, file: string): T =>
  JSON.parse(readFileSync(join(import.meta.dirname, folder, `${file}.json`), "utf8")) as T;

interface Fixture {
  name: string;
  content?: Content;
  kind?: number;
}

test("the prompt fixtures of today's readers read the same through the table", () => {
  const found: Found[] = [];
  for (const file of ["prompt-images-content", "prompt-start-content"]) {
    const all = shared<{ cases: Fixture[] }>("content-vectors", file).cases;
    assert.ok(all.length > 0, file);
    // A case of kind 1 is a person's text, which has no reader but the table.
    for (const c of all.filter((each) => each.kind !== 1))
      found.push(...differs(subject("prompt"), `${file}: ${c.name}`, JSON.stringify(c.content)));
  }
  assert.deepEqual(unexplained(found), []);
});

test("every listed difference is met", () => {
  assert.deepEqual(
    DIFFERENCES.filter((d) => !used.has(d)).map((d) => `${d.subject} ${d.at}`),
    [],
  );
});
