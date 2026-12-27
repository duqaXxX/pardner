/**
 * The contract of `app/host-interface.ts` (design 3.5): the tables hold together, and every
 * request's shape accepts what a page may send and refuses each way it can be wrong. The wrong
 * shapes are made from the good ones, so that a shape that stops checking a field fails here: at
 * every node of a good argument the value is replaced by what no shape takes, an unknown key is
 * added, and a key is removed.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";
import {
  bindingOf,
  type Channel,
  EVENT_METHODS,
  EVENT_STATE,
  FIT,
  type Found,
  MAX_BOT_AVATAR,
  MAX_DRAFT,
  MAX_FILE,
  MAX_FILES,
  MAX_PICTURE,
  MAX_PICTURE_SOURCE,
  MAX_THUMBNAIL,
  type Phase,
  REQUESTS,
  senderMayCall,
  setupOf,
  WINDOWS,
  type WindowKind,
} from "../../app/host-interface.ts";
import type { FoundEffect } from "../../src/protocol/index.ts";
import {
  ABOUT,
  at,
  BOUND,
  COMPOSER_PLACE,
  changed,
  DONE,
  FILE,
  FILE_OPEN,
  FORM,
  GOOD,
  HELD,
  ID,
  NOTE,
  NOTICE,
  OTHER,
  OWN,
  PANEL,
  PANEL_FIELDS,
  paths,
  REF,
  SECTION,
  THREAD,
  wrongShapes,
} from "./good-arguments.ts";

test("every request has a good argument here, or takes none", () => {
  const none = Object.entries(REQUESTS)
    .filter(([, request]) => request.arg === null)
    .map(([channel]) => channel);
  const taking = Object.keys(REQUESTS).filter((channel) => !none.includes(channel));
  assert.deepEqual(Object.keys(GOOD).sort(), taking.sort());
  for (const channel of Object.keys(GOOD)) assert.ok(GOOD[channel]?.length, channel);
});

test("each request's shape takes its good arguments", () => {
  for (const [channel, goods] of Object.entries(GOOD)) {
    const shape = REQUESTS[channel as keyof typeof REQUESTS].arg;
    for (const good of goods) assert.equal(shape?.is(good), true, `${channel}: ${inspect(good)}`);
  }
});

test("each request's shape refuses a wrong value at every node of its good arguments", () => {
  let tried = 0;
  for (const [channel, goods] of Object.entries(GOOD)) {
    const shape = REQUESTS[channel as keyof typeof REQUESTS].arg;
    for (const good of goods) {
      for (const { where, bad } of wrongShapes(good, channel)) {
        assert.equal(shape?.is(bad), false, `${channel} at ${where}: ${inspect(bad)}`);
        tried++;
      }
    }
  }
  assert.ok(tried > 2000, `${tried} wrong shapes tried`);
});

test("a key left out is refused when the field is required and takes the same answer as undefined", () => {
  for (const [channel, goods] of Object.entries(GOOD)) {
    const shape = REQUESTS[channel as keyof typeof REQUESTS].arg;
    for (const good of goods) {
      for (const path of paths(good)) {
        const here =
          path.length === 0 ? good : at(good, path.slice(0, -1))[path[path.length - 1] as never];
        if (typeof here !== "object" || here === null || Array.isArray(here)) continue;
        const records = ["answers", "notes", "marks"];
        if (here instanceof Uint8Array || path.some((key) => records.includes(key as string)))
          continue; // records: any key
        for (const key of Object.keys(here)) {
          const left = changed(good, path, (parent, k) => {
            delete (parent[k] as Record<string, unknown>)[key];
          });
          const undef = changed(good, path, (parent, k) => {
            (parent[k] as Record<string, unknown>)[key] = undefined;
          });
          assert.equal(shape?.is(left), shape?.is(undef), `${channel} at ${path.join(".")}.${key}`);
        }
      }
    }
  }
  // Fields that are required, by name.
  const set = REQUESTS["pairing:set-up"].arg;
  for (const key of ["address", "relayKey", "secret"]) {
    const { [key]: _, ...rest } = { ...(GOOD["pairing:set-up"]?.[0] as object) } as Record<
      string,
      unknown
    >;
    assert.equal(set.is(rest), false, key);
  }
  assert.equal(REQUESTS["channels:send"].arg.is({}), false);
  assert.equal(REQUESTS["window:open"].arg.is({ content: { kind: "settings" } }), true);
});

test("a prompt's images are a list of names, in the order of the row; a text to people takes the same list; the first form's `at` is refused", () => {
  const send = REQUESTS["channels:send"].arg;
  const message = (over: object) => ({
    message: { is: "text", channel: ID, text: "x", files: [], ...over },
  });
  const prompt = (over: object) => message({ is: "prompt", bot: ID, ...over });
  for (const make of [message, prompt]) {
    assert.equal(send.is(make({ images: [{ name: "b.png" }, { name: "a.png" }] })), true, "names");
    assert.equal(send.is(make({ images: [] })), true, "empty");
    assert.equal(send.is(make({})), true, "none");
    assert.equal(send.is(make({ images: [{ at: 1, name: "a.png" }] })), false, "an at");
    assert.equal(
      send.is(make({ images: [{ name: "a.png" }, { at: 2, name: "b.png" }] })),
      false,
      "an at in a list",
    );
    assert.equal(send.is(make({ images: [{ name: "" }] })), false, "no name");
    assert.equal(send.is(make({ images: [{ name: "a", sha256: "x" }] })), false, "a digest");
    assert.equal(send.is(make({ images: new Array(257).fill({ name: "a" }) })), false, "257");
    assert.equal(send.is(make({ images: new Array(256).fill({ name: "a" }) })), true, "256");
  }
});

test("a limit is a limit: one past it is refused, and the limit itself is not", () => {
  const send = REQUESTS["channels:send"].arg;
  const text = (n: number) => ({
    message: { is: "text", channel: ID, text: "x".repeat(n), files: [] },
  });
  assert.equal(send.is(text(1_048_576)), true);
  assert.equal(send.is(text(1_048_577)), false);
  const file = (n: number) => ({
    message: { is: "text", channel: ID, text: "", files: [{ ...FILE, bytes: new Uint8Array(n) }] },
  });
  assert.equal(send.is(file((100 << 20) - 16)), true);
  assert.equal(send.is(file((100 << 20) - 15)), false);
  assert.equal(REQUESTS["dialog:save"].arg.is({ name: "", bytes: new Uint8Array(0) }), false);
  assert.equal(REQUESTS["link:open"].arg.is({ url: "" }), false);
  assert.equal(REQUESTS["link:open"].arg.is({ url: `https://a/${"x".repeat(2048)}` }), false);
  // `FIT` is what a page keeps its window's height within, so that none it sends is refused.
  assert.deepEqual(FIT, { least: 100, most: 4000 });
  for (const height of [FIT.least, FIT.most])
    assert.equal(REQUESTS["window:fit"].arg.is({ height }), true, `${height}`);
  for (const height of [FIT.least - 1, FIT.most + 1])
    assert.equal(REQUESTS["window:fit"].arg.is({ height }), false, `${height}`);
  // A search's run is the page's `Date.now()` and up: the largest integer a number holds exactly, and no more.
  for (const run of [0, Date.now(), Number.MAX_SAFE_INTEGER]) {
    assert.equal(REQUESTS["search:open"].arg.is({ run, positions: [] }), true, `${run}`);
    assert.equal(REQUESTS["search:stop"].arg.is({ run }), true, `${run}`);
  }
  for (const run of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(REQUESTS["search:open"].arg.is({ run, positions: [] }), false, `${run}`);
    assert.equal(REQUESTS["search:stop"].arg.is({ run }), false, `${run}`);
  }
  // A bot's avatar has a limit of its own, above a person's picture (P9 design 4.1).
  const note = (n: number) => ({ bot: ID, avatar: new Uint8Array(n) });
  assert.equal(REQUESTS["bots:set-note"].arg.is(note(MAX_BOT_AVATAR)), true);
  assert.equal(REQUESTS["bots:set-note"].arg.is(note(MAX_BOT_AVATAR + 1)), false);
  const picture = (n: number) => ({ picture: new Uint8Array(n) });
  assert.equal(REQUESTS["profile:set"].arg.is(picture(65_536)), true);
  assert.equal(REQUESTS["profile:set"].arg.is(picture(65_537)), false);
  const convert = (n: number) => ({ bytes: new Uint8Array(n) });
  assert.equal(REQUESTS["picture:convert"].arg.is(convert(MAX_PICTURE_SOURCE)), true);
  assert.equal(REQUESTS["picture:convert"].arg.is(convert(MAX_PICTURE_SOURCE + 1)), false);
  assert.deepEqual([MAX_BOT_AVATAR, MAX_PICTURE_SOURCE], [300_000, 32_000_000]);
  // A bot id is 32 bytes: an id of 31 or 33 is no id, and nor is an uppercase one.
  for (const bad of [ID.slice(2), `${ID}00`, ID.toUpperCase()])
    assert.equal(REQUESTS["channels:alone"].arg.is({ channel: bad }), false, bad);
});

test("a notification's ids have the Swift app's form, with a lowercase uuid, so that the main process reads a press's channel and thread off them", () => {
  const show = REQUESTS["notify:show"].arg;
  const remove = REQUESTS["notify:remove"].arg;
  const notice = { id: NOTICE, group: THREAD, title: "", subtitle: "", body: "" };
  const ended = DONE.replace("done/", "checks/");
  for (const good of [NOTICE, DONE, ended])
    assert.equal(show.is({ ...notice, id: good }), true, good);
  const [channel, thread, request] = NOTICE.split("/") as [string, string, string];
  for (const bad of [
    "",
    THREAD,
    `${THREAD}/`,
    `${NOTICE}/x`,
    `${NOTICE}\n`,
    ` ${NOTICE}`,
    `${channel.slice(2)}/${thread}/${request}`,
    `${channel}/${thread.slice(2)}/${request}`,
    `${channel}/${thread}/${request.slice(2)}`,
    NOTICE.toUpperCase(),
    `done/${NOTICE}`,
    `done/${THREAD}`,
    `done/${THREAD}/x`,
    `${DONE}0`,
    `done/${THREAD}/ABCDEF01-0000-4000-8000-000000000000`,
    `checks/${THREAD}`,
    `${ended}0`,
    DONE.replace("done/", "ended/"),
  ]) {
    assert.equal(show.is({ ...notice, id: bad }), false, JSON.stringify(bad));
    assert.equal(remove.is({ ids: [NOTICE, bad] }), false, JSON.stringify(bad));
  }
  for (const bad of ["", channel, NOTICE, DONE])
    assert.equal(show.is({ ...notice, group: bad }), false, JSON.stringify(bad));
  // A notification has no buttons, so a page cannot ask for one.
  for (const buttons of ["permission", "shell", "hold"])
    assert.equal(show.is({ ...notice, buttons }), false, buttons);
});

test("the panel's messages have limits: one past each is refused, and the limit itself is not", () => {
  const show = REQUESTS["notify:show"].arg;
  const notice = { id: NOTICE, group: THREAD, title: "", subtitle: "", body: "" };
  for (const field of ["title", "subtitle", "body"]) {
    assert.equal(show.is({ ...notice, [field]: "x".repeat(1_048_576) }), true, field);
    assert.equal(show.is({ ...notice, [field]: "x".repeat(1_048_577) }), false, field);
  }
  const remove = REQUESTS["notify:remove"].arg;
  assert.equal(remove.is({ ids: [] }), true);
  assert.equal(remove.is({ ids: Array(4096).fill(NOTICE) }), true);
  assert.equal(remove.is({ ids: Array(4097).fill(NOTICE) }), false);
  const state = REQUESTS["panel:state"].arg;
  const panel = { face: "idle", waiting: 0, canCreate: false };
  for (const face of ["offline", "idle", "running", "working", "waiting"])
    assert.equal(state.is({ ...panel, face }), true, face);
  assert.equal(state.is({ ...panel, face: "busy" }), false);
  assert.equal(state.is({ ...panel, waiting: Number.MAX_SAFE_INTEGER }), true);
  for (const waiting of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1, Number.NaN])
    assert.equal(state.is({ ...panel, waiting }), false, String(waiting));
});

/** A name of `n` emoji: `n` code points and `2 * n` UTF-16 units, as the protocol counts a name. */
const emoji = (n: number) => "\u{1F600}".repeat(n);

