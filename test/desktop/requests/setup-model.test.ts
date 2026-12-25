/**
 * What a bot's set-up window shows (the folder field and its list, the pickers and the window's
 * words), and the bot's answer to each of its words as the reading keeps it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { bindForm, FILTER_PROMPT } from "../../../app/pages/requests/setup/model.ts";
import {
  bound,
  CHANNEL_ID,
  devices,
  KNOWN,
  LIST,
  MINI,
  MODELS,
  PICO,
  refusal,
  rig,
  took,
  under,
} from "./setup-rig.ts";

const API = under("work/api");
const FULL = LIST.map(under);
const rows = (w: ReturnType<typeof rig>) => w.view.rows.map((r) => r.path);
const chosen = (w: ReturnType<typeof rig>) =>
  w.view.rows.filter((r) => r.chosen).map((r) => r.path);

// MARK: the bot's answers in the reading

test("the reading keeps the bot's first answer to a word of the channel, by the word's name", async () => {
  const w = rig();
  const answers = () => w.reading.channels.get(CHANNEL_ID)?.answers;
  const text = (name: string) => {
    const body = answers()?.get(name.repeat(16))?.body;
    return body?.is === "text" ? body.markdown : body?.is;
  };
  const ask = (name: number, word: string) =>
    w.deliver({ kind: 2, sender: 1, to: MINI, name, text: { text: word, control: true } });
  const say = (name: number, re: number, answer: object, sender = MINI, kind = 1) =>
    w.deliver({ kind, sender, name, re: [1, re], text: answer });

  ask(0x21, "/bind work/api");
  ask(0x22, "/effort low");
  ask(0x23, "/bypass on");
  assert.equal(answers()?.size, 0);
  say(0x31, 0x21, {}, MINI, 3);
  say(0x32, 0x21, bound(), PICO);
  assert.equal(answers()?.size, 0, "a start is no answer, nor is another bot's line");
  say(0x33, 0x21, bound());
  say(0x34, 0x21, { say: "notice", markdown: "the rest of a long text" });
  assert.equal(text("21"), "Bound.", "the first piece, which holds the fields");
  say(0x35, 0x22, refusal("Not that level."));
  assert.equal(text("22"), "Not that level.", "a refusal");
  say(0x36, 0x23, {}, MINI, 7);
  assert.equal(text("23"), "not-read");
});

test("a line of the bot inside a thread is no answer to a word of the channel", () => {
  const w = rig();
  const answers = () => w.reading.channels.get(CHANNEL_ID)?.answers;
  for (const [name, word] of [
    [0x21, "/bind work/api"],
    [0x22, "/effort low"],
  ] as const) {
    w.deliver({ kind: 2, sender: 1, to: MINI, name, text: { text: word, control: true } });
    const re: [number, number] = [1, name];
    const said = { kind: 1, sender: MINI, re, text: refusal("Not here.") };
    w.deliver({ ...said, name: name + 0x10, thread: re });
    assert.equal(answers()?.has(name.toString(16).repeat(16)), false, word);
    w.deliver({ ...said, name: name + 0x20 });
    assert.equal(answers()?.has(name.toString(16).repeat(16)), true, word);
  }
});

// MARK: the folder

test("the rows are full paths under the root in the bot's order", () => {
  const w = rig();
  assert.equal(w.view.root, "/srv/code");
  assert.deepEqual(rows(w), FULL);
  assert.equal(w.view.folderLine, undefined);
});

test("a row shows its path under the root, the very text the filter reads", () => {
  const w = rig({ root: "/srv/pardner", folders: ["demo", "pardner-workspace", "work/app"] });
  const labels = () => w.view.rows.map((row) => row.label);
  assert.equal(w.view.root, "/srv/pardner");
  assert.deepEqual(labels(), ["demo", "pardner-workspace", "work/app"]);
  assert.deepEqual(
    rows(w),
    ["demo", "pardner-workspace", "work/app"].map((f) => `/srv/pardner/${f}`),
    "a pick still sends the full path",
  );
  for (const text of ["demo", "pardner", "WORK/A", "a"]) {
    w.setup.type(text);
    assert.notDeepEqual(labels(), [], text);
    for (const label of labels())
      assert.ok(label.toUpperCase().includes(text.toUpperCase()), `${label} holds ${text}`);
  }
});

test("a listed folder that is the root itself keeps a row with a name", () => {
  const w = rig({ root: "/srv/code", folders: [""] });
  assert.deepEqual(
    w.view.rows.map((row) => row.label),
    ["/srv/code/"],
  );
});

test("a root that ends in a slash gets no second one", () => {
  assert.deepEqual(rows(rig({ root: "/", folders: ["a", "b/c"] })), ["/a", "/b/c"]);
  assert.deepEqual(rows(rig({ root: "/srv/code/", folders: ["a"] })), [under("a")]);
});

test("typing filters the part under the root without case", () => {
  const w = rig();
  w.setup.type("app");
  assert.deepEqual(rows(w), [under("Apps"), under("apps/web"), under("Work/App")]);
  w.setup.type("WORK/A");
  assert.deepEqual(rows(w), [API, under("Work/App")]);
  w.setup.type("srv");
  assert.deepEqual(rows(w), [], "the root is not part of what is filtered");
  w.setup.type("nothing like it");
  assert.equal(
    w.view.folderLine,
    "No listed folder matches. The path you typed is sent as it is; the bot accepts or refuses it.",
  );
});

test("the filter reads a name composed one way or the other as the same, and every sigma", () => {
  const w = rig({ folders: ["cafe\u0301", "\u039f\u0394\u039f\u03a3x"] });
  w.setup.type("CAF\u00c9");
  assert.deepEqual(rows(w), [under("cafe\u0301")]);
  w.setup.type("\u03bf\u03b4\u03bf\u03c2");
  assert.deepEqual(rows(w), [under("\u039f\u0394\u039f\u03a3x")]);
});

test("a typed path that starts with the root filters on the rest of it", () => {
  const w = rig();
  w.setup.type(under("work/a"));
  assert.deepEqual(rows(w), [API, under("Work/App")]);
  w.setup.type("/srv/code");
  assert.equal(rows(w).length, LIST.length, "the root alone filters nothing");
  w.setup.type("/srv/code/");
  assert.equal(rows(w).length, LIST.length);
  w.setup.type("work/zeta\u00a0");
  assert.deepEqual(rows(w), [under("work/zeta")], "a pasted blank hides no row");
});

test("a listed folder typed as it is filters as it is, its blanks included", () => {
  const w = rig({ folders: ["a ", "a"] });
  w.setup.type(under("a "));
  assert.deepEqual(rows(w), [under("a ")]);
});

test("a click writes the full path into the field and leaves the rows, with the clicked one chosen", () => {
  const w = rig();
  w.setup.pick(API);
  assert.equal(w.view.folder, API);
  assert.equal(w.view.shownSelected, API);
  assert.deepEqual(chosen(w), [API]);
  assert.deepEqual(rows(w), FULL, "the list is not narrowed to the row clicked");
  w.setup.type(`${API}/src`);
  assert.equal(w.view.shownSelected, `${API}/src`, "a path no row holds is the one typed");
  assert.deepEqual(rows(w), []);
  assert.equal(w.view.canSubmit, true, "typed text is accepted as it is, listed or not");
});

test("a click keeps the rows of the filter typed before it, and typing filters again", () => {
  const w = rig();
  w.setup.type("work");
  const filtered = [API, under("Work/App"), under("work/zeta")];
  assert.deepEqual(rows(w), filtered);
  w.setup.pick(under("work/zeta"));
  assert.deepEqual(rows(w), filtered);
  assert.deepEqual(chosen(w), [under("work/zeta")]);
  w.setup.type(under("work/zeta"));
  assert.deepEqual(rows(w), filtered, "the field writing back its text drops no filter");
  w.setup.type("apps");
  assert.deepEqual(rows(w), [under("Apps"), under("apps/web")]);
  assert.deepEqual(chosen(w), []);
});

test("a change window shows every row with the bound folder chosen", () => {
  const w = rig({ bound: [API, "usable", true], mode: "change" });
  w.setup.type(API);
  assert.deepEqual(rows(w), FULL);
  assert.deepEqual(chosen(w), [API]);
  assert.equal(w.view.shownSelected, API);
});

test("a window opened on a folder no row lists still selects it, until the text changes", () => {
  const tool = under("elsewhere/tool");
  const w = rig({ bound: [tool, "usable", true], mode: "change" });
  assert.equal(w.view.shownSelected, tool);
  assert.deepEqual(chosen(w), []);
  assert.equal(
    w.view.canSubmit,
    false,
    "nothing to send while the folder is the one it opened with",
  );
  w.setup.type("work/a");
  assert.equal(w.view.shownSelected, undefined, "text that only filters is no folder");
  w.setup.type(tool);
  assert.equal(w.view.shownSelected, tool);
});

test("the button is on for a folder and off for text that only filters the rows", () => {
  const w = rig();
  w.setup.type("work/a");
  assert.equal(w.view.shownSelected, undefined);
  assert.equal(w.view.canSubmit, false);
  w.setup.pick(API);
  assert.equal(w.view.canSubmit, true);
  w.setup.type("/nowhere/at/all");
  assert.equal(w.view.canSubmit, true);
  w.setup.type("work/a");
  assert.equal(w.view.canSubmit, false);
});

test("a change with filter text is off even with a value picked", () => {
  const w = rig({ bound: [API, "usable", true], defaults: KNOWN, mode: "change" });
  w.setup.choose({ mode: "plan" });
  assert.equal(w.view.canSubmit, true);
  w.setup.type("work/a");
  assert.equal(w.view.canSubmit, false, "a filter is no folder");
  w.setup.type(API);
  assert.equal(w.view.canSubmit, true);
});

test("Selected names what is sent: a listed name /bind would change shows in its bind form", () => {
  const w = rig({ folders: ["a b ", "plain"] });
  w.setup.pick(under("a b "));
  assert.equal(w.view.shownSelected, `${under("a b ")}/`);
  assert.deepEqual(chosen(w), [under("a b ")], "the row is the path as listed");
  w.setup.pick(under("plain"));
  assert.equal(w.view.shownSelected, under("plain"));
});

test("Selected is the listed row or a typed path no row holds", () => {
  const w = rig();
  assert.equal(w.view.shownSelected, undefined);
  w.setup.type("  work/ze");
  assert.equal(w.view.shownSelected, undefined);
  w.setup.type("  /nowhere/at/all  ");
  assert.equal(w.view.shownSelected, "/nowhere/at/all");
  w.setup.type("   ");
  assert.equal(w.view.shownSelected, undefined);
  w.setup.type(API);
  assert.equal(w.view.shownSelected, API, "typed text equal to a listed path is that row");
});

test("with no root there is no list and a free text field", () => {
  const w = rig({ root: null });
  assert.equal(w.view.root, undefined);
  assert.deepEqual(rows(w), []);
  assert.equal(
    w.view.folderLine,
    "The bot has not sent its folders yet. Type the folder as /bind takes it.",
  );
  w.setup.type("/free/text");
  assert.equal(w.view.canSubmit, true);
  assert.equal(
    rig({ folders: [] }).view.folderLine,
    "The bot lists no folder under its root. Type the folder as /bind takes it.",
  );
});

test("/bind's form keeps the blanks and home paths of a listed folder", () => {
  const forms = [
    [" lead", "./ lead"],
    ["trail ", "trail /"],
    [" both ", "./ both /"],
    [" ", "./ /"],
    ["\u3000wide", "./\u3000wide"],
    ["~", "./~"],
    ["~/x", "./~/x"],
    ["work/~", "work/~"],
    ["/srv/code/ok", "/srv/code/ok"],
    ["", ""],
  ];
  for (const [path, form] of forms) assert.equal(bindForm(path as string), form, path);
});

test("the paths are drawn marked, and held and sent as they are", () => {
  const stacked = `e${"\u0301".repeat(31)}`;
  const written = `e${"\u0301".repeat(30)}[U+0301]`;
  const w = rig({ root: `/srv/${stacked}`, folders: ["a\u200bb"] });
  const path = `/srv/${stacked}/a\u200bb`;
  assert.equal(w.view.root, `/srv/${written}`);
  assert.deepEqual(w.view.rows, [{ path, label: "a[U+200B]b", chosen: false }]);
  w.setup.pick(path);
  assert.equal(w.view.folder, path, "the field holds the raw path");
  assert.equal(w.view.sends[0], `/bind ${path}`);
  assert.equal(w.view.shownSelected, `/srv/${written}/a[U+200B]b`);
});

// MARK: a window opened before the channel is read

test("a window opened late fills in what the replay brings, until the person touches the folder", () => {
  const w = rig({ late: true, bound: [API, "usable", true], defaults: KNOWN });
  assert.equal(w.view.folder, "");
  assert.deepEqual(rows(w), []);
  assert.equal(w.view.pickersOff, `${w.view.name} has not reported its models yet.`);
  w.arrive();
  assert.equal(w.view.folder, API);
  assert.deepEqual(w.view.choice, KNOWN);
  assert.deepEqual(chosen(w), [API]);
  assert.equal(w.view.pickersOff, undefined);
});

test("text typed before the channel is read stays, and the folder still counts as the one opened with", () => {
  const w = rig({ late: true, bound: [API, "usable", true], defaults: KNOWN, mode: "change" });
  w.setup.type("work");
  w.arrive();
  assert.equal(w.view.folder, "work");
  w.setup.type(API);
  assert.equal(w.view.canSubmit, false, "it is the folder the bot has: nothing to send");
});

test("once touched, the folder the window opened with stays through a later state", () => {
  const w = rig({ bound: [API, "usable", true], defaults: KNOWN, mode: "change" });
  w.setup.pick(under("work/zeta"));
  w.deliver({
    kind: 8,
    sender: MINI,
    name: 0x71,
    text: { folder: under("work/zeta"), state: "usable", defaults: KNOWN, working: [] },
  });
  assert.equal(w.view.canSubmit, true, "Save still binds what the person picked");
});

// MARK: the pickers

test("the pickers offer the bot's models and the levels of the one chosen", () => {
  const w = rig();
  assert.deepEqual(
    w.view.models,
    MODELS.map(({ value, name }) => ({ value, name })),
  );
  const levels = () => w.view.efforts?.map((o) => o.name);
  w.setup.choose({ model: "haiku" });
  assert.equal(levels(), undefined, "haiku takes no level");
  w.setup.choose({ model: "opus" });
  assert.deepEqual(levels(), ["Default", "low", "high"]);
  w.setup.choose({ effort: "high" });
  assert.deepEqual(w.view.choice, { model: "opus", effort: "high", mode: "normal" });
});

test("the advisor picker offers Off and the bot's models without its default entry; none chosen is Off", () => {
  const w = rig();
  assert.deepEqual(w.view.advisors, [
    { value: "off", name: "Off" },
    { value: "haiku", name: "Haiku" },
    { value: "opus", name: "Opus 5.5" },
  ]);
  assert.equal(w.view.choice.advisor, undefined, "no Default: a channel with no choice runs none");
  w.setup.choose({ advisor: "opus" });
  assert.equal(w.view.choice.advisor, "opus");
  w.setup.choose({ model: "haiku" });
  assert.equal(w.view.choice.advisor, "opus", "another model leaves the advisor as it is");
  w.setup.choose({ advisor: undefined });
  assert.equal(w.view.choice.advisor, undefined);
  const known = rig({ defaults: { ...KNOWN, advisor: "gone" } });
  assert.deepEqual(
    known.view.advisors.map((o) => o.value),
    ["off", "haiku", "opus", "gone"],
    "an advisor the list lacks is shown, never another",
  );
  assert.equal(known.view.choice.advisor, "gone");
});

test("with no models the pickers are off with their reason, and come on when the list arrives", () => {
  const w = rig({ models: false });
  assert.equal(w.view.pickersOff, "mini has not reported its models yet.");
  w.miniProfile(true);
  assert.equal(w.view.pickersOff, undefined);
  w.setup.flip({ bypass: true });
  assert.equal(w.view.choice.mode, "bypass");
});

test("a change waits for the bot's settings before its pickers work", () => {
  const w = rig({ models: false, bound: [API, "usable", true], mode: "change" });
  w.miniProfile(true);
  assert.equal(w.view.pickersOff, "Waiting for mini's settings.");
  w.setup.choose({ model: "haiku" });
  assert.equal(w.view.canSubmit, false, "nothing picked");
  w.deliver({
    kind: 8,
    sender: MINI,
    name: 0x71,
    text: { folder: API, state: "usable", defaults: KNOWN, working: [] },
  });
  assert.equal(w.view.pickersOff, undefined);
  w.setup.choose({ model: "haiku" });
  assert.equal(w.view.canSubmit, true);
  assert.deepEqual(w.sent, []);
});

test("a pick made while a word waits changes nothing, nor does a click on a row", async () => {
  const w = rig();
  w.setup.type(API);
  const { flow } = await w.submit();
  w.setup.flip({ plan: true });
  w.setup.pick(under("work/zeta"));
  assert.equal(w.view.choice.mode, "normal");
  assert.equal(w.view.folder, API);
  await w.answer(0, bound());
  await w.answer(1, took());
  w.setup.stop();
  await flow;
});

// MARK: what the window says

test("the title names the bot and the channel, and a change drops the set-up words", () => {
  const first = rig();
  assert.equal(first.view.title, "Set up mini in #01010101", "a channel with no name");
  first.names("demo");
  assert.equal(first.view.title, "Set up mini in #demo");
  assert.equal(
    first.view.subtitle,
    "First time mini is mentioned here. Choose the folder it works in and how its new threads start. You can change this later in Channel Settings.",
  );
  assert.equal(first.view.button, "Set up and send");
  assert.equal(first.view.note, "Your message to mini is sent once it is set up.");
  assert.equal(first.view.noteOpen, false);
  assert.equal(first.view.place, "on mini's Mac");
  const change = rig({ mode: "change" });
  change.names("demo");
  assert.equal(change.view.title, "mini in #demo");
  assert.equal(change.view.subtitle, undefined);
  assert.equal(change.view.note, "Threads already open keep what they use.");
  assert.equal(change.view.noteOpen, true);
  assert.equal(FILTER_PROMPT, "Filter, or type a full path");
});

test("opened from Channel Settings the window sets the bot up with no message to send", () => {
  const w = rig({ mode: "settings" });
  w.names("demo");
  assert.equal(w.view.title, "Set up mini in #demo");
  assert.equal(w.view.subtitle, "Choose the folder it works in and how its new threads start.");
  assert.equal(w.view.button, "Set up");
  assert.equal(w.view.note, "You can change this later in Channel Settings.");
  assert.equal(w.view.noteOpen, false);
  assert.equal(w.view.pickersOff, undefined, "a bot with no defaults yet takes the pickers");
  w.setup.type(API);
  assert.equal(w.view.canSubmit, true);
  assert.equal(w.view.sends[0], `/bind ${API}`);
  assert.equal(w.view.sends.length, 5, "the folder, the model, the effort and the two switches");
});

test("the advisor's word goes whenever it differs from the defaults the bot said, off included", () => {
  const change = (options: Parameters<typeof rig>[0]) => rig({ mode: "change", ...options });
  const none = change({ bound: [API, "usable", true], defaults: KNOWN });
  assert.deepEqual(none.view.sends, [], "an advisor off in both: no word");
  none.setup.choose({ advisor: "opus" });
  assert.deepEqual(none.view.sends, ["/advisor opus"]);
  assert.equal(none.view.canSubmit, true, "a change of the advisor alone has a word to send");
  const on = change({ bound: [API, "usable", true], defaults: { ...KNOWN, advisor: "opus" } });
  assert.equal(on.view.choice.advisor, "opus", "the window opens on what the bot said");
  assert.deepEqual(on.view.sends, []);
  assert.equal(on.view.canSubmit, false);
  on.setup.choose({ advisor: undefined });
  assert.deepEqual(on.view.sends, ["/advisor off"], "a set-up can turn the advisor off");
  assert.equal(on.view.canSubmit, true);
  on.setup.choose({ advisor: "haiku" });
  assert.deepEqual(on.view.sends, ["/advisor haiku"]);
  on.setup.choose({ advisor: "opus" });
  assert.deepEqual(on.view.sends, [], "back to what the bot said: no word");
  const all = change({ bound: [API, "usable", true], defaults: { ...KNOWN, advisor: "opus" } });
  all.setup.choose({ model: "haiku" });
  all.setup.choose({ advisor: "haiku" });
  all.setup.flip({ plan: true });
  assert.deepEqual(
    all.view.sends,
    ["/model haiku", "/effort default", "/advisor haiku", "/plan on"],
    "in the order of the pickers",
  );
});

test("with no defaults said the advisor's word goes only for a picked model, off being the default", () => {
  const w = rig({ mode: "settings" });
  w.setup.type(API);
  assert.equal(w.view.sends.length, 5, "the bind and the four words, none for the advisor");
  w.setup.choose({ advisor: "haiku" });
  assert.deepEqual(w.view.sends, [
    `/bind ${API}`,
    "/model default",
    "/effort default",
    "/advisor haiku",
    "/bypass off",
    "/plan off",
  ]);
  w.setup.choose({ advisor: undefined });
  assert.equal(w.view.sends.length, 5, "off picked again is the same as none picked");
  assert.ok(!w.view.sends.some((word) => word.startsWith("/advisor")));
});

test("a bot whose folder was removed is said so instead of the first time", () => {
  const w = rig({ bound: [API, "usable", true], removed: API });
  assert.equal(w.view.folder, API, "the window opens on the last folder");
  assert.equal(
    w.view.subtitle,
    "mini's folder in this channel was removed. Choose the folder it works in and how its new threads start. You can change this later in Channel Settings.",
  );
});

test("a bot named by its pairing label is drawn in quotes, its initial taken without them", () => {
  const w = rig({ late: true });
  w.set({ devices: devices("mini-dev") });
  assert.equal(w.view.name, "\u201cmini-dev\u201d");
  assert.equal(w.view.markName, "mini-dev");
});

test("Mode and Bypass move on their own, and each pair has its help line", () => {
  const w = rig();
  assert.deepEqual(w.view.switches, { plan: false, bypass: false });
  assert.equal(
    w.view.modeHelp,
    "The bot uses the permission mode your Claude Code settings give on its Mac. In auto mode, most actions run without asking.",
  );
  w.setup.flip({ plan: true });
  assert.deepEqual(w.view.switches, { plan: true, bypass: false });
  assert.equal(
    w.view.modeHelp,
    "The bot proposes a plan first. Once you approve it, it works in your default mode.",
  );
  w.setup.flip({ bypass: true });
  assert.deepEqual(w.view.switches, { plan: true, bypass: true }, "Bypass leaves Mode as it is");
  assert.equal(w.view.choice.mode, "bypass");
  assert.equal(w.view.choice.plan, true);
  assert.equal(
    w.view.modeHelp,
    "The bot proposes a plan first. Once you approve it, it works without asking.",
  );
  w.setup.flip({ plan: false });
  assert.deepEqual(w.view.switches, { plan: false, bypass: true }, "Mode leaves Bypass as it is");
  assert.equal("plan" in w.view.choice, false);
  assert.equal(w.view.modeHelp, "The bot acts without asking. Use only in folders you trust.");
});

test("the note on what plan allows shows while Plan is picked, with bypass or without", () => {
  const note =
    "While it plans, shell commands can run without asking when auto mode is available, and an edit you approve is written.";
  const w = rig();
  assert.equal(w.view.planNote, undefined);
  w.setup.flip({ plan: true });
  assert.equal(w.view.planNote, note);
  w.setup.flip({ bypass: true });
  assert.equal(w.view.planNote, note);
  w.setup.flip({ plan: false });
  assert.equal(w.view.planNote, undefined);
  assert.equal(rig({ models: false }).view.planNote, undefined, "the pickers say why they are off");
});

test("a change sends the switches' words from what the bot said: every pair of the four states", () => {
  const states = {
    N: { mode: "normal", switches: { plan: false, bypass: false } },
    B: { mode: "bypass", switches: { plan: false, bypass: true } },
    P: { mode: "plan", switches: { plan: true, bypass: false } },
    PB: { mode: "bypass", plan: true, switches: { plan: true, bypass: true } },
  } as const;
  const words: Record<keyof typeof states, Record<keyof typeof states, string[]>> = {
    N: { N: [], B: ["/bypass on"], P: ["/plan on"], PB: ["/plan on", "/bypass on"] },
    B: { N: ["/bypass off"], B: [], P: ["/bypass off", "/plan on"], PB: ["/plan on"] },
    P: { N: ["/plan off"], B: ["/bypass on", "/plan off"], P: [], PB: ["/plan on", "/bypass on"] },
    PB: {
      N: ["/bypass off", "/plan off"],
      B: ["/plan off"],
      P: ["/bypass off", "/plan on"],
      PB: [],
    },
  };
  for (const [from, { switches: _held, ...said }] of Object.entries(states)) {
    for (const [to, { switches }] of Object.entries(states)) {
      const w = rig({
        mode: "change",
        bound: [API, "usable", true],
        defaults: { ...KNOWN, ...said },
      });
      w.setup.flip(switches);
      const expected = words[from as keyof typeof states][to as keyof typeof states];
      assert.deepEqual(w.view.sends, expected, `${from} to ${to}`);
      assert.equal(w.view.canSubmit, expected.length > 0, `${from} to ${to}`);
    }
  }
});
