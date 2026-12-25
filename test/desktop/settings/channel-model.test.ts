/**
 * What the `Channel Settings…` window lists: a card per bot with a folder, read by the product's
 * reading from the bots' answers to `/bind` and their states, and when a card's `Change…` is on. Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  botCards,
  botsToSetUp,
  channelFacts,
  EMPTY_LINE,
  FOOTER,
} from "../../../app/pages/settings/channel-model.ts";
import {
  emptyReading,
  setBotLabels,
  setBotNames,
  setOwn,
  takeProfile,
  takeViews,
} from "../../../app/pages/shared/reading/reading.ts";
import { OPEN_THREADS_NOTE } from "../../../app/pages/shared/reading/session-settings.ts";
import { filled, hexOf, messageView, type ViewOptions } from "../reading/fixtures.ts";
import {
  ALICE,
  bound,
  CHANNEL_ID,
  devices,
  GONE,
  GONE_ID,
  KNOWN,
  MINI,
  MINI_ID,
  MODELS,
  PICO,
  PICO_ID,
  under,
} from "../requests/setup-rig.ts";

/** One thing said in the channel: `from` answers a word of alice's with `answer`. */
type Step = (give: (view: ViewOptions) => void, ref: number) => void;

const word =
  (from: number, text: string, answer: object, control = true): Step =>
  (give, ref) => {
    const said = control ? { text, control: true } : { text };
    give({ kind: 2, sender: ALICE, to: from, name: ref, text: said });
    give({ kind: 1, sender: from, name: ref + 100, re: [ALICE, ref], text: answer });
  };
const bind = (bot: number, folder: string, state = "usable") =>
  word(bot, `/bind ${folder}`, bound(folder, state));
const started = (bot: number, model: string, effort: string, mode: string, advisor?: string) =>
  word(bot, `/model ${model}`, {
    say: "notice",
    markdown: "x",
    defaults: { model, effort, mode, ...(advisor === undefined ? {} : { advisor }) },
  });
const stated =
  (bot: number, folder: string, unbound?: boolean): Step =>
  (give, ref) =>
    give({
      kind: 8,
      sender: bot,
      name: ref + 100,
      text: { folder, state: "usable", defaults: KNOWN, working: [], unbound },
    });

/** The reading of a channel in which the steps were said, in order; mini and pico have profiles of their own. */
function reading(...steps: Step[]) {
  let read = setOwn(
    emptyReading(),
    new Set([hexOf(ALICE, 32)]),
    new Set([MINI_ID, PICO_ID, GONE_ID]),
  );
  for (const [bot, name] of [
    [MINI, "mini"],
    [PICO, "pico"],
  ] as const)
    read = takeProfile(read, {
      do: "profile",
      bot: filled(bot, 32),
      profile: { name, models: MODELS },
    });
  let position = 0;
  steps.forEach((step, at) => {
    step((view) => {
      read = takeViews(read, [messageView({ position: ++position, ...view })]);
    }, at + 1);
  });
  return read;
}

const world = (...steps: Step[]) => ({
  reading: reading(...steps),
  devices: devices(),
  faulted: [] as string[],
});
const cards = (...steps: Step[]) => botCards(world(...steps), CHANNEL_ID);
const first = (...steps: Step[]) => {
  const [card] = cards(...steps);
  assert.ok(card, "a card");
  return card;
};
const A = under("work/api");

test("each bot set up here is a card with its folder and what its new threads start with", () => {
  assert.deepEqual(cards(bind(MINI, A), started(MINI, "opus", "high", "normal")), [
    {
      bot: MINI_ID,
      name: "mini",
      shownName: "mini",
      folder: A,
      inRoot: "api",
      starts: "Opus 5.5 · effort high",
      facts: ["Opus 5.5", "effort high"],
      state: undefined,
      canChange: true,
    },
  ]);
});

test("Starts reads not known yet until the bot has said, Default for default, and a gone model its value", () => {
  assert.equal(first(bind(MINI, A)).starts, "not known yet");
  assert.equal(
    first(bind(MINI, A), started(MINI, "default", "default", "plan")).starts,
    "⏸ plan mode on · Default · effort default",
  );
  assert.equal(
    first(bind(MINI, A), started(MINI, "retired-model", "max", "bypass")).starts,
    "⚡ bypass permissions on · retired-model · effort max",
  );
});