test("a name is counted in code points where the protocol counts them: 64 emoji fit, 65 do not", () => {
  const set = REQUESTS["channels:set-name"].arg;
  const arrange = REQUESTS["sections:arrange"].arg;
  const profile = REQUESTS["profile:set"].arg;
  for (const [n, fits] of [
    [1, true],
    [33, true],
    [64, true],
    [65, false],
  ] as const) {
    const name = emoji(n);
    assert.equal(set.is({ what: "device", text: name }), fits, `set-name ${n}`);
    for (const act of [
      { is: "new", name },
      { is: "rename", section: SECTION, name },
    ])
      assert.equal(arrange.is({ act }), fits, `arrange ${act.is} ${n}`);
    assert.equal(profile.is({ name }), fits, `profile ${n}`);
    // A first set-up's `name` is the person's name (`personNameFits`, 64 code points). A join's is the
    // device's name in the pairing string, which the protocol limits to 1 to 64 UTF-8 bytes
    // (`src/protocol/pairing-string.ts`): the shape counts code points and the link checks the bytes.
    const setUp = { ...(GOOD["pairing:set-up"]?.[0] as object), name };
    assert.equal(REQUESTS["pairing:set-up"].arg.is(setUp), fits, `set-up ${n}`);
    const join = { ...(GOOD["pairing:join"]?.[0] as object), name };
    assert.equal(REQUESTS["pairing:join"].arg.is(join), fits, `join ${n}`);
    // The check of a typed name and the rename form's current name take the same names.
    assert.equal(REQUESTS["channels:person-name-fits"].arg.is({ name }), fits, `fits ${n}`);
    const rename = { is: "rename", what: "device", current: name };
    assert.equal(REQUESTS["window:open"].arg.is({ content: { kind: "form", form: rename } }), fits);
  }
  // The least length is the shapes' own: a name of none is no name, but the profile's may be empty.
  assert.equal(set.is({ what: "device", text: "" }), false);
  assert.equal(arrange.is({ act: { is: "new", name: "" } }), false);
  assert.equal(arrange.is({ act: { is: "rename", section: SECTION, name: "" } }), false);
  assert.equal(profile.is({ name: "" }), true);
  // Mixed text counts every code point once: 63 letters and one emoji are 64.
  assert.equal(set.is({ what: "device", text: `${"a".repeat(63)}${emoji(1)}` }), true);
  assert.equal(set.is({ what: "device", text: `${"a".repeat(64)}${emoji(1)}` }), false);
  // A lone surrogate is one code point, as in the protocol; which code points a name may hold is the link's.
  assert.equal(set.is({ what: "device", text: `${"a".repeat(63)}\ud800` }), true);
  assert.equal(set.is({ what: "device", text: `${"a".repeat(64)}\ud800` }), false);
  // A name of more than 128 units is refused, whatever it holds.
  assert.equal(set.is({ what: "device", text: "x".repeat(129) }), false);
});

test("a section is named by its own id of 16 bytes, everywhere a section is named, and a channel by 32", () => {
  const arrange = REQUESTS["sections:arrange"].arg;
  const prefs = REQUESTS["prefs:set"].arg;
  const long = ID; // 32 bytes: a channel's id, no section's
  const acts = (id: string, channel: string) =>
    [
      { is: "new", name: "s", channel, parent: id },
      { is: "rename", section: id, name: "s" },
      { is: "move", section: id, parent: id, before: id },
      { is: "remove", section: id },
      { is: "move-channel", channel, section: id, before: channel },
      { is: "panels", channel },
    ] as const;
  for (const act of acts(SECTION, ID)) assert.equal(arrange.is({ act }), true, inspect(act));
  assert.equal(prefs.is({ folded: [SECTION] }), false, "no section's fold is a setting");
  // Section ids that are the wrong size are refused in each field, and so are channel ids of 16 bytes.
  for (const bad of [long, SECTION.slice(2), `${SECTION}00`, SECTION.toUpperCase(), ""]) {
    for (const act of acts(bad, ID).filter((a) => a.is !== "panels"))
      assert.equal(arrange.is({ act }), false, `${bad.length} ${inspect(act)}`);
  }
  for (const act of acts(SECTION, SECTION))
    assert.equal(
      arrange.is({ act }),
      ["rename", "remove", "move"].includes(act.is),
      `a channel field takes no section id: ${inspect(act)}`,
    );
  // Each field alone: a section where a section goes and a channel where one goes.
  const field = (act: object) => arrange.is({ act });
  assert.equal(field({ is: "new", name: "s", parent: SECTION }), true);
  assert.equal(field({ is: "new", name: "s", parent: long }), false);
  assert.equal(field({ is: "move", section: SECTION, parent: SECTION }), true);
  assert.equal(field({ is: "move", section: SECTION, before: long }), false);
  assert.equal(field({ is: "move-channel", channel: ID, section: SECTION }), true);
  assert.equal(field({ is: "move-channel", channel: SECTION, section: SECTION }), false);
  assert.equal(field({ is: "move-channel", channel: ID, before: SECTION }), false);
  // The channel last on screen is a channel's id: 32 bytes of lowercase hex, never a section's.
  assert.equal(prefs.is({ lastChannel: ID }), true);
  for (const bad of [SECTION, `${ID}00`, ID.toUpperCase(), "", 7])
    assert.equal(prefs.is({ lastChannel: bad }), false, `lastChannel ${String(bad).length}`);
});

test("a channel's name is 1 to 80 units where it is a channel's, and 64 code points where it is a person's or a device's", () => {
  const create = REQUESTS["channels:create"].arg;
  const set = REQUESTS["channels:set-name"].arg;
  const alone = REQUESTS["channels:own-alone-named"].arg;
  const open = (form: object) =>
    REQUESTS["window:open"].arg.is({ content: { kind: "form", form } });
  const a = (n: number) => "a".repeat(n);
  for (const [n, fits] of [
    [1, true],
    [64, true],
    [70, true],
    [80, true],
    [81, false],
    [0, false],
  ] as const) {
    assert.equal(create.is({ name: a(n) }), fits, `create ${n}`);
    assert.equal(alone.is({ name: a(n) }), fits, `own-alone-named ${n}`);
    assert.equal(
      set.is({ what: "channel", target: ID, text: a(n) }),
      fits,
      `channel set-name ${n}`,
    );
    assert.equal(set.is({ what: "channel", text: a(n) }), fits, `channel set-name, no target ${n}`);
  }
  // The rename form is opened with the current name: 80 for a channel, 64 code points for a device, any may be absent.
  assert.equal(open({ is: "rename", what: "channel", target: ID, current: a(80) }), true);
  assert.equal(open({ is: "rename", what: "channel", target: ID, current: a(81) }), false);
  assert.equal(open({ is: "rename", what: "channel", target: ID }), true);
  assert.equal(open({ is: "rename", what: "device", current: a(64) }), true);
  assert.equal(open({ is: "rename", what: "device", current: a(65) }), false);
  assert.equal(open({ is: "rename", what: "device", current: emoji(64) }), true);
  assert.equal(open({ is: "rename", what: "device" }), true);
  // A device's name stays at 64 code points in a rename.
  assert.equal(set.is({ what: "device", text: a(80) }), false);
  assert.equal(set.is({ what: "device", text: a(64) }), true);
  // `what` is a word of the two: nothing else names a thing, and each field is checked as its own kind.
  assert.equal(set.is({ what: "section", text: "x" }), false);
  assert.equal(set.is({ what: "channel", text: "x", extra: 1 }), false);
  assert.equal(open({ is: "rename", what: "section", current: "x" }), false);
});

test("a menu entry may be shown off, an item and a submenu alike", () => {
  const menu = REQUESTS["menu:pop"].arg;
  const item = { is: "item", id: "rename", label: "Rename…" };
  for (const enabled of [true, false, undefined]) {
    assert.equal(menu.is({ items: [{ ...item, enabled }] }), true, String(enabled));
    assert.equal(
      menu.is({
        items: [{ is: "submenu", label: "Move", enabled, items: [{ ...item, enabled }] }],
      }),
      true,
      `submenu ${enabled}`,
    );
  }
  for (const enabled of [0, 1, "false", null, [], {}])
    for (const entry of [
      { ...item, enabled },
      { is: "submenu", label: "Move", enabled, items: [item] },
      { is: "submenu", label: "Move", items: [{ ...item, enabled }] },
    ])
      assert.equal(menu.is({ items: [entry] }), false, `${inspect(enabled)} ${entry.is}`);
  // No menu draws a line between its entries.
  assert.equal(menu.is({ items: [{ is: "separator" }] }), false);
  // An item's id is at most 32 units, so a section's id (32) or an index is the bare id of an item.
  assert.equal(menu.is({ items: [{ ...item, id: SECTION }] }), true);
  assert.equal(menu.is({ items: [{ ...item, id: ID }] }), false);
});

