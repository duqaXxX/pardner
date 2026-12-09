/**
 * The contract of `desktop/host-interface.ts` (design 3.5): the tables hold together, and every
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
  EVENT_METHODS,
  EVENT_STATE,
  MAX_DRAFT,
  MAX_FILE,
  MAX_FILES,
  MAX_THUMBNAIL,
  type Phase,
  REQUESTS,
  senderMayCall,
  WINDOWS,
  type WindowKind,
} from "../../desktop/host-interface.ts";
import {
  ABOUT,
  at,
  BOUND,
  COMPOSER_PLACE,
  changed,
  FILE,
  FORM,
  GOOD,
  ID,
  OTHER,
  OWN,
  PANEL,
  paths,
  REF,
  SECTION,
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
      for (const { where, bad } of wrongShapes(good)) {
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
  assert.equal(REQUESTS["window:fit"].arg.is({ height: 99 }), false);
  assert.equal(REQUESTS["window:fit"].arg.is({ height: 4001 }), false);
  assert.equal(
    REQUESTS["bots:set-note"].arg.is({ bot: ID, avatar: new Uint8Array(65_537) }),
    false,
  );
  assert.equal(REQUESTS["bots:set-note"].arg.is({ bot: ID, avatar: new Uint8Array(65_536) }), true);
  // A bot id is 32 bytes: an id of 31 or 33 is no id, and nor is an uppercase one.
  for (const bad of [ID.slice(2), `${ID}00`, ID.toUpperCase()])
    assert.equal(REQUESTS["channels:alone"].arg.is({ channel: bad }), false, bad);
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
  assert.equal(prefs.is({ folded: [SECTION] }), true);
  // Section ids that are the wrong size are refused in each field, and so are channel ids of 16 bytes.
  for (const bad of [long, SECTION.slice(2), `${SECTION}00`, SECTION.toUpperCase(), ""]) {
    for (const act of acts(bad, ID).filter((a) => a.is !== "panels"))
      assert.equal(arrange.is({ act }), false, `${bad.length} ${inspect(act)}`);
    assert.equal(prefs.is({ folded: [bad] }), false, `folded ${bad.length}`);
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
  assert.equal(prefs.is({ folded: Array(1024).fill(SECTION) }), true);
  assert.equal(prefs.is({ folded: Array(1025).fill(SECTION) }), false);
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
  // A separator has nothing to be off.
  assert.equal(menu.is({ items: [{ is: "separator", enabled: false }] }), false);
  // An item's id is at most 32 units, so a section's id (32) or an index is the bare id of an item.
  assert.equal(menu.is({ items: [{ ...item, id: SECTION }] }), true);
  assert.equal(menu.is({ items: [{ ...item, id: ID }] }), false);
});

test("a menu may hold one level of submenu: each level has its own limit, a submenu is never empty, and a label is checked inside it", () => {
  const menu = REQUESTS["menu:pop"].arg;
  const item = (n: number) => ({ is: "item", id: `i${n}`, label: `L${n}` });
  const sub = (items: unknown[], label = "Move") => ({ is: "submenu", label, items });
  const many = (n: number) => Array.from({ length: n }, (_, i) => item(i));
  // The top level: 16 entries as before, a submenu among them counting as one.
  assert.equal(menu.is({ items: many(16) }), true);
  assert.equal(menu.is({ items: many(17) }), false);
  assert.equal(menu.is({ items: [...many(15), sub([item(0)])] }), true);
  assert.equal(menu.is({ items: [...many(16), sub([item(0)])] }), false);
  // A submenu holds 64 sections, "Channels", a separator and "New Section…" (Swift's `ChannelSectionActions`): 67.
  assert.equal(menu.is({ items: [sub(many(67))] }), true);
  assert.equal(menu.is({ items: [sub(many(68))] }), false);
  assert.equal(
    menu.is({ items: [sub([...many(64), item(64), { is: "separator" }, item(65)])] }),
    true,
  );
  assert.equal(menu.is({ items: [sub([])] }), false);
  // A submenu in a submenu is refused, however it is written.
  assert.equal(menu.is({ items: [sub([sub([item(0)])])] }), false);
  assert.equal(menu.is({ items: [sub([item(0), sub([item(1)])])] }), false);
  // An item carries no `items`, and a submenu no `id` or `danger`: a submenu is its label and its entries.
  assert.equal(menu.is({ items: [{ ...item(0), items: [item(1)] }] }), false);
  assert.equal(menu.is({ items: [{ ...sub([item(0)]), id: "x" }] }), false);
  assert.equal(menu.is({ items: [{ ...sub([item(0)]), danger: true }] }), false);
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
    ["composer", "file", "form", "issue", "main", "menu-panel", "settings"],
  );
  // A bound window (a file or an issue) sends it with no channel or bot to check.
  const own = { channel: ID, bot: ID };
  for (const kind of ["file", "issue"] as const)
    assert.equal(senderMayCall(kind, own, "link:sync", undefined), true, kind);
  assert.equal(senderMayCall("file", null, "link:sync", undefined), false);
});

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
    assert.ok(
      kinds.some((kind) => (WINDOWS[kind].may as readonly string[]).includes(channel)),
      `${channel} is sent by no kind`,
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
      ...["link:present", "link:relay", "prefs:changed"],
    ],
  );
  // Message text is not kept by the main process (design 3.1): the channels' state carries the
  // outbox's waiting messages, so a window opened late pulls the list from the link.
  assert.equal(EVENT_STATE["link:channels"], false);
  assert.equal(EVENT_STATE["link:reading"], false);
  assert.equal(EVENT_STATE["window:content-changed"], false, "an announcement is not a state");
});

test("a window is told its content changed only when its kind has a single window, and the thread to show rides in the main window's content", () => {
  const single = ["main", "settings", "menu-panel"];
  const event = "window:content-changed";
  for (const kind of Object.keys(WINDOWS) as WindowKind[])
    assert.equal(
      (WINDOWS[kind].hears as readonly string[]).includes(event),
      single.includes(kind),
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

test("only the main window has a least size, and it opens above it", () => {
  const { least } = WINDOWS.main;
  const size = WINDOWS.main.size as { width: number; height: number }; // a fixed size
  assert.ok(least.width > 0 && least.height > 0);
  assert.ok(size.width >= least.width && size.height >= least.height);
  for (const [kind, window] of Object.entries(WINDOWS))
    assert.equal("least" in window, kind === "main", kind);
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

test("a kind that shows only a value it was given cannot ask the link for anything", () => {
  for (const kind of ["reply", "table"] as const) {
    for (const channel of WINDOWS[kind].may) {
      assert.equal(REQUESTS[channel].to === "link", false, `${kind}: ${channel}`);
    }
  }
});

test("a window opened with a channel and a bot is bound to them", () => {
  const { file, issue } = Object.fromEntries(
    GOOD["window:open"]?.map((arg) => [(arg as { content: { kind: string } }).content.kind, arg]) ??
      [],
  ) as Record<string, { content: never }>;
  assert.deepEqual(bindingOf(file?.content as never), OWN);
  assert.deepEqual(bindingOf(issue?.content as never), OWN);
  assert.deepEqual(
    bindingOf({
      kind: "file",
      channel: OTHER,
      thread: "",
      bot: ID,
      source: { is: "path", path: "/a" },
    }),
    { channel: OTHER, bot: ID },
  );
  // The subject a Files panel lists rides in `about`, as the content gives it.
  const subject = (about?: { channel: string; thread?: string }) =>
    bindingOf({
      kind: "file",
      channel: ID,
      thread: "",
      bot: ID,
      source: { is: "path", path: "/a" },
      about,
    });
  assert.deepEqual(subject(ABOUT), { ...OWN, about: ABOUT });
  assert.deepEqual(subject({ channel: OTHER }), { ...OWN, about: { channel: OTHER } });
  for (const arg of GOOD["window:open"] ?? []) {
    const { content } = arg as { content: Parameters<typeof bindingOf>[0] };
    // A set-up's and a channel's settings form are bound too (`requests/setup-window.test.ts`).
    const bound = content.kind === "form" && ["setup", "settings"].includes(content.form.is);
    if (!BOUND.includes(content.kind as never) && !bound)
      assert.equal(bindingOf(content), null, content.kind);
  }
});

test("a file or issue window sends only a prompt to its own channel and bot", () => {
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
    const deletes = kind === "file"; // an issue form asks nothing of the kind
    assert.equal(senderMayCall(kind, OWN, "channels:delete-messages", del(ID)), deletes, kind);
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
  // `link:phase` goes to the window that shows the pairing screens alone; the menu panel hears
  // only whether the app is ready.
  assert.deepEqual(
    kinds.filter((kind) => (WINDOWS[kind].hears as readonly string[]).includes("link:phase")),
    ["main"],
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
// asking, and at a channel's top it is the channel's stored default): a bound page sends the one
// form of text its Swift window sent, and nothing else.
test("a file or issue window sends only the text its page needs", () => {
  const send = (kind: "file" | "issue", over: Record<string, unknown>) => {
    const arg = { message: { ...FORM[kind], ...over } };
    assert.equal(REQUESTS["channels:send"].arg.is(arg), true, `shape: ${JSON.stringify(over)}`);
    return senderMayCall(kind, OWN, "channels:send", arg);
  };
  for (const kind of BOUND) assert.equal(send(kind, {}), true, kind);
  const words = ["/bypass on", "/bind", "/rewind", "!ls", "/plan", "hello", ""];
  for (const kind of BOUND) {
    for (const thread of [undefined, REF])
      for (const text of words)
        for (const panel of [undefined, PANEL[kind]])
          assert.equal(send(kind, { text, thread, panel }), false, `${kind} ${text} ${!!thread}`);
    for (const text of [" /bypass on", "\n/bypass on", "\t!ls", "/bypass on\n"])
      assert.equal(send(kind, { text }), false, `${kind} ${JSON.stringify(text)}`);
    assert.equal(send(kind, { control: true }), false, `${kind} control`);
    assert.equal(send(kind, { open: false }), false, `${kind} open false`);
    assert.equal(send(kind, { open: undefined }), false, `${kind} open absent`);
    assert.equal(send(kind, { files: [FILE] }), false, `${kind} files`);
    assert.equal(send(kind, { images: [{ at: 0, name: "a" }] }), false, `${kind} images`);
    assert.equal(send(kind, { panel: "files" }), false, `${kind} another panel`);
    // The shape refuses an unknown `is`; the sender rule holds without it all the same.
    const unknown = { message: { ...FORM[kind], is: "unknown" } };
    assert.equal(senderMayCall(kind, OWN, "channels:send", unknown), false, `${kind} unknown is`);
  }
  // The file window asks `/open` with one path, on one line, and a thread when a call's path was clicked.
  assert.equal(send("file", { thread: REF }), true);
  assert.equal(send("file", { panel: "open", about: ABOUT }), false, "no subject bound");
  for (const text of [
    "/open",
    "/open ",
    "/open a\n/bypass on",
    "/open a\r!ls",
    "/open\na",
    "/open\ta",
  ])
    assert.equal(send("file", { text }), false, JSON.stringify(text));
  assert.equal(send("file", { text: `/open ${"a".repeat(4096)}` }), true);
  assert.equal(send("file", { text: `/open ${"a".repeat(4097)}` }), false);
  assert.equal(send("file", { text: "/opened a" }), false);
  assert.equal(send("file", { text: "/open a\u2028/bypass on" }), false);
  // The issue window asks for the issue, or for its templates, with the panel of the same name and no thread.
  assert.equal(send("issue", { text: "/issue-templates", panel: "issue-templates" }), true);
  assert.equal(send("issue", { text: "/issue-templates", panel: "issue" }), false);
  assert.equal(send("issue", { text: "/issue", panel: "issue-templates" }), false);
  assert.equal(send("issue", { text: "/issue extra" }), false);
  assert.equal(send("issue", { thread: REF }), false);
  assert.equal(send("issue", { panel: undefined }), false);
});

// The Files panel's file window sends to the Panels channel (its `content.channel`) and names the
// channel it lists in `about` (`FileOpener.open`): the subject is not the bound channel.
test("a file window names the subject it was opened with, and no other", () => {
  const PANELS = ID;
  const SUBJECT = OTHER;
  const bound = (about?: { channel: string; thread?: string }) =>
    bindingOf({
      kind: "file",
      channel: PANELS,
      thread: "",
      bot: ID,
      source: { is: "path", path: "/a" },
      about,
    });
  const send = (binding: ReturnType<typeof bound>, about: unknown, over = {}) => {
    const arg = { message: { ...FORM.file, panel: "open", about, ...over } };
    assert.equal(REQUESTS["channels:send"].arg.is(arg), true, `shape: ${JSON.stringify(about)}`);
    return senderMayCall("file", binding, "channels:send", arg);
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
  // A window opened with no subject names none, whatever the Panels channel is.
  assert.equal(send(bound(), { channel: SUBJECT }), false, "none bound");
  assert.equal(send(bound(), { channel: PANELS }), false, "none bound, own channel");
  // The channel and the bot of the request stay the bound ones.
  assert.equal(send(bound(listed), listed, { channel: SUBJECT }), false, "subject as channel");
  assert.equal(send(bound(listed), listed, { bot: SUBJECT }), false, "other bot");
});

test("a file or issue window may delete what it asked, and acknowledge nothing", () => {
  assert.equal(WINDOWS.file.may.includes("channels:delete-messages" as never), true);
  for (const kind of BOUND) {
    assert.equal(WINDOWS[kind].may.includes("channels:acknowledge" as never), false, kind);
    for (const channel of ["dialog:open", "emoji:show"])
      assert.equal(WINDOWS[kind].may.includes(channel as never), false, `${kind} ${channel}`);
  }
  assert.equal(WINDOWS.issue.may.includes("channels:delete-messages" as never), false);
});

const COMPOSER = [
  "composer:draft",
  "composer:set",
  "composer:attach",
  "composer:remove",
  "composer:send",
  "composer:dismiss",
  "composer:settled",
  "composer:setup",
] as const;

test("the composer's messages are the main process's, sent by the main and composer windows and by no other, and its event is not a state", () => {
  for (const channel of COMPOSER) {
    assert.equal(REQUESTS[channel].to, "main", channel);
    for (const kind of Object.keys(WINDOWS) as WindowKind[]) {
      const sender = kind === "main" || kind === "composer";
      assert.equal(
        (WINDOWS[kind].may as readonly string[]).includes(channel),
        sender,
        `${kind} ${channel}`,
      );
      for (const good of GOOD[channel] ?? [])
        assert.equal(
          senderMayCall(kind, kind === "file" || kind === "issue" ? OWN : null, channel, good),
          sender,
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
    ["composer", "main"],
  );
  assert.equal(EVENT_METHODS["composer:changed"], "onComposerChanged");
});

test("a draft's text is bounded at 4 MiB of units, a marker list and a file list at their limits, and a thumbnail at 64 KiB", () => {
  const set = REQUESTS["composer:set"].arg;
  const good = { place: COMPOSER_PLACE, generation: 1, markers: [] };
  assert.equal(MAX_DRAFT, 4 * 1024 * 1024);
  assert.equal(set.is({ ...good, text: "x".repeat(MAX_DRAFT) }), true);
  assert.equal(set.is({ ...good, text: "x".repeat(MAX_DRAFT + 1) }), false);
  assert.equal(set.is({ ...good, text: "", markers: new Array(4096).fill("m") }), true);
  assert.equal(set.is({ ...good, text: "", markers: new Array(4097).fill("m") }), false);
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

test("a pick with a place is the main and composer windows' alone: any other kind that may open a panel is refused it, whatever its binding", () => {
  const withPlace = { purpose: "attachments", place: { channel: ID } };
  const kinds = (Object.keys(WINDOWS) as WindowKind[]).filter((kind) =>
    (WINDOWS[kind].may as readonly string[]).includes("dialog:open"),
  );
  assert.deepEqual(kinds.sort(), ["composer", "form", "main", "settings"]);
  for (const kind of kinds) {
    const allowed = kind === "main" || kind === "composer";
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