test("Starts names plan with bypass after it as one mode", () => {
  const both = word(MINI, "/plan on", {
    say: "notice",
    markdown: "x",
    defaults: { model: "opus", effort: "high", mode: "bypass", plan: true },
  });
  assert.equal(
    first(bind(MINI, A), both).starts,
    "⏸ plan mode on, then ⚡ bypass permissions on · Opus 5.5 · effort high",
  );
});

test("Starts names the advisor only while one is set, by the bot's name for it or by its value", () => {
  assert.equal(
    first(bind(MINI, A), started(MINI, "opus", "high", "normal", "opus")).starts,
    "Opus 5.5 · advisor Opus 5.5 · effort high",
  );
  assert.equal(
    first(bind(MINI, A), started(MINI, "opus", "high", "normal", "retired-advisor")).starts,
    "Opus 5.5 · advisor retired-advisor · effort high",
  );
  assert.equal(
    first(bind(MINI, A), started(MINI, "opus", "high", "normal")).starts,
    "Opus 5.5 · effort high",
  );
});

test("the name, the folder, the model and the effort are marked, the folder as monospace text", () => {
  const stacked = "\u0301".repeat(32);
  const written = `${"\u0301".repeat(30)}[U+0301][+1 more]`;
  // An effort is read to 32 code points (`defaultsOf`): one letter and 31 marks, one past the stack that is drawn.
  const effort = `e${"\u0301".repeat(31)}`;
  const card = first(
    bind(MINI, `/srv/e${stacked}/a\u200bb\u202ec`),
    started(MINI, `retired${stacked}`, effort, "normal"),
  );
  assert.equal(card.folder, `/srv/e${written}/a[U+200B]b[U+202E]c`);
  assert.equal(card.starts, `retired${written} · effort e${"\u0301".repeat(30)}[U+0301]`);

  const named = world(bind(MINI, A));
  named.reading = takeProfile(named.reading, {
    do: "profile",
    bot: filled(MINI, 32),
    profile: { name: "mi\u202eni", models: [] },
  });
  const [other] = botCards(named, CHANNEL_ID);
  assert.deepEqual([other?.name, other?.shownName], ["mi\u202eni", "mi[U+202E]ni"]);
});

test("each state other than usable has its line and usable has none", () => {
  for (const [state, line] of [
    ["usable", undefined],
    [
      "untrusted",
      "Not trusted in Claude Code: open the folder in Claude Code once and accept the trust prompt",
    ],
    ["missing", "The folder is missing"],
    ["unreadable", "The folder cannot be read"],
  ] as const)
    assert.equal(first(bind(MINI, A, state)).state, line, state);
});

test("two bots are two cards by name, whatever its case, and each has its own folder", () => {
  const list = cards(
    bind(PICO, "/srv/code/web"),
    bind(MINI, A),
    started(PICO, "opus", "low", "plan"),
  );
  assert.deepEqual(
    list.map((card) => [card.name, card.folder, card.starts]),
    [
      ["mini", A, "not known yet"],
      ["pico", "/srv/code/web", "⏸ plan mode on · Opus 5.5 · effort low"],
    ],
  );

  const capital = world(bind(PICO, "/srv/code/web"), bind(MINI, A));
  capital.reading = takeProfile(capital.reading, {
    do: "profile",
    bot: filled(PICO, 32),
    profile: { name: "Zed", models: [] },
  });
  assert.deepEqual(
    botCards(capital, CHANNEL_ID).map((card) => card.name),
    ["mini", "Zed"],
  );

  // Two of one name stand in the order of their ids.
  capital.reading = takeProfile(capital.reading, {
    do: "profile",
    bot: filled(PICO, 32),
    profile: { name: "mini", models: [] },
  });
  assert.deepEqual(
    botCards(capital, CHANNEL_ID).map((card) => card.bot),
    [MINI_ID, PICO_ID],
  );
});