test("a menu may name the point where it opens: two whole numbers of the page, both or none", () => {
  const menu = REQUESTS["menu:pop"].arg;
  const items = [{ is: "item", id: "rename", label: "Rename…" }];
  for (const at of [undefined, { x: 0, y: 0 }, { x: 12, y: 340 }, { x: 100_000, y: 100_000 }])
    assert.equal(menu.is({ items, at }), true, inspect(at));
  for (const at of [
    {},
    { x: 1 },
    { y: 1 },
    { x: -1, y: 0 },
    { x: 0, y: -1 },
    { x: 100_001, y: 0 },
    { x: 1.5, y: 2 },
    { x: Number.NaN, y: 0 },
    { x: Number.POSITIVE_INFINITY, y: 0 },
    { x: "1", y: 2 },
    { x: 1, y: 2, z: 3 },
    [1, 2],
    null,
  ])
    assert.equal(menu.is({ items, at }), false, inspect(at));
});

test("a menu may hold one level of submenu: each level has its own limit, a submenu is never empty, and a label is checked inside it", () => {
  const menu = REQUESTS["menu:pop"].arg;
  const item = (n: number) => ({ is: "item", id: `i${n}`, label: `L${n}` });
  const sub = (items: unknown[], label = "Move") => ({ is: "submenu", label, items });
  const many = (n: number) => Array.from({ length: n }, (_, i) => item(i));
  // The top level: the 20 repositories a bot may list, a submenu among the entries counting as one.
  assert.equal(menu.is({ items: many(20) }), true);
  assert.equal(menu.is({ items: many(21) }), false);
  assert.equal(menu.is({ items: [...many(19), sub([item(0)])] }), true);
  assert.equal(menu.is({ items: [...many(20), sub([item(0)])] }), false);
  // A submenu holds 64 sections, "Channels" and "New Section…": 66.
  assert.equal(menu.is({ items: [sub(many(66))] }), true);
  assert.equal(menu.is({ items: [sub(many(67))] }), false);
  assert.equal(menu.is({ items: [sub([])] }), false);
  // A submenu in a submenu is refused, however it is written.
  assert.equal(menu.is({ items: [sub([sub([item(0)])])] }), false);
  assert.equal(menu.is({ items: [sub([item(0), sub([item(1)])])] }), false);
  // An item carries no `items`, and a submenu no `id` or unknown key: a submenu is its label and its entries.
  assert.equal(menu.is({ items: [{ ...item(0), items: [item(1)] }] }), false);
  assert.equal(menu.is({ items: [{ ...sub([item(0)]), id: "x" }] }), false);
  assert.equal(menu.is({ items: [{ ...sub([item(0)]), unknown: true }] }), false);
  // The label rules hold inside: 1 to 80 code points (a label holds a channel name of up to 80 or a
  // section name of up to 64 code points), in the submenu's own title and in an entry.
  assert.equal(menu.is({ items: [sub([{ ...item(0), label: "" }])] }), false);
  assert.equal(menu.is({ items: [sub([{ ...item(0), label: "x".repeat(81) }])] }), false);
  assert.equal(menu.is({ items: [sub([{ ...item(0), label: "x".repeat(80) }])] }), true);
  assert.equal(menu.is({ items: [sub([item(0)], "")] }), false);
  assert.equal(menu.is({ items: [sub([item(0)], "x".repeat(81))] }), false);
  assert.equal(menu.is({ items: [sub([item(0)], "x".repeat(80))] }), true);
  // Code points, not units: a section name of 40 emoji (80 units) is a label, 81 emoji are not,
  // and the top level's item and submenu labels count the same way.
  const emoji = (n: number) => "\u{1F600}".repeat(n);
  assert.equal(menu.is({ items: [sub([{ ...item(0), label: emoji(40) }])] }), true);
  assert.equal(menu.is({ items: [sub([{ ...item(0), label: emoji(80) }])] }), true);
  assert.equal(menu.is({ items: [sub([{ ...item(0), label: emoji(81) }])] }), false);
  assert.equal(menu.is({ items: [sub([item(0)], emoji(80))] }), true);
  assert.equal(menu.is({ items: [sub([item(0)], emoji(81))] }), false);
  assert.equal(menu.is({ items: [{ ...item(0), label: emoji(80) }] }), true);
  assert.equal(menu.is({ items: [{ ...item(0), label: emoji(81) }] }), false);
  assert.equal(menu.is({ items: [{ ...item(0), label: "x".repeat(80) }] }), true);
  assert.equal(menu.is({ items: [{ ...item(0), label: "x".repeat(81) }] }), false);
  assert.equal(menu.is({ items: [sub([{ ...item(0), id: "" }])] }), false);
  assert.equal(menu.is({ items: [sub([{ ...item(0), id: "x".repeat(33) }])] }), false);
  assert.equal(menu.is({ items: [sub([{ is: "other" }])] }), false);
});

test("link:sync is a request to the link with no argument, sent by every kind that hears the live events and by no other", () => {
  assert.equal(REQUESTS["link:sync"].to, "link");
  assert.equal(REQUESTS["link:sync"].as, "sync");
  assert.equal(REQUESTS["link:sync"].arg, null);
  for (const [name, window] of Object.entries(WINDOWS)) {
    const hearsLive = (window.hears as readonly string[]).includes("link:reading");
    assert.equal(
      (window.may as readonly string[]).includes("link:sync"),
      hearsLive,
      `${name} ${hearsLive ? "hears" : "does not hear"} the live events`,
    );
  }
  assert.deepEqual(
    Object.entries(WINDOWS)
      .filter(([, window]) => (window.may as readonly string[]).includes("link:sync"))
      .map(([name]) => name)
      .sort(),
    ["composer", "form", "issue", "main", "menu-panel", "phone", "settings", "thread"],
  );
  // The bound window sends it with no channel or bot to check.
  assert.equal(senderMayCall("issue", OWN, "link:sync", undefined), true);
  assert.equal(senderMayCall("issue", null, "link:sync", undefined), false);
});

/** The link's requests that no page has: the phone's main process asks them (iPhone push design 6 and 11.1). */
const MAIN_ONLY = ["push:register", "push:leave", "push:read"];

test("the tables agree: every name a window lists exists, and nothing is left unsendable or unheard", () => {
  const kinds = Object.keys(WINDOWS) as WindowKind[];
  const requests = new Set(Object.keys(REQUESTS));
  const events = new Set(Object.keys(EVENT_METHODS));
  for (const kind of kinds) {
    const { may, hears } = WINDOWS[kind];
    assert.equal(new Set(may).size, may.length, `${kind} lists a request twice`);
    assert.equal(new Set(hears).size, hears.length, `${kind} lists an event twice`);
    for (const channel of may) assert.ok(requests.has(channel), `${kind}: ${channel}`);
    for (const event of hears) assert.ok(events.has(event), `${kind}: ${event}`);
  }
  for (const channel of requests) {
    assert.equal(
      kinds.some((kind) => (WINDOWS[kind].may as readonly string[]).includes(channel)),
      !MAIN_ONLY.includes(channel),
      `${channel}: sent by a kind of window, unless the main process alone asks it`,
    );
  }
  for (const event of events) {
    assert.ok(
      kinds.some((kind) => (WINDOWS[kind].hears as readonly string[]).includes(event)),
      `${event} is heard by no kind`,
    );
  }
});

test("the events that carry state are marked, the reading, the channels and the announcement are not", () => {
  assert.deepEqual(Object.keys(EVENT_STATE).sort(), Object.keys(EVENT_METHODS).sort());
  assert.deepEqual(
    Object.entries(EVENT_STATE)
      .filter(([, state]) => state)
      .map(([event]) => event)
      .sort(),
    [
      ...["link:devices", "link:gate", "link:light", "link:phase"],
      ...["link:present", "link:relay", "persons:changed", "prefs:changed", "threads:detached"],
      "versions:changed",
    ],
  );
  // Message text is not kept by the main process (design 3.1): the channels' state carries the
  // outbox's waiting messages, so a window opened late pulls the list from the link.
  assert.equal(EVENT_STATE["link:channels"], false);
  assert.equal(EVENT_STATE["link:reading"], false);
  assert.equal(EVENT_STATE["window:content-changed"], false, "an announcement is not a state");
});

test("a window is told its content changed only when its kind takes what it is opened again with, and the thread to show rides in the main window's content", () => {
  // The kinds with a single window, a file's, which takes the new copy, and a thread's, which takes the row a search result names.
  const told = ["main", "settings", "file", "thread"];
  const event = "window:content-changed";
  for (const kind of Object.keys(WINDOWS) as WindowKind[])
    assert.equal(
      (WINDOWS[kind].hears as readonly string[]).includes(event),
      told.includes(kind),
      kind,
    );
  assert.equal(EVENT_METHODS[event], "onContentChanged");
  // The command that used to carry the thread is gone: the main window pulls its target as content.
  assert.equal("shell:open" in EVENT_METHODS, false);
  const open = (content: unknown) => REQUESTS["window:open"].arg.is({ content });
  assert.equal(open({ kind: "main", channel: ID }), true);
  assert.equal(open({ kind: "main", channel: ID, thread: "t".repeat(200) }), true);
  assert.equal(open({ kind: "main", channel: ID, thread: "t".repeat(201) }), false);
  assert.equal(open({ kind: "main" }), false, "a target names a channel");
  assert.equal(open({ kind: "main", channel: ID.slice(2) }), false);
  assert.equal(open({ kind: "main", channel: ID, extra: 1 }), false);
});

test("a window kind has its own origin and folder, and the main window is the one B2 serves", () => {
  const kinds = Object.entries(WINDOWS);
  assert.equal(new Set(kinds.map(([, w]) => w.origin)).size, kinds.length);
  assert.equal(new Set(kinds.map(([, w]) => w.entry)).size, kinds.length);
  for (const [kind, window] of kinds) assert.equal(window.origin, `app://${kind}`);
  assert.deepEqual([WINDOWS.main.origin, WINDOWS.main.entry], ["app://main", "."]);
  for (const [, { size }] of kinds) {
    if ("share" in size) assert.ok(size.share > 0 && size.share <= 1);
    else assert.ok(size.width > 0 && size.height > 0);
  }
});

test("only the main, Settings, thread and thread host windows have a least size, and each opens above it", () => {
  assert.ok((WINDOWS.thread.size as { width: number }).width >= WINDOWS.thread.least.width);
  for (const kind of ["main", "settings"] as const) {
    const { least } = WINDOWS[kind];
    const size = WINDOWS[kind].size as { width: number; height: number }; // a fixed size
    assert.ok(least.width > 0 && least.height > 0, kind);
    assert.ok(size.width >= least.width && size.height >= least.height, kind);
  }
  for (const [kind, window] of Object.entries(WINDOWS))
    assert.equal(
      "least" in window,
      ["main", "settings", "thread", "thread-frame"].includes(kind),
      kind,
    );
});

test("a request and an event never share a method or a channel, and a method is named once", () => {
  const methods = [
    ...Object.values(REQUESTS).map((request) => request.as),
    ...Object.values(EVENT_METHODS),
  ];
  assert.equal(new Set(methods).size, methods.length);
  for (const channel of Object.keys(EVENT_METHODS)) assert.equal(channel in REQUESTS, false);
  for (const method of methods) assert.match(method, /^[a-z][A-Za-z]*$/);
});

test("a bot's card: an edit is the form window's and its settling the main window's, and a card request's fields are checked", () => {
  const edit = { bot: ID, name: "Rosie" };
  for (const kind of Object.keys(WINDOWS) as (keyof typeof WINDOWS)[]) {
    assert.equal(senderMayCall(kind, null, "bots:set-card", edit), kind === "form", kind);
    assert.equal(senderMayCall(kind, null, "bots:card-settled", edit), kind === "main", kind);
  }
  const picture = (n: number) => ({ bot: ID, picture: new Uint8Array(n) });
  for (const channel of ["bots:set-card", "bots:card-settled"] as const) {
    assert.equal(REQUESTS[channel].arg.is(picture(MAX_PICTURE)), true);
    assert.equal(REQUESTS[channel].arg.is(picture(MAX_PICTURE + 1)), false);
    assert.equal(REQUESTS[channel].arg.is({ bot: ID, picture: "remove" }), false);
  }
  const send = (fields: object) =>
    REQUESTS["channels:send"].arg.is({
      message: { is: "prompt", channel: ID, bot: ID, text: "/card", files: [], ...fields },
    });
  assert.equal(send({ card: {} }), true);
  assert.equal(send({ card: { name: null }, seed: {} }), true);
  for (const bad of [
    { card: { picture: false } },
    { card: { name: 1 } },
    { card: { other: "x" } },
    { seed: { name: null } },
    { seed: { picture: new Uint8Array(1) } },
  ])
    assert.equal(send(bad), false, JSON.stringify(bad));
  // A card request is no request of the issue window's or of an agent's view's.
  const message = { is: "prompt", channel: ID, bot: ID, text: "/issue-templates", files: [] };
  const asked = { ...message, panel: "issue-templates", open: true, card: {} };
  assert.equal(senderMayCall("issue", OWN, "channels:send", { message: asked }), false);
});

test("a kind that shows only a value it was given cannot ask the link for anything", () => {
  for (const kind of ["reply", "table"] as const) {
    for (const channel of WINDOWS[kind].may as readonly Channel[]) {
      assert.equal(REQUESTS[channel].to === "link", false, `${kind}: ${channel}`);
    }
  }
});

test("a window opened with a channel and a bot is bound to them", () => {
  const issue = GOOD["window:open"]?.find(
    (arg) => (arg as { content: { kind: string } }).content.kind === "issue",
  ) as { content: never };
  // The issue form's subject rides in `about`, as the content gives it.
  assert.deepEqual(bindingOf(issue.content), { ...OWN, about: ABOUT });
  assert.deepEqual(bindingOf({ kind: "issue", channel: OTHER, bot: ID, about: { channel: ID } }), {
    channel: OTHER,
    bot: ID,
    about: { channel: ID },
  });
  // A file's window sends nothing that names a channel: it is held to its rights alone.
  for (const arg of FILE_OPEN) assert.equal(bindingOf(arg.content as never), null);
  for (const arg of GOOD["window:open"] ?? []) {
    const { content } = arg as { content: Parameters<typeof bindingOf>[0] };
    // A set-up's and a channel's settings form are bound too (`requests/setup-window.test.ts`).
    const bound =
      content.kind === "form" && ["setup", "settings", "start"].includes(content.form.is);
    if (!BOUND.includes(content.kind as never) && !bound)
      assert.equal(bindingOf(content), null, content.kind);
  }
});

test("an issue window sends only a prompt to its own channel and bot", () => {
  for (const kind of BOUND) {
    const prompt = (channel: string, bot: string) => ({
      message: { ...FORM[kind], channel, bot },
    });
    assert.equal(senderMayCall(kind, OWN, "channels:send", prompt(ID, ID)), true, kind);
    assert.equal(senderMayCall(kind, OWN, "channels:send", prompt(OTHER, ID)), false, kind);
    assert.equal(senderMayCall(kind, OWN, "channels:send", prompt(ID, OTHER)), false, kind);
    // A channel's id in the bot's field, and the bot's in the channel's, are no match either.
    const apart = { channel: ID, bot: OTHER };
    assert.equal(senderMayCall(kind, apart, "channels:send", prompt(ID, OTHER)), true, kind);
    assert.equal(senderMayCall(kind, apart, "channels:send", prompt(OTHER, ID)), false, kind);
    // Without an `about` of its own, a window names no subject: the request carries none.
    const about = (channel: string) => ({
      message: { ...prompt(ID, ID).message, panel: PANEL[kind], about: { channel } },
    });
    assert.equal(senderMayCall(kind, OWN, "channels:send", about(ID)), false, kind);
    assert.equal(senderMayCall(kind, OWN, "channels:send", about(OTHER)), false, kind);
    // Nothing but a prompt: a text, and a bot's request answered (a shell run, a permission).
    for (const message of [
      { is: "text", channel: ID, text: "t", files: [] },
      { is: "reply", channel: ID, request: REF, answer: { type: "shell", run: true } },
      { is: "reply", channel: ID, request: REF, answer: { type: "permission", allow: true } },
    ])
      assert.equal(
        senderMayCall(kind, OWN, "channels:send", { message }),
        false,
        `${kind} ${message.is}`,
      );
    // A request that carries a channel is for the bound channel alone.
    const del = (channel: string) => ({ channel, targets: [REF] });
    assert.equal(senderMayCall(kind, OWN, "channels:delete-messages", del(ID)), true, kind);
    assert.equal(senderMayCall(kind, OWN, "channels:delete-messages", del(OTHER)), false, kind);
    // No binding at all (the window was not opened by `window:open`): refused, whatever it asks.
    assert.equal(senderMayCall(kind, null, "channels:send", prompt(ID, ID)), false, kind);
    assert.equal(senderMayCall(kind, null, "window:close", undefined), false, kind);
  }
});

test("a request of a bound kind that carries a channel or a bot id is checked, whatever its name", () => {
  // Every request a bound kind may send, with every good argument: no id under a key the rule does
  // not read, so that a request added with an id under a new key name fails here, not in the router.
  const read = new Set(["channel", "bot"]);
  const other = new Set(["blob", "device"]); // not a channel or a bot
  const leaves = (value: unknown, key = ""): [string, unknown][] =>
    value instanceof Uint8Array || typeof value !== "object" || value === null
      ? [[key, value]]
      : Object.entries(value).flatMap(([k, v]) => leaves(v, Array.isArray(value) ? key : k));
  const away = { channel: OTHER, bot: OTHER };
  let tried = 0;
  for (const kind of BOUND) {
    for (const channel of WINDOWS[kind].may) {
      for (const good of GOOD[channel] ?? []) {
        const ids = leaves(good).filter(([, v]) => v === ID);
        for (const [key] of ids) assert.ok(read.has(key) || other.has(key), `${channel}: ${key}`);
        if (ids.some(([key]) => read.has(key))) {
          assert.equal(senderMayCall(kind, away, channel, good), false, `${kind} ${channel}`);
          tried++;
        }
      }
    }
  }
  assert.ok(tried >= 6, `${tried} requests tried`);
  // The kinds with no binding are not held to one: only their own list of requests applies.
  assert.equal(senderMayCall("main", null, "channels:alone", { channel: OTHER }), true);
  assert.equal(senderMayCall("main", away, "channels:alone", { channel: ID }), true);
  assert.equal(senderMayCall("main", null, "window:fit", { height: 300 }), false);
  assert.equal(senderMayCall("reply", null, "channels:alone", { channel: ID }), false);
});

test("the recovery key is not in any event: the window that shows it asks for it", () => {
  assert.equal(REQUESTS["pairing:recovery-key"].to, "link");
  assert.equal(REQUESTS["pairing:recovery-key"].arg, null);
  const kinds = Object.keys(WINDOWS) as WindowKind[];
  assert.deepEqual(
    kinds.filter((kind) =>
      (WINDOWS[kind].may as readonly string[]).includes("pairing:recovery-key"),
    ),
    ["main"],
  );
  // `link:phase` goes to the windows that show the pairing screens alone, the Mac's and the phone's;
  // the menu panel hears only whether the app is ready.
  assert.deepEqual(
    kinds.filter((kind) => (WINDOWS[kind].hears as readonly string[]).includes("link:phase")),
    ["main", "phone"],
  );
  assert.deepEqual(
    kinds.filter((kind) => (WINDOWS[kind].hears as readonly string[]).includes("link:gate")),
    ["menu-panel"],
  );
  assert.equal(EVENT_METHODS["link:gate"], "onGate");
  assert.equal("clipboard:read" in REQUESTS, false, "a paste event carries the clipboard");
});

test("an answer to a question takes no own __proto__ key and no key past the limit", () => {
  const send = REQUESTS["channels:send"].arg;
  const reply = (notes: unknown) => ({
    message: {
      is: "reply",
      channel: ID,
      request: REF,
      answer: { type: "question", notes },
    },
  });
  assert.equal(send.is(reply({ q: "n" })), true);
  assert.equal(send.is(reply(JSON.parse('{"__proto__":"n"}'))), false);
  assert.equal(send.is(reply({ [`q${"q".repeat(4096)}`]: "" })), false);
});