test("a newer answer replaces the older, and a refusal keeps the folder that stays", () => {
  assert.deepEqual(
    cards(bind(MINI, "/srv/code/a"), bind(MINI, "/srv/code/b", "missing")).map((c) => c.folder),
    ["/srv/code/b"],
  );
  const refused = word(
    MINI,
    "/bind /elsewhere",
    bound("/srv/code/a", "usable", false, "Not allowed."),
  );
  assert.deepEqual(
    cards(bind(MINI, "/srv/code/a"), refused).map((c) => c.folder),
    ["/srv/code/a"],
  );
  assert.equal(cards(refused).length, 1, "a refusal that carries a stored folder is a card");
});

test("a bot whose folder was removed keeps its card with No folder, until it is bound again", () => {
  const removed = first(bind(MINI, A), stated(MINI, A, true));
  assert.deepEqual(
    [removed.folder, removed.starts, removed.state],
    [A, "Opus 5.5 · effort high", "No folder"],
  );
  assert.equal(first(bind(MINI, A), stated(MINI, A, true), stated(MINI, A)).state, undefined);
  assert.equal(first(stated(MINI, A, true), bind(MINI, A)).state, undefined, "a later answer");
});

test("a bot that never answered a bind is no card, nor is one an older bot answered", () => {
  const hello = word(MINI, "hello", { say: "notice", markdown: "Hi." }, false);
  assert.deepEqual(cards(hello), []);
  assert.deepEqual(
    cards(hello, bind(PICO, "/srv/code/web")).map((c) => c.name),
    ["pico"],
  );
  assert.deepEqual(cards(word(MINI, `/bind ${A}`, { say: "notice", markdown: "Bound." })), []);
});

test("a channel the page does not hold has no card", () => {
  assert.deepEqual(botCards(world(bind(MINI, A)), hexOf(9, 32)), []);
});

test("Change is on for an active bot of a channel that takes a set-up", () => {
  const two = world(bind(MINI, A), bind(GONE, A), bind(PICO, A));
  const on = (change: Partial<typeof two>) =>
    Object.fromEntries(
      botCards({ ...two, ...change } as typeof two, CHANNEL_ID).map((c) => [c.bot, c.canChange]),
    );
  assert.deepEqual(on({}), { [GONE_ID]: false, [MINI_ID]: true, [PICO_ID]: true });
  const none = { [GONE_ID]: false, [MINI_ID]: false, [PICO_ID]: false };
  assert.deepEqual(on({ faulted: [CHANNEL_ID] }), none, "a faulted channel");
  assert.deepEqual(
    botCards({ ...two, devices: undefined }, CHANNEL_ID).map((c) => c.canChange),
    [false, false, false],
  );
  assert.deepEqual(on({ devices: { ...devices(), rows: [] } }), none, "no device log read");
});

test("the empty state and the footer are Swift's words, and the note on open threads stands apart", () => {
  assert.equal(EMPTY_LINE, "No bot is set up here. Mention one in the channel to set it up.");
  assert.equal(FOOTER, "Mention another bot in the channel to add it.");
  assert.equal(OPEN_THREADS_NOTE, "Threads already open keep what they use.");
});

/** The world with the two bots' profiles carrying a `root`, as a bot of this release's do. */
const ofThisRelease = (...steps: Step[]) => {
  let read = reading(...steps);
  for (const [bot, name] of [
    [MINI, "mini"],
    [PICO, "pico"],
  ] as const)
    read = takeProfile(read, {
      do: "profile",
      bot: filled(bot, 32),
      profile: { name, models: MODELS, root: "/srv/code", folders: [] },
    });
  return { reading: read, devices: devices(), faulted: [] as string[] };
};

test("a channel offers a set-up of each active bot of this release that has no folder in it", () => {
  assert.deepEqual(botsToSetUp(ofThisRelease(), CHANNEL_ID), [
    { bot: MINI_ID, name: "mini", shownName: "mini", canSetUp: true },
    { bot: PICO_ID, name: "pico", shownName: "pico", canSetUp: true },
  ]);
  assert.deepEqual(
    botsToSetUp(ofThisRelease(bind(MINI, A)), CHANNEL_ID).map((offer) => offer.name),
    ["pico"],
    "a bot with a card is changed, not set up",
  );
  assert.deepEqual(botsToSetUp(world(), CHANNEL_ID), [], "an older bot has no root to list");
});