test("the sheet phase holds no key: the type refuses one", () => {
  // @ts-expect-error `secret` is no field of the phase: it would reach every window that hears it
  const sheet: Phase = { is: "sheet", context: "c", secret: new Uint8Array(1) };
  assert.equal(sheet.is, "sheet");
});

// A daemon word in a prompt runs with no confirmation (`/bypass on` makes every tool run without
// asking, and at a channel's top it is the channel's stored default): the bound page sends the one
// form of text its window sends, and nothing else.
test("an issue window sends only the text its page needs, with no thread", () => {
  const send = (over: Record<string, unknown>) => {
    const arg = { message: { ...FORM.issue, ...over } };
    assert.equal(REQUESTS["channels:send"].arg.is(arg), true, `shape: ${JSON.stringify(over)}`);
    return senderMayCall("issue", OWN, "channels:send", arg);
  };
  assert.equal(send({}), true);
  const words = ["/bypass on", "/bind", "/rewind", "!ls", "/plan", "/open a", "hello", ""];
  for (const thread of [undefined, REF])
    for (const text of words)
      for (const panel of [undefined, PANEL.issue])
        assert.equal(send({ text, thread, panel }), false, `${text} ${!!thread}`);
  for (const text of [" /bypass on", "\n/bypass on", "\t!ls", "/bypass on\n", "/issue\n/bypass on"])
    assert.equal(send({ text }), false, JSON.stringify(text));
  assert.equal(send({ control: true }), false, "control");
  assert.equal(send({ open: false }), false, "open false");
  assert.equal(send({ open: undefined }), false, "open absent");
  assert.equal(send({ files: [FILE] }), false, "files");
  assert.equal(send({ images: [{ name: "a" }] }), false, "images");
  assert.equal(send({ panel: "files" }), false, "another panel");
  // The shape refuses an unknown `is`; the sender rule holds without it all the same.
  const unknown = { message: { ...FORM.issue, is: "unknown" } };
  assert.equal(senderMayCall("issue", OWN, "channels:send", unknown), false, "unknown is");
  // The issue window asks for the issue, or for its templates, with the panel of the same name and no thread.
  assert.equal(send({ text: "/issue-templates", panel: "issue-templates" }), true);
  assert.equal(send({ text: "/issue-templates", panel: "issue" }), false);
  assert.equal(send({ text: "/issue", panel: "issue-templates" }), false);
  assert.equal(send({ text: "/issue extra" }), false);
  assert.equal(send({ thread: REF }), false);
  assert.equal(send({ panel: undefined }), false);
});

// The issue window sends to the Panels channel (its `content.channel`) and names the channel the
// issue is for in `about`: the subject is not the bound channel.
test("an issue window names the subject it was opened with, and no other", () => {
  const PANELS = ID;
  const SUBJECT = OTHER;
  const bound = (about: { channel: string; thread?: string }) =>
    bindingOf({ kind: "issue", channel: PANELS, bot: ID, about });
  const send = (binding: ReturnType<typeof bound>, about: unknown, over = {}) => {
    const arg = { message: { ...FORM.issue, about, ...over } };
    assert.equal(REQUESTS["channels:send"].arg.is(arg), true, `shape: ${JSON.stringify(about)}`);
    return senderMayCall("issue", binding, "channels:send", arg);
  };
  const listed = { channel: SUBJECT, thread: "t" };
  assert.equal(send(bound(listed), listed), true);
  assert.equal(send(bound({ channel: SUBJECT }), { channel: SUBJECT }), true, "no thread");
  assert.equal(send(bound(listed), undefined), true, "no subject named");
  // Another channel, another thread, a thread added or dropped, or the bound channel itself.
  assert.equal(send(bound(listed), { channel: PANELS, thread: "t" }), false, "bound channel");
  assert.equal(send(bound(listed), { channel: ID.replace(/a/g, "e"), thread: "t" }), false);
  assert.equal(send(bound(listed), { channel: SUBJECT, thread: "u" }), false, "other thread");
  assert.equal(send(bound(listed), { channel: SUBJECT }), false, "thread dropped");
  assert.equal(send(bound({ channel: SUBJECT }), listed), false, "thread added");
  // Another subfolder's repository, one added or one dropped.
  const api = { channel: SUBJECT, repository: "api" };
  const of = (about: { channel: string; repository?: string }) => bound(about);
  assert.equal(send(of(api), api), true);
  assert.equal(send(of(api), { channel: SUBJECT, repository: "web" }), false, "other repository");
  assert.equal(send(of(api), { channel: SUBJECT }), false, "repository dropped");
  assert.equal(send(of({ channel: SUBJECT }), api), false, "repository added");
  // The channel and the bot of the request stay the bound ones.
  assert.equal(send(bound(listed), listed, { channel: SUBJECT }), false, "subject as channel");
  assert.equal(send(bound(listed), listed, { bot: SUBJECT }), false, "other bot");
});

test("an issue window may fetch and delete what it asked in its own channel, and acknowledge nothing", () => {
  assert.deepEqual([...WINDOWS.issue.may].sort(), [
    "channels:alone",
    "channels:delete-messages",
    "channels:send",
    "files:fetch",
    "link:open",
    "link:sync",
    "prefs:get",
    "window:close",
    "window:content",
    "window:fit",
  ]);
  const asks: [
    channel: "channels:alone" | "channels:delete-messages" | "files:fetch",
    rest: object,
  ][] = [
    ["channels:alone", {}],
    ["channels:delete-messages", { targets: [REF] }],
    ["files:fetch", { blob: ID }],
  ];
  for (const [channel, rest] of asks) {
    assert.equal(senderMayCall("issue", OWN, channel, { channel: ID, ...rest }), true, channel);
    assert.equal(senderMayCall("issue", OWN, channel, { channel: OTHER, ...rest }), false, channel);
    assert.equal(senderMayCall("issue", null, channel, { channel: ID, ...rest }), false, channel);
  }
});

test("a file window is handed its bytes: it takes them, saves them and asks the system, and nothing of the link", () => {
  assert.deepEqual([...WINDOWS.file.may].sort(), [
    "clipboard:write",
    "dialog:save",
    "file:preview",
    "file:preview-close",
    "link:open",
    "prefs:get",
    "window:close",
    "window:content",
    "window:held",
  ]);
  assert.deepEqual([...WINDOWS.file.hears], ["window:content-changed", "prefs:changed"]);
  for (const channel of WINDOWS.file.may) assert.equal(REQUESTS[channel].to, "main", channel);
});

test("Quick Look is asked by the main, file and thread windows alone, with a name and bytes", () => {
  const preview = REQUESTS["file:preview"];
  assert.deepEqual([preview.to, preview.as], ["main", "previewFile"]);
  assert.deepEqual(
    [REQUESTS["file:preview-close"].to, REQUESTS["file:preview-close"].as],
    ["main", "closePreview"],
  );
  assert.equal(REQUESTS["file:preview-close"].arg, null);
  const shape = preview.arg;
  assert.equal(shape.is({ name: "a".repeat(4096), bytes: new Uint8Array(0) }), true);
  assert.equal(shape.is({ name: "", bytes: new Uint8Array((100 << 20) - 16) }), true);
  assert.equal(shape.is({ name: "a".repeat(4097), bytes: new Uint8Array(0) }), false);
  assert.equal(shape.is({ name: "a", bytes: new Uint8Array((100 << 20) - 15) }), false);
  for (const kind of Object.keys(WINDOWS) as WindowKind[])
    for (const channel of ["file:preview", "file:preview-close"] as const)
      assert.equal(
        senderMayCall(kind, OWN, channel, undefined),
        kind === "main" || kind === "file" || kind === "thread",
        `${kind} ${channel}`,
      );
});

test("window:held is the file window's alone, and takes no argument", () => {
  assert.equal(REQUESTS["window:held"].to, "main");
  assert.equal(REQUESTS["window:held"].arg, null);
  assert.equal(REQUESTS["window:held"].as, "windowHeld");
  for (const kind of Object.keys(WINDOWS) as WindowKind[])
    assert.equal(senderMayCall(kind, OWN, "window:held", undefined), kind === "file", kind);
});

test("window:open of a file takes what the viewer holds beside its content, and no other content takes it", () => {
  const shape = REQUESTS["window:open"].arg;
  for (const argument of FILE_OPEN) {
    assert.equal(shape.is(argument), true);
    assert.equal(shape.is({ content: argument.content }), false, "a file with nothing to show");
    for (const { where, bad } of wrongShapes(argument)) assert.equal(shape.is(bad), false, where);
  }
  for (const argument of GOOD["window:open"] ?? [])
    assert.equal(
      shape.is({ ...(argument as object), held: HELD }),
      false,
      JSON.stringify(argument),
    );
  const [file] = FILE_OPEN;
  const held = (over: object) => shape.is({ content: file?.content, held: { ...HELD, ...over } });
  assert.equal(held({ bytes: new Uint8Array((100 << 20) - 16) }), true);
  assert.equal(held({ bytes: new Uint8Array((100 << 20) - 15) }), false);
  // A file's window may be a bot's, whose avatar is the larger one.
  assert.equal(held({ avatar: new Uint8Array(MAX_BOT_AVATAR) }), true);
  assert.equal(held({ avatar: new Uint8Array(MAX_BOT_AVATAR + 1) }), false);
  // A path of the contract's most units, and a name the bot sent whole.
  assert.equal(held({ name: "a".repeat(4096), line: "a".repeat(65_536) }), true);
  assert.equal(held({ name: "a".repeat(4097) }), false);
  assert.equal(held({ line: "a".repeat(65_537) }), false);
  assert.equal(held({ sender: "a".repeat(257) }), false);
  assert.equal(held({ read: undefined, note: undefined, avatar: undefined }), true);
});

test("a file's window is opened by the main window and a thread's, which hold its bytes", () => {
  for (const kind of Object.keys(WINDOWS) as WindowKind[])
    for (const argument of FILE_OPEN)
      assert.equal(
        senderMayCall(kind, OWN, "window:open", argument),
        kind === "main" || kind === "thread",
        `${kind} ${argument.content.source.is}`,
      );
  // A held beside another content is no way round it.
  for (const kind of ["settings", "menu-panel"] as const)
    assert.equal(
      senderMayCall(kind, null, "window:open", { content: { kind: "settings" }, held: HELD }),
      false,
      kind,
    );
});

test("a panel's fields are channels:send's alone, each of its shape: composer:send takes none", () => {
  const send = REQUESTS["channels:send"].arg;
  const message = { ...FORM.issue, ...PANEL_FIELDS };
  assert.equal(send.is({ message }), true);
  for (const { where, bad } of wrongShapes({ message })) assert.equal(send.is(bad), false, where);
  const bad: object[] = [
    { sha: "" },
    { sha: "a".repeat(65) },
    { item: "commit" },
    { number: 0 },
    { number: 1.5 },
    { number: Number.MAX_SAFE_INTEGER + 1 },
    { number: "7" },
    { title: "a".repeat(1_048_577) },
    { body: "a".repeat(1_048_577) },
    { by: "a".repeat(257) },
    { template: { file: "bug.yml" } },
    { template: { file: "", oid: "a" } },
    { template: { file: "a".repeat(256), oid: "a" } },
    { expect: "" },
    { expect: "1".repeat(65) },
    { expect: 18 },
    { restart: "cancel" },
    { restart: true },
    { answers: { "1": 1 } },
    { answers: { "1": ["a", true] } },
    { answers: { "1": [1] } },
    { answers: ["a"] },
    { answers: Object.fromEntries(Array.from({ length: 257 }, (_, i) => [i, "a"])) },
  ];
  for (const over of bad)
    assert.equal(send.is({ message: { ...FORM.issue, ...over } }), false, JSON.stringify(over));
  // A title, a text and the answers a person typed, and a form's empty ones, go as they are.
  for (const over of [{ title: "" }, { answers: {} }, { answers: { "1": [] } }])
    assert.equal(send.is({ message: { ...FORM.issue, ...over } }), true, JSON.stringify(over));
  const composed = REQUESTS["composer:send"].arg;
  const draft = { place: COMPOSER_PLACE, generation: 1, files: [] };
  const prompt = { is: "prompt", channel: ID, bot: ID, text: "hi" };
  assert.equal(composed.is({ ...draft, message: prompt }), true);
  for (const [field, value] of Object.entries(PANEL_FIELDS))
    assert.equal(composed.is({ ...draft, message: { ...prompt, [field]: value } }), false, field);
  // A text carries none either.
  for (const [field, value] of Object.entries(PANEL_FIELDS))
    assert.equal(
      send.is({ message: { is: "text", channel: ID, text: "t", files: [], [field]: value } }),
      false,
      field,
    );
});

test("the main and thread windows send a panel's fields, an issue window those of a new issue, and no other kind any of them", () => {
  const ofAnIssue = ["title", "body", "by", "template", "answers"];
  for (const [field, value] of Object.entries(PANEL_FIELDS)) {
    const argument = { message: { ...FORM.issue, [field]: value } };
    for (const kind of ["main", "thread"] as const)
      assert.equal(senderMayCall(kind, null, "channels:send", argument), true, `${kind} ${field}`);
    assert.equal(
      senderMayCall("issue", OWN, "channels:send", argument),
      ofAnIssue.includes(field),
      `issue ${field}`,
    );
    const templates = {
      message: {
        ...FORM.issue,
        text: "/issue-templates",
        panel: "issue-templates",
        [field]: value,
      },
    };
    assert.equal(senderMayCall("issue", OWN, "channels:send", templates), false, field);
    for (const kind of ["form", "composer", "menu-panel"] as const) {
      assert.equal(senderMayCall(kind, null, "channels:send", argument), false, `${kind} ${field}`);
      assert.equal(
        senderMayCall(kind, null, "channels:send", { message: { ...FORM.issue } }),
        true,
        `${kind} without it`,
      );
    }
  }
});

test("a thread's note is channels:send's, up to 500 code points, and the main and thread windows' alone", () => {
  const send = REQUESTS["channels:send"].arg;
  const note = (text: string, thread: unknown = REF) => ({
    message: { is: "note", channel: ID, thread, text },
  });
  assert.equal(send.is(note("")), true, "an empty note removes it");
  assert.equal(send.is(note("😀".repeat(500))), true, "500 code points of two units each");
  assert.equal(send.is(note("😀".repeat(501))), false);
  assert.equal(send.is(note("x".repeat(501))), false);
  assert.equal(send.is({ message: { is: "note", channel: ID, text: "x" } }), false, "no thread");
  assert.equal(send.is(NOTE), true);
  for (const { where, bad } of wrongShapes(NOTE)) assert.equal(send.is(bad), false, where);
  for (const kind of Object.keys(WINDOWS) as WindowKind[])
    assert.equal(
      senderMayCall(kind, OWN, "channels:send", note("why")),
      kind === "main" || kind === "thread",
      `${kind}`,
    );
});

test("a thread's state is channels:send's, one of four values, and the main window's, a thread's and the phone's alone", () => {
  const send = REQUESTS["channels:send"].arg;
  const message = { is: "state", channel: ID, thread: REF, state: "done" };
  for (const state of ["active", "verify", "publish", "done"])
    assert.equal(send.is({ message: { ...message, state } }), true, state);
  assert.equal(send.is({ message: { ...message, state: "blocked" } }), false);
  assert.equal(
    send.is({ message: { is: "state", channel: ID, state: "done" } }),
    false,
    "no thread",
  );
  for (const { where, bad } of wrongShapes({ message })) assert.equal(send.is(bad), false, where);
  for (const kind of Object.keys(WINDOWS) as WindowKind[])
    assert.equal(
      senderMayCall(kind, OWN, "channels:send", { message }),
      kind === "main" || kind === "thread" || kind === "phone",
      `${kind}`,
    );
});

test("a ticked item is one of four shapes, and its source a bot with a folder or none", () => {
  const tick = REQUESTS["composer:tick"].arg;
  assert.equal(REQUESTS["composer:tick"].as, "tickDraft");
  assert.equal(REQUESTS["composer:address"].as, "addressDraft");
  const argument = {
    place: { channel: ID, panel: true },
    source: { bot: ID, folder: "/w" },
    item: { is: "path", path: "/w/a" },
    on: true,
  };
  assert.equal(tick.is(argument), true);
  // A change request of a host that is not GitHub carries that host's word and sign.
  const merge = {
    is: "pull",
    number: 4,
    title: "T",
    url: "u",
    sign: "!",
    change: "merge request",
  };
  assert.equal(tick.is({ ...argument, item: merge }), true);
  assert.equal(tick.is({ ...argument, item: { ...merge, sign: 1 } }), false);
  assert.equal(tick.is({ ...argument, item: { ...merge, change: 1 } }), false);
  // A new thread's draft is one for each bot, in the place a tick names and in the content its window is opened with.
  for (const [bot, ok] of [
    [ID, true],
    ["mini", false],
  ] as const) {
    assert.equal(tick.is({ ...argument, place: { ...argument.place, bot } }), ok, bot);
    const content = { kind: "composer", channel: ID, panel: true, bot };
    assert.equal(REQUESTS["window:open"].arg.is({ content }), ok, bot);
  }
  const items = [
    { is: "path", path: "" },
    { is: "path" },
    { is: "file", path: "/w/a" },
    { is: "path", path: "/w/a", title: "T" },
    { is: "pull", number: 0, title: "T", url: "u" },
    { is: "issue", number: 1.5, title: "T", url: "u" },
    { is: "issue", number: 4, title: "T" },
    { is: "commit", sha: "", subject: "S" },
    { is: "commit", sha: "a".repeat(65), subject: "S" },
  ];
  // The items a send says it wrote are the same shapes.
  const sent = {
    place: argument.place,
    generation: 1,
    message: { is: "text", channel: ID, text: "" },
    files: [],
  };
  const send = REQUESTS["composer:send"].arg;
  assert.equal(send.is({ ...sent, refs: [argument.item] }), true);
  for (const item of items) {
    assert.equal(tick.is({ ...argument, item }), false, JSON.stringify(item));
    assert.equal(send.is({ ...sent, refs: [item] }), false, JSON.stringify(item));
  }
  for (const source of [{}, { bot: "mini" }, { bot: ID, repository: "o/d" }])
    assert.equal(tick.is({ ...argument, source }), false, JSON.stringify(source));
  const address = REQUESTS["composer:address"].arg;
  assert.equal(address.is({ place: argument.place, label: ID }), true);
  assert.equal(address.is({ place: argument.place, label: "mini" }), false);
  assert.equal(address.is({ place: argument.place }), false);
  assert.equal(address.is({ place: argument.place, label: ID, source: argument.source }), false);
});

const COMPOSER = [
  "composer:tick",
  "composer:address",
  "composer:draft",
  "composer:set",
  "composer:attach",
  "composer:remove",
  "composer:send",
  "composer:dismiss",
  "composer:settled",
  "composer:setup",
  "composer:start",
] as const;

/** A thread's composer makes no first mention and addresses no draft. */
const NOT_A_THREADS: readonly string[] = ["composer:address", "composer:setup", "composer:start"];
/** The phone has no panel, so no item to tick and none to address. */
const NOT_A_PHONES: readonly string[] = ["composer:tick", "composer:address"];

test("the composer's messages are the main process's, sent by the main and composer windows and the phone's page, by a thread's but for what its composer never sends, and by no other, and its event is not a state", () => {
  for (const channel of COMPOSER) {
    assert.equal(REQUESTS[channel].to, "main", channel);
    for (const kind of Object.keys(WINDOWS) as WindowKind[]) {
      const sender =
        kind === "main" ||
        kind === "composer" ||
        (kind === "phone" && !NOT_A_PHONES.includes(channel)) ||
        (kind === "thread" && !NOT_A_THREADS.includes(channel));
      assert.equal(
        (WINDOWS[kind].may as readonly string[]).includes(channel),
        sender,
        `${kind} ${channel}`,
      );
      for (const good of GOOD[channel] ?? [])
        assert.equal(
          senderMayCall(kind, kind === "issue" ? OWN : null, channel, good),
          // The phone's page sends no panel's request by its composer (`phone-main.test.ts`), and a thread's window ticks
          // nothing but in the thread it is bound to (`thread-window-contract.test.ts`).
          sender &&
            !(kind === "phone" && "panel" in ((good as { message?: object }).message ?? {})) &&
            !(kind === "thread" && channel === "composer:tick"),
          `${kind} ${channel}`,
        );
    }
  }
  assert.equal(
    EVENT_STATE["composer:changed"],
    false,
    "a draft's text is never kept for a window opened late",
  );
  assert.deepEqual(
    Object.entries(WINDOWS)
      .filter(([, window]) => (window.hears as readonly string[]).includes("composer:changed"))
      .map(([name]) => name)
      .sort(),
    ["composer", "main", "phone", "thread"],
  );
  assert.equal(EVENT_METHODS["composer:changed"], "onComposerChanged");
});