test("the cards and the offers of a channel go by name, numbers as numbers", () => {
  // `mini` comes first by id and by code unit, and second by number.
  const numbered = (from: ReturnType<typeof ofThisRelease>) => ({
    ...from,
    reading: setBotNames(
      from.reading,
      new Map([
        [MINI_ID, "mac10"],
        [PICO_ID, "mac2"],
      ]),
    ),
  });
  assert.deepEqual(
    botCards(numbered(ofThisRelease(bind(MINI, A), bind(PICO, A))), CHANNEL_ID).map(
      (card) => card.name,
    ),
    ["mac2", "mac10"],
  );
  assert.deepEqual(
    botsToSetUp(numbered(ofThisRelease()), CHANNEL_ID).map((offer) => offer.name),
    ["mac2", "mac10"],
  );
});

test("the card of a bot known only by its pairing label draws it in quotes, its initial taken bare", () => {
  const made = world(bind(GONE, A));
  const [card] = botCards(
    { ...made, reading: setBotLabels(made.reading, new Map([[GONE_ID, "old"]])) },
    CHANNEL_ID,
  );
  assert.deepEqual([card?.name, card?.shownName], ["old", "\u201cold\u201d"]);
});

test("a set-up is offered but off while the channel takes none", () => {
  const stuck = { ...ofThisRelease(), faulted: [CHANNEL_ID] };
  assert.deepEqual(
    botsToSetUp(stuck, CHANNEL_ID).map((offer) => offer.canSetUp),
    [false, false],
  );
  const unread = { ...ofThisRelease(), devices: undefined };
  assert.deepEqual(botsToSetUp(unread, CHANNEL_ID), [], "no device list, no active bot known");
});

const facts = (...steps: Step[]) => channelFacts(reading(...steps), CHANNEL_ID);

test("the header says the folder and what new threads start with, the whole folder in the tooltip", () => {
  assert.deepEqual(facts(bind(MINI, A), started(MINI, "opus", "high", "normal", "opus")), {
    text: "api · New threads: Opus 5.5 · advisor Opus 5.5 · effort high",
    title: `mini: ${A} · Opus 5.5 · advisor Opus 5.5 · effort high`,
    lead: "api · New threads:",
    values: ["Opus 5.5", "advisor Opus 5.5", "effort high"],
  });
  assert.equal(facts(bind(MINI, A))?.text, "api · New threads: not known yet");
  assert.deepEqual(facts(bind(MINI, A))?.values, [], "nothing to draw as a value");
});

/** The channel's facts with both bots' profiles carrying `root`, as a bot of this release's do; no `root` is an older bot's. */
const factsUnder = (root: string | undefined, ...steps: Step[]) => {
  let read = reading(...steps);
  for (const [bot, name] of [
    [MINI, "mini"],
    [PICO, "pico"],
  ] as const)
    read = takeProfile(read, {
      do: "profile",
      bot: filled(bot, 32),
      profile: { name, models: MODELS, folders: [], ...(root !== undefined && { root }) },
    });
  return channelFacts(read, CHANNEL_ID);
};

test("the header says the folder's path below the bot's root, with or without a slash on the root", () => {
  const deep = bind(MINI, under("pardner/demo"));
  assert.equal(factsUnder("/srv/code", deep)?.text, "pardner/demo · New threads: not known yet");
  assert.equal(factsUnder("/srv/code/", deep)?.text, "pardner/demo · New threads: not known yet");
  assert.equal(
    factsUnder("/srv/code", bind(MINI, A))?.text,
    "work/api · New threads: not known yet",
  );
  assert.equal(
    factsUnder("/srv/code", bind(MINI, `${under("pardner/demo")}/`))?.text,
    "pardner/demo · New threads: not known yet",
    "a folder with a trailing slash",
  );
  assert.equal(
    factsUnder("/srv/code", deep)?.title,
    `mini: ${under("pardner/demo")} · not known yet`,
    "the tooltip keeps the whole path",
  );
});