test("a draft's text is bounded at 4 MiB of units, a file's bytes at their limit, and a thumbnail at 64 KiB", () => {
  const set = REQUESTS["composer:set"].arg;
  const good = { place: COMPOSER_PLACE, generation: 1 };
  assert.equal(MAX_DRAFT, 4 * 1024 * 1024);
  assert.equal(set.is({ ...good, text: "x".repeat(MAX_DRAFT) }), true);
  assert.equal(set.is({ ...good, text: "x".repeat(MAX_DRAFT + 1) }), false);
  // The first form's markers are no field of a set any more.
  assert.equal(set.is({ ...good, text: "", markers: [] }), false);
  // A generation is a safe whole number, never negative.
  for (const generation of [-1, 1.5, 2 ** 53, "1"])
    assert.equal(set.is({ ...good, text: "", generation }), false, String(generation));
  const attach = REQUESTS["composer:attach"].arg;
  const file = { place: COMPOSER_PLACE, name: "a", type: "t" };
  assert.equal(attach.is({ ...file, bytes: new Uint8Array(0) }), true);
  assert.equal(attach.is({ ...file, bytes: new Uint8Array(MAX_FILE) }), true);
  assert.equal(attach.is({ ...file, bytes: new Uint8Array(MAX_FILE + 1) }), false);
  const bytes = new Uint8Array(1);
  assert.equal(attach.is({ ...file, bytes, thumbnail: new Uint8Array(MAX_THUMBNAIL) }), true);
  assert.equal(attach.is({ ...file, bytes, thumbnail: new Uint8Array(MAX_THUMBNAIL + 1) }), false);
  assert.equal(attach.is({ ...file, name: "", bytes }), false);
  assert.equal(attach.is({ ...file, name: "x".repeat(256), bytes }), false);
  const send = REQUESTS["composer:send"].arg;
  const message = { is: "text", channel: ID, text: "" };
  const seen = 0;
  assert.equal(
    send.is({
      place: COMPOSER_PLACE,
      generation: seen,
      message,
      files: new Array(MAX_FILES).fill("f"),
    }),
    true,
  );
  assert.equal(
    send.is({
      place: COMPOSER_PLACE,
      generation: seen,
      message,
      files: new Array(MAX_FILES + 1).fill("f"),
    }),
    false,
  );
});

test("a composer's send carries the message without its files and no reply: the store adds the files, and a card answers through its own request", () => {
  const send = REQUESTS["composer:send"].arg;
  const good = GOOD["composer:send"]?.[0] as { place: unknown; message: object; files: string[] };
  assert.equal(send.is(good), true);
  // The generation the page saw is part of the request: none, a negative or a fractional one is no request.
  const { generation: _, ...unseen } = good as typeof good & { generation: number };
  for (const bad of [
    unseen,
    { ...good, generation: -1 },
    { ...good, generation: 1.5 },
    { ...good, generation: "3" },
  ])
    assert.equal(send.is(bad), false, JSON.stringify(bad));
  assert.equal(send.is({ ...good, message: { ...good.message, files: [] } }), false);
  const reply = {
    is: "reply",
    channel: ID,
    request: REF,
    answer: { type: "permission", allow: true },
  };
  assert.equal(send.is({ ...good, message: reply }), false);
  assert.equal(
    send.is({ ...good, message: { ...good.message, text: "x".repeat(1_048_577) } }),
    false,
  );
  // A place is a channel, a thread's key, and the panel's flag: no other key.
  assert.equal(send.is({ ...good, place: { ...COMPOSER_PLACE, extra: 1 } }), false);
  assert.equal(send.is({ ...good, place: { thread: "t" } }), false);
});

test("a pick with a place is the main, composer and thread windows' alone: any other kind that may open a panel is refused it, whatever its binding", () => {
  const withPlace = { purpose: "attachments", place: { channel: ID } };
  const kinds = (Object.keys(WINDOWS) as WindowKind[]).filter((kind) =>
    (WINDOWS[kind].may as readonly string[]).includes("dialog:open"),
  );
  assert.deepEqual(kinds.sort(), ["composer", "form", "main", "settings", "thread"]);
  for (const kind of kinds) {
    const allowed = kind === "main" || kind === "composer" || kind === "thread";
    assert.equal(senderMayCall(kind, null, "dialog:open", withPlace), allowed, kind);
    assert.equal(senderMayCall(kind, null, "dialog:open", { purpose: "picture" }), true, kind);
  }
  const shape = REQUESTS["dialog:open"].arg;
  assert.equal(shape.is(withPlace), true);
  assert.equal(shape.is({ purpose: "picture", place: { channel: "nope" } }), false);
  assert.equal(shape.is({ purpose: "picture", place: undefined }), true);
});

test("the composer's ask of a set-up carries a place and a bot, and its answer is window:open's", () => {
  const shape = REQUESTS["composer:setup"].arg;
  assert.equal(shape.is({ place: COMPOSER_PLACE, bot: ID }), true);
  for (const bad of [{ place: COMPOSER_PLACE }, { bot: ID }, { place: COMPOSER_PLACE, bot: "x" }])
    assert.equal(shape.is(bad), false, JSON.stringify(bad));
});

test("settings may ask to pair again, print is the main window's alone, and a picture is converted for settings and a form", () => {
  const kinds = Object.keys(WINDOWS) as WindowKind[];
  const may = (channel: keyof typeof REQUESTS, argument: unknown) =>
    kinds.filter((kind) => senderMayCall(kind, null, channel, argument));
  assert.deepEqual(may("pairing:pair-again", undefined), ["main", "settings", "phone"]);
  assert.deepEqual(may("window:print", undefined), ["main"]);
  assert.deepEqual(may("picture:convert", { bytes: new Uint8Array(1) }), ["settings", "form"]);
  assert.deepEqual([REQUESTS["window:print"].to, REQUESTS["window:print"].arg], ["main", null]);
  assert.equal(REQUESTS["picture:convert"].to, "main");
  // A set-up's form draws a bot's folder list: it converts nothing.
  const setup = { channel: ID, bot: ID };
  assert.equal(
    senderMayCall("form", setup, "picture:convert", { bytes: new Uint8Array(1) }),
    false,
  );
});

test("the QR code of a join code is drawn by the main process, for Settings alone", () => {
  const kinds = Object.keys(WINDOWS) as WindowKind[];
  assert.deepEqual(
    kinds.filter((kind) => senderMayCall(kind, null, "devices:qr", { text: "t" })),
    ["settings"],
  );
  assert.equal(REQUESTS["devices:qr"].to, "main");
});

test("the versions have their own windows: the main window tells them, Settings presses Update and hears them, the main window hears them for the app's own update, the form window hears them for the Edit bot form's version, a composer closes the update's notice", () => {
  const kinds = Object.keys(WINDOWS) as (keyof typeof WINDOWS)[];
  const may = (channel: string) =>
    kinds.filter((kind) => (WINDOWS[kind].may as readonly string[]).includes(channel));
  const hears = (event: string) =>
    kinds.filter((kind) => (WINDOWS[kind].hears as readonly string[]).includes(event));
  assert.deepEqual(may("versions:tell"), ["main"]);
  assert.deepEqual(may("versions:act"), ["settings"]);
  assert.deepEqual(may("composer:close-update"), ["main", "composer", "thread", "phone"]);
  // The main window hears them to know the app's own update, which only the main process holds, for the sidebar's dot.
  assert.deepEqual(hears("versions:changed"), ["main", "settings", "form"]);
  assert.deepEqual(hears("versions:ask"), ["main"]);
});

test("the versions' state has limits: a version is 1 to 64 units, a list of bots 256, of relays 64, and a bot's own sentences are bounded", () => {
  const tell = REQUESTS["versions:tell"].arg;
  const [good] = GOOD["versions:tell"] as { bots: Record<string, unknown>[] }[];
  const bot = (more: Record<string, unknown>) => ({ ...good?.bots[0], ...more });
  const told = (...bots: Record<string, unknown>[]) => ({ bots });
  assert.equal(tell.is(told(bot({}))), true);
  assert.equal(tell.is({ app: "1".repeat(64), bots: [] }), true);
  assert.equal(tell.is({ app: "1".repeat(65), bots: [] }), false);
  assert.equal(tell.is({ app: "", bots: [] }), false);
  assert.equal(tell.is(told(...Array.from({ length: 256 }, () => bot({})))), true);
  assert.equal(tell.is(told(...Array.from({ length: 257 }, () => bot({})))), false);
  const relays = (count: number) =>
    Array.from({ length: count }, () => ({ name: "r", version: "0.1.0" }));
  const row = { channel: "a1".repeat(32), thread: "t-1", title: "", hold: "a turn is running" };
  for (const kind of ["too-old", "unknown"])
    assert.equal(tell.is(told(bot({ compat: { kind, text: "a".repeat(2000) } }))), true, kind);
  for (const blockedKind of ["outside", "not-a-service", "by-hand", "by-hand-unlisted"])
    assert.equal(tell.is(told(bot({ blockedKind }))), true, blockedKind);
  assert.equal(tell.is(told(bot({ relays: relays(64) }))), true);
  assert.equal(tell.is(told(bot({ relays: relays(65) }))), false);
  for (const over of [
    { build: "abc123" },
    { build: "a".repeat(41) },
    { newer: "1".repeat(65) },
    { checkFailure: "a".repeat(501) },
    { blocked: "a".repeat(2001) },
    { blockedKind: "elsewhere" },
    { blockedKind: "" },
    { compat: { kind: "too-old", text: "a".repeat(2001) } },
    { compat: { kind: "fine", text: "a" } },
    { compat: { kind: "unknown" } },
    { compat: "blocked" },
    { refusal: "a".repeat(2001) },
    { phase: { kind: "paused" } },
    { phase: { kind: "failed", version: "0.1.0" } },
    { served: "yes" },
    { unread: "yes" },
    // A relay is `{ name, version }`: the bot's own `stale` is gone from the contract.
    { relays: [{ name: "r", version: "0.1.0", stale: false }] },
    { question: { rows: [{ ...row, title: "a".repeat(501) }] } },
    { question: { rows: [{ ...row, hold: "" }] } },
    { question: { rows: [{ ...row, channel: "general" }] } },
    { question: { rows: Array.from({ length: 257 }, () => row) } },
    { question: { rows: [row], unsent: 0 } },
  ])
    assert.equal(tell.is(told(bot(over))), false, JSON.stringify(over));
  const full = Array.from({ length: 256 }, () => row);
  assert.equal(tell.is(told(bot({ question: { rows: full, more: 1, unsent: 1 } }))), true);
});

test("a page may not write the main process's own string of the last update notification", () => {
  const prefs = REQUESTS["prefs:set"].arg;
  assert.equal(prefs.is({ notifyUpdates: true }), true);
  assert.equal(prefs.is({ updateNotified: "0.18.0" }), false);
});

test("a page's `Found` is the protocol's `FoundEffect`, in both directions", () => {
  // Checked by the compiler: a variant added to or changed in one and not the other stops `tsc`.
  const same = (effect: FoundEffect, found: Found): [Found, FoundEffect] => [effect, found];
  assert.equal(typeof same, "function");
});

// A new thread's start, as a prompt carries it (new thread window design, section 4).
const START = { model: "opus", effort: "high", mode: "normal" as const };
const PROMPT = { is: "prompt", channel: ID, bot: ID, text: "t" };
const startOk = (start: unknown) => REQUESTS["composer:send"].arg.is(sent(start));
const sent = (start: unknown) => ({
  place: COMPOSER_PLACE,
  generation: 0,
  message: { ...PROMPT, start },
  files: [],
});

test("a prompt's start is the five values of a channel's defaults, validated as kind 8 reads them", () => {
  for (const good of [
    START,
    { ...START, mode: "plan" },
    { ...START, mode: "bypass" },
    { ...START, mode: "bypass", plan: true },
    { ...START, advisor: "sonnet" },
    { model: "m".repeat(128), effort: "e".repeat(32), mode: "normal", advisor: "a".repeat(128) },
  ])
    assert.equal(startOk(good), true, inspect(good));
  assert.equal(startOk(undefined), true, "a prompt with no start");
  for (const bad of [
    { ...START, model: "" },
    { ...START, model: "m".repeat(129) },
    { ...START, effort: "" },
    { ...START, effort: "e".repeat(33) },
    { ...START, mode: "auto" },
    { ...START, mode: "bypass", plan: false },
    { ...START, mode: "normal", plan: true },
    { ...START, mode: "plan", plan: true },
    { ...START, advisor: "" },
    { ...START, advisor: "a".repeat(129) },
    { ...START, extra: 1 },
    { model: "opus", effort: "high" },
    "opus",
    null,
  ])
    assert.equal(startOk(bad), false, inspect(bad));
});

test("the message window is a form bound to its channel alone, which no set-up reads as its own", () => {
  const content = { kind: "form", form: { is: "start", channel: ID, bot: OTHER } } as const;
  assert.equal(REQUESTS["window:open"].arg.is({ content }), true);
  assert.equal(
    REQUESTS["window:open"].arg.is({ content: { ...content, form: { is: "start" } } }),
    false,
  );
  const binding = bindingOf(content);
  assert.deepEqual(binding, { channel: ID });
  assert.equal(setupOf("form", binding), undefined);
});

test("start:send is the form kind's and the phone's, and a form sends it only when bound and no set-up", () => {
  const kinds = Object.keys(WINDOWS) as WindowKind[];
  const send = { choice: START };
  assert.deepEqual(
    kinds.filter((kind) => (WINDOWS[kind].may as readonly string[]).includes("start:send")),
    ["form", "phone"],
  );
  assert.equal(REQUESTS["start:send"].to, "main");
  assert.equal(senderMayCall("form", { channel: ID }, "start:send", send), true);
  assert.equal(senderMayCall("form", { channel: ID }, "start:send", {}), true);
  // The create and rename forms have no binding, and a set-up's binding names its bot: neither sends it.
  assert.equal(senderMayCall("form", null, "start:send", send), false);
  assert.equal(senderMayCall("form", { channel: ID, bot: OTHER }, "start:send", send), false);
  // The phone's page draws the message screen itself; the main process answers it only while that screen shows.
  for (const kind of kinds.filter((kind) => kind !== "form"))
    assert.equal(senderMayCall(kind, { channel: ID }, "start:send", send), kind === "phone", kind);
  for (const bad of [
    { choice: { ...START, mode: "bypass", plan: false } },
    { choice: null },
    { x: 1 },
  ])
    assert.equal(REQUESTS["start:send"].arg.is(bad), false, inspect(bad));
});

test("composer:start is the main and composer windows' and the phone's, as composer:setup is", () => {
  const kinds = Object.keys(WINDOWS) as WindowKind[];
  const argument = { place: COMPOSER_PLACE, bot: ID };
  assert.deepEqual(
    kinds.filter((kind) => senderMayCall(kind, null, "composer:start", argument)).sort(),
    ["composer", "main", "phone"],
  );
  for (const bad of [{ place: COMPOSER_PLACE }, { bot: ID }, { place: COMPOSER_PLACE, bot: "x" }])
    assert.equal(REQUESTS["composer:start"].arg.is(bad), false, inspect(bad));
});

test("no page's send carries a start: it goes by start:send alone, from the window the main process follows", () => {
  const message = { ...PROMPT, files: [], start: START };
  for (const kind of Object.keys(WINDOWS) as WindowKind[]) {
    assert.equal(senderMayCall(kind, OWN, "channels:send", { message }), false, kind);
    assert.equal(senderMayCall(kind, null, "composer:send", sent(START)), false, kind);
  }
  // The same prompt with no start is what it was.
  assert.equal(
    senderMayCall("main", null, "channels:send", { message: { ...PROMPT, files: [] } }),
    true,
  );
  assert.equal(senderMayCall("composer", null, "composer:send", sent(undefined)), true);
});

test("no send carries `beside` (#682): the link adds it to the content, by the person's arrangement", () => {
  for (const beside of [true, false]) {
    const message = { ...PROMPT, files: [], beside };
    assert.equal(REQUESTS["channels:send"].arg.is({ message }), false, String(beside));
    const composed = { ...sent(undefined), message: { ...PROMPT, beside } };
    assert.equal(REQUESTS["composer:send"].arg.is(composed), false, String(beside));
  }
});

test("`askBeside` is no setting of this Mac (#682), and the Settings window sends its act on the arrangement and no other", () => {
  assert.equal(REQUESTS["prefs:set"].arg.is({ askBeside: false }), false);
  const arrange = REQUESTS["sections:arrange"].arg;
  for (const ask of [true, false])
    assert.equal(arrange.is({ act: { is: "ask-beside", ask } }), true, String(ask));
  for (const act of [
    { is: "ask-beside" },
    { is: "ask-beside", ask: "no" },
    { is: "ask-beside", ask: false, channel: ID },
  ])
    assert.equal(arrange.is({ act }), false, inspect(act));
  const acts = (GOOD["sections:arrange"] ?? []) as { act: { is: string } }[];
  assert.ok(acts.some(({ act }) => act.is === "ask-beside"));
  assert.ok(acts.some(({ act }) => act.is === "notify"));
  for (const argument of acts) {
    const { is } = argument.act;
    assert.equal(
      senderMayCall("settings", null, "sections:arrange", argument),
      is === "ask-beside" || is === "notify",
      `settings ${is}`,
    );
    assert.equal(senderMayCall("main", null, "sections:arrange", argument), true, `main ${is}`);
    // Only the Mac writes the notification toggles (push design 6): the phone's page sends no act.
    assert.equal(senderMayCall("phone", null, "sections:arrange", argument), false, `phone ${is}`);
    assert.equal(
      senderMayCall("menu-panel", null, "sections:arrange", argument),
      is === "notify",
      `menu panel ${is}`,
    );
  }
});

test("a change of the notification toggles names them as booleans, and nothing else", () => {
  const arrange = REQUESTS["sections:arrange"].arg;
  assert.equal(arrange.is({ act: { is: "notify", on: false, waiting: true, done: false } }), true);
  assert.equal(arrange.is({ act: { is: "notify", done: false } }), true);
  assert.equal(arrange.is({ act: { is: "notify", done: false, onlyAbsent: true } }), true);
  // A toggle the shape did not know would take the whole held-off act with it, `done` included.
  const mixed = { is: "notify", done: false, checks: false, onlyAbsent: true };
  assert.equal(arrange.is({ act: mixed }), true);
  for (const act of [
    { is: "notify", on: "no" },
    { is: "notify", checks: "no" },
    { is: "notify", done: null },
    { is: "notify", updates: false },
    { is: "notify", done: false, onlyAbsent: "yes" },
  ])
    assert.equal(arrange.is({ act }), false, inspect(act));
  const state = { face: "idle", waiting: 0, canCreate: true };
  assert.equal(REQUESTS["panel:state"].arg.is({ ...state, notifications: false }), true);
  assert.equal(REQUESTS["panel:state"].arg.is({ ...state, notifications: "no" }), false);
});

test("the devices kept on a recovery's list are as many as the list showed: the protocol bounds no device count", () => {
  const kept = (count: number) => ({
    kept: Array.from({ length: count }, (_, i) => i.toString(16).padStart(64, "0")),
  });
  const answer = REQUESTS["pairing:answer-devices"].arg;
  assert.equal(answer.is(kept(300)), true, "more than 256 ticked rows");
  assert.equal(answer.is(kept(65_536)), true);
  assert.equal(answer.is(kept(65_537)), false, "the shape's own bound");
});

// A thread's agent is read in place (#617), in the thread's own window too, which names the Panels channel and checks it is private.
test("a thread's window may ask whether a channel is private, and no window opens an agent", () => {
  assert.equal(senderMayCall("thread", null, "channels:alone", { channel: ID }), true);
  const content = {
    kind: "agent",
    bot: ID,
    about: { channel: ID, thread: ID + REF.name.slice(0, 16) },
    task: "Probe check",
  };
  // The content an earlier design opened a window with.
  assert.equal(REQUESTS["window:open"].arg.is({ content }), false);
  assert.equal("agent" in WINDOWS, false);
});