test("the header says the folder's last part when the root is the folder, not above it or not known", () => {
  assert.equal(
    factsUnder("/srv/code", bind(MINI, "/srv/code"))?.text,
    "code · New threads: not known yet",
  );
  assert.equal(
    factsUnder("/srv/code/", bind(MINI, "/srv/code/"))?.text,
    "code · New threads: not known yet",
  );
  assert.equal(
    factsUnder("/srv/code", bind(MINI, "/srv/code2/demo"))?.text,
    "demo · New threads: not known yet",
    "a root is whole segments, not a prefix of text",
  );
  assert.equal(
    factsUnder("/srv/code", bind(MINI, "/opt/other/demo"))?.text,
    "demo · New threads: not known yet",
  );
  assert.equal(
    factsUnder("/srv/code", bind(MINI, "/srv"))?.text,
    "srv · New threads: not known yet",
  );
  assert.equal(
    factsUnder(undefined, bind(MINI, under("pardner/demo")))?.text,
    "demo · New threads: not known yet",
    "an older bot tells no root",
  );
  assert.equal(
    factsUnder("/", bind(MINI, "/srv/demo"))?.text,
    "srv/demo · New threads: not known yet",
  );
  assert.equal(factsUnder("/", bind(MINI, "/"))?.text, "/ · New threads: not known yet");
});

test("bots with the same folder and values still give one line below the root, and two folders of one name apart give their count", () => {
  const alike = factsUnder("/srv/code", bind(MINI, A), bind(PICO, A));
  assert.equal(alike?.text, "work/api · New threads: not known yet");
  assert.equal(
    factsUnder("/srv/code", bind(MINI, under("one/api")), bind(PICO, under("two/api")))?.text,
    "2 bots",
  );
});

test("bots with different roots that read one folder differently give their count", () => {
  const folder = "/srv/code/work/api";
  let read = reading(bind(MINI, folder), bind(PICO, folder));
  for (const [bot, name, root] of [
    [MINI, "mini", "/srv/code"],
    [PICO, "pico", "/srv/code/work"],
  ] as const)
    read = takeProfile(read, {
      do: "profile",
      bot: filled(bot, 32),
      profile: { name, models: MODELS, folders: [], root },
    });
  const apart = channelFacts(read, CHANNEL_ID);
  assert.equal(apart?.text, "2 bots");
  assert.equal(apart?.title, `mini: ${folder} · not known yet\npico: ${folder} · not known yet`);
});

test("the header says nothing while no bot has a folder in the channel", () => {
  assert.equal(facts(), undefined);
  assert.equal(channelFacts(reading(bind(MINI, A)), hexOf(9, 32)), undefined);
});

test("two bots that start alike give one line, and bots that differ give their count and each line in the tooltip", () => {
  const alike = facts(
    bind(MINI, A),
    bind(PICO, A),
    started(MINI, "opus", "low", "plan"),
    started(PICO, "opus", "low", "plan"),
  );
  assert.equal(alike?.text, "api · New threads: ⏸ plan mode on · Opus 5.5 · effort low");
  const apart = facts(
    bind(MINI, A),
    bind(PICO, "/srv/code/web"),
    started(PICO, "opus", "low", "plan"),
  );
  assert.equal(apart?.text, "2 bots");
  assert.equal(
    apart?.title,
    `mini: ${A} · not known yet\npico: /srv/code/web · ⏸ plan mode on · Opus 5.5 · effort low`,
  );
});

test("the header leaves out a bot with no folder or one it cannot use, and tells two folders of one name apart", () => {
  assert.equal(facts(bind(MINI, A), stated(MINI, A, true))?.text, undefined);
  assert.equal(facts(bind(MINI, A, "missing")), undefined);
  assert.equal(
    facts(bind(MINI, A, "untrusted"), bind(PICO, A))?.text,
    "api · New threads: not known yet",
  );
  assert.equal(facts(bind(MINI, A), bind(PICO, under("other/api")))?.text, "2 bots");
});
