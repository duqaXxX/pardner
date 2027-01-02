/**
 * Arguments for the tests of the contract (`app/host-interface.ts`) and of the router: a good
 * argument for every request that takes one, and the wrong ones made from it. The wrong shapes are
 * made from the good ones, so that a shape that stops checking a field fails: at every node of a
 * good argument the value is replaced by what no shape takes, and an unknown key is added.
 */
export const ID = "ab".repeat(32);
export const OTHER = "cd".repeat(32);
/** A section's id as the protocol makes it: 16 random bytes (`HEX_ID` of `src/protocol/profile.ts`), 32 hex characters. */
export const SECTION = "0123456789abcdef".repeat(2);
export const REF = { device: ID, name: "cd".repeat(16) };
export const FILE = { bytes: new Uint8Array(3), type: "image/png", name: "a.png" };
/** A read mark's key: a channel and, after the slash, a thread's key (its opening message's sender and name). */
export const MARKED = `${ID}/${REF.device}${REF.name}`;
export const ABOUT = { channel: ID, thread: "t" };
/** A thread as a notification and a read mark name it: the channel, then the thread's key (its opening message's sender and name). */
export const THREAD = `${ID}/${"cd".repeat(48)}`;
/** The ids of the two kinds of notification: a request that waits, and a piece of work that ended. */
export const NOTICE = `${THREAD}/${"ef".repeat(48)}`;
export const DONE = `done/${THREAD}/01234567-89ab-4cde-8f01-23456789abcd`;
/** A composer's place: a channel, a thread of it by its key, and the Files panel's own. */
export const COMPOSER_PLACE = { channel: ID, thread: "t", panel: false };
export const PERSON = { address: "relay.example:7443", relayKey: "04ab", person: "p" };

/** A good argument, or several where the shape is a union, for each request that takes one. */
export const GOOD: Record<string, unknown[]> = {
  "pairing:cancel": [{ confirmedUnreachable: true }],
  "pairing:recover": [PERSON],
  "pairing:enter": [
    { text: "a text", pasted: true, name: "Sam" },
    { text: "", pasted: false },
  ],
  "pairing:answer-devices": [{ kept: [ID] }, { kept: [] }],
  "pairing:answer-new-key": [{ make: true }],
  "pairing:give-up": [{ key: ID }],
  "pairing:change-relay": [{ address: PERSON.address }],
  "pairing:sheet-answer": [{ confirmed: true }],
  "pairing:key-answer": [{ key: "typed" }, {}],
  "devices:entry-add": [{ code: "0000-00000-0000" }],
  "devices:confirm-removal": [{ chosen: [ID], clicked: ID }],
  "push:register": [
    {
      registration: { token: new Uint8Array(32), environment: "sandbox", topic: "io.example.app" },
    },
    {},
  ],
  "push:leave": [{ leaving: true }, { leaving: false }],
  "push:read": [{ envelopes: [new Uint8Array(1)] }, { envelopes: [] }],
  "bots:set-note": [
    { bot: ID, name: "Bot", description: "d", avatar: new Uint8Array(2) },
    { bot: ID, avatar: "remove" },
  ],
  "bots:set-card": [
    { bot: ID, name: "Bot", description: "d", picture: new Uint8Array(2) },
    { bot: ID, name: null, description: null, picture: null },
  ],
  "bots:card-settled": [
    { bot: ID, name: "Bot", description: "d", picture: new Uint8Array(2) },
    { bot: ID, name: null, description: null, picture: null },
    { bot: ID },
  ],
  "picture:convert": [{ bytes: new Uint8Array(2) }],
  "channels:create": [{ name: "general", quiet: true }],
  "channels:alone": [{ channel: ID }],
  "channels:own-alone-named": [{ name: "general" }],
  "channels:set-name": [
    { what: "channel", target: ID, text: "new" },
    { what: "device", text: "new" },
  ],
  "channels:person-name-fits": [{ name: "Ana" }],
  "channels:send": [
    { message: { is: "text", channel: ID, thread: REF, text: "hi", files: [FILE] } },
    {
      message: {
        is: "prompt",
        channel: ID,
        bot: ID,
        thread: REF,
        text: "do",
        files: [],
        images: [{ name: "a.png" }, { name: "b.png" }],
      },
    },
    {
      message: {
        is: "control",
        channel: ID,
        bot: ID,
        thread: REF,
        do: "set",
        folder: "/srv",
        model: "opus",
        effort: "high",
        plan: true,
        bypass: false,
        path: "a/b.ts",
        panel: "files",
        text: "/help",
        about: ABOUT,
        files: [],
      },
    },
    ...[
      { type: "permission", allow: true },
      { type: "question", answers: { q: ["a"] } },
      { type: "question", answers: { q: "a" } },
      { type: "shell", run: false },
      { type: "hold", send: true },
      { type: "terminal", go: true },
    ].map((answer) => ({
      message: { is: "reply", channel: ID, request: REF, thread: REF, answer },
    })),
  ],
  "channels:delete-messages": [{ channel: ID, targets: [REF] }],
  "channels:delete": [{ channel: ID }],
  "channels:acknowledge": [{ channel: ID, names: [REF.name] }],
  "profile:set": [{ name: "Ana", picture: new Uint8Array(2) }, { picture: "remove" }],
  // A section is named by its own id of 16 bytes; a channel, and the channel a channel goes before, by 32.
  "sections:arrange": [
    { act: { is: "new", name: "s", channel: ID, parent: SECTION } },
    { act: { is: "rename", section: SECTION, name: "s" } },
    { act: { is: "move", section: SECTION, parent: SECTION, before: SECTION } },
    { act: { is: "remove", section: SECTION } },
    { act: { is: "move-channel", channel: ID, section: SECTION, before: ID } },
    { act: { is: "panels", channel: ID } },
    { act: { is: "ask-beside", ask: false } },
    { act: { is: "notify", done: false } },
  ],
  "files:fetch": [{ channel: ID, blob: ID }],
  "history:page": [{ channel: ID, root: REF }, { channel: ID }],
  "history:floor": [{ channel: ID, root: REF }],
  "history:drop": [{ channel: ID, upTo: 12, keep: [REF] }],
  // The second run is `Date.now()`-sized, which is where the page's first run number starts
  "search:open": [
    {
      run: 1,
      query: "a",
      scope: { is: "everywhere" },
      from: [ID],
      since: 1_700_000_000_000,
      older: false,
    },
    {
      run: 1_800_000_000_000,
      query: "a",
      scope: { is: "channel", channel: ID },
      from: [],
      older: true,
    },
    {
      run: 2,
      query: "a",
      scope: { is: "thread", channel: ID, root: REF },
      from: [],
      older: true,
    },
  ],
  "search:stop": [{ run: 1 }, { run: 1_800_000_000_000 }],
  "window:open": [
    { content: { kind: "settings", pane: "Bots" } },
    { content: { kind: "form", form: { is: "create" } } },
    { content: { kind: "form", form: { is: "setup", channel: ID, bot: ID, mode: "first" } } },
    { content: { kind: "form", form: { is: "rename", what: "device", current: "Mac" } } },
    { content: { kind: "form", form: { is: "settings", channel: ID } } },
    { content: { kind: "form", form: { is: "start", channel: ID, bot: ID } } },
    { content: { kind: "form", form: { is: "edit-bot", bot: ID } } },
    {
      content: {
        kind: "issue",
        channel: ID,
        bot: ID,
        thread: "t",
        repository: "a/b",
        about: ABOUT,
      },
    },
    { content: { kind: "reply", title: "t", output: "o" } },
    { content: { kind: "table", text: "|a|", piece: 0, size: 14 } },
    { content: { kind: "composer", channel: ID, thread: "t", panel: false } },
    { content: { kind: "main", channel: ID, thread: "t" } },
    { content: { kind: "main", channel: ID } },
  ],
  "tabs:report": [
    { title: "go · #one · alpha", mark: "unread" },
    { title: "", mark: "waiting" },
    { title: "go", work: "running", status: "verify" },
    { title: "" },
  ],
  "tabs:select": [{ id: 11 }],
  "tabs:close": [{ id: 11 }],
  "tabs:reorder": [{ id: 11, index: 0 }],
  "tabs:tear": [
    { id: 11, x: 120, y: 80 },
    { id: 11, x: -1440, y: -20 },
  ],
  "tabs:join": [{ id: 11 }],
  "window:fit": [{ height: 300 }],
  "window:show-main": [{ channel: ID, thread: "t" }, {}],
  "window:showing-thread": [{ thread: { channel: ID, thread: "t" } }, {}],
  "menu:pop": [
    {
      items: [
        { is: "item", id: "copy", label: "Copy" },
        { is: "item", id: "delete", label: "Delete" },
      ],
    },
    { items: [{ is: "item", id: "copy", label: "Copy" }], at: { x: 12, y: 340 } },
    {
      items: [
        {
          is: "submenu",
          label: "Move to Section",
          items: [
            { is: "item", id: "to-a", label: "A" },
            { is: "item", id: "new", label: "New Section…" },
          ],
        },
        { is: "item", id: "rename", label: "Rename…" },
      ],
    },
  ],
  "clipboard:write": [{ text: "t" }],
  "devices:qr": [{ text: "t" }],
  "dialog:open": [{ purpose: "picture" }],
  "dialog:save": [{ name: "a.txt", bytes: new Uint8Array(1) }],
  "link:open": [{ url: "https://example.com/" }],
  "setup:step": [{ step: "started" }, { step: "done" }, { step: "failed" }],
  "prefs:set": [
    {
      appearance: "Dark",
      menuBarItem: false,
      notifications: true,
      notifyWaiting: true,
      notifyDone: false,
      notifyChecks: true,
      notifyUpdates: true,
      columns: { sidebar: 240, panel: 360 },
      lastChannel: ID,
      read: { floor: 1_795_000_000_000, marks: { [MARKED]: 1_795_000_000_001 } },
      openUsage: [ID],
    },
    {},
  ],
  "login-item:set": [{ on: true }],
  "versions:tell": [
    {
      app: "0.9.0",
      bots: [
        {
          bot: ID,
          served: true,
          unread: false,
          version: "0.17.0",
          build: "abc1234",
          newer: "0.18.0",
          checkFailure: "npm could not reach the registry",
          phase: { kind: "restarting", version: "0.18.0", note: "one did not restart" },
          blocked: "This copy updates outside the chat.",
          blockedKind: "outside",
          relays: [{ name: "relay-a", version: "0.17.0" }],
          old: true,
          refusal: "An update is under way.",
          asking: false,
          question: {
            rows: [
              {
                channel: ID,
                thread: "t-1",
                title: "",
                hold: "a turn is running",
                call: "Bash: ls",
              },
            ],
            more: 2,
            unsent: 1,
          },
        },
      ],
    },
    { bots: [] },
    {
      app: "0.9.0",
      appUpdate: {
        keys: ["1a2b3c4d", "5e6f7a8b"],
        offer: { version: "0.10.0", botMin: "0.17.0", relayMin: "0.17.0" },
        working: false,
        failure: "download",
        swap: "restored",
        done: "0.9.0",
      },
      bots: [],
    },
  ],
  "versions:act": [
    { is: "update", bot: ID },
    { is: "update", bot: ID, restart: "now" },
    { is: "update", bot: ID, restart: "wait" },
    { is: "update", bot: ID, restart: "cancel" },
    { is: "update-app" },
  ],
  "persons:switch": [{ person: "2" }],
  "persons:remove": [{ person: "1" }],
  "persons:tell": [{}, { name: "Sam" }, { name: "Sam", picture: new Uint8Array([1, 2]) }],
  "panel:state": [{ face: "waiting", waiting: 2, canCreate: true }],
  "notify:show": [
    { id: NOTICE, group: THREAD, title: "t", subtitle: "s", body: "b" },
    { id: DONE, group: THREAD, title: "t", subtitle: "", body: "Done" },
  ],
  "notify:remove": [{ ids: [NOTICE, DONE] }],
  "composer:draft": [{ place: { channel: ID } }, { place: COMPOSER_PLACE }],
  "composer:set": [
    {
      place: COMPOSER_PLACE,
      generation: 3,
      text: "a b",
      label: ID,
    },
    { place: { channel: ID }, generation: 0, text: "" },
  ],
  "composer:attach": [
    {
      place: COMPOSER_PLACE,
      name: "a.png",
      type: "image/png",
      bytes: new Uint8Array(3),
      thumbnail: new Uint8Array(2),
    },
    { place: { channel: ID }, name: "a.txt", type: "text/plain", bytes: new Uint8Array(0) },
  ],
  "composer:remove": [{ place: COMPOSER_PLACE, file: "f1" }],
  "composer:send": [
    {
      place: COMPOSER_PLACE,
      generation: 3,
      message: { is: "text", channel: ID, thread: REF, text: "hi" },
      files: ["f1"],
    },
    {
      place: { channel: ID, panel: true },
      generation: 3,
      message: { is: "prompt", channel: ID, bot: ID, text: "Files: /w/a" },
      files: [],
      refs: [{ is: "path", path: "/w/a" }],
    },
    {
      place: COMPOSER_PLACE,
      generation: 3,
      message: {
        is: "prompt",
        channel: ID,
        bot: ID,
        thread: REF,
        text: "do",
        images: [{ name: "a.png" }],
      },
      files: [],
    },
  ],
  "composer:dismiss": [{ place: COMPOSER_PLACE, entry: "e1" }],
  "file:preview": [{ name: "a.pdf", bytes: new Uint8Array(3) }],
  "composer:tick": [
    {
      place: { channel: ID, panel: true },
      source: { bot: ID, folder: "/w" },
      item: { is: "path", path: "/w/a.ts" },
      on: true,
    },
    {
      place: { channel: ID, thread: "t", panel: true },
      source: { bot: ID },
      item: { is: "pull", number: 18, title: "T", url: "https://github.com/o/d/pull/18" },
      on: false,
    },
    {
      place: { channel: ID, panel: true },
      source: { bot: ID, folder: "o/d" },
      item: { is: "issue", number: 4, title: "", url: "" },
      on: true,
    },
    {
      place: { channel: ID, panel: true },
      source: { bot: ID, folder: "o/d" },
      item: { is: "commit", sha: "abc1234", subject: "S" },
      on: true,
    },
  ],
  "composer:address": [
    { place: { channel: ID, panel: true }, label: ID },
    { place: { channel: ID, thread: "t", panel: true }, label: ID },
  ],
  "composer:settled": [{ place: COMPOSER_PLACE, entries: ["e1", "e2"] }],
  "composer:close-update": [{ place: COMPOSER_PLACE }],
  "composer:setup": [{ place: COMPOSER_PLACE, bot: ID }],
  "composer:start": [{ place: COMPOSER_PLACE, bot: ID }],
  "start:send": [
    {},
    { choice: { model: "default", effort: "default", mode: "normal" } },
    { choice: { model: "opus", effort: "high", mode: "bypass", plan: true } },
  ],
};

/** The link's requests that no page has: the phone's main process asks them (iPhone push design 6 and 11.1, local copy design 6). */
export const MAIN_ONLY = ["push:register", "push:leave", "push:read", "copy:save"];

/** What a shape never takes at any node: no kind of value of the shapes in use. */
export const WRONG = [
  null,
  Number.NaN,
  Symbol("wrong"),
  [Symbol("wrong")],
  { constructor: Symbol("x") },
];

/** Every value `good` reaches, as a path from it, so that each can be replaced in a copy. */
export function paths(value: unknown, prefix: (string | number)[] = []): (string | number)[][] {
  if (value instanceof Uint8Array || typeof value !== "object" || value === null) return [prefix];
  const entries = Array.isArray(value) ? value.map((_, i) => i) : Object.keys(value);
  return [prefix, ...entries.flatMap((key) => paths((value as never)[key], [...prefix, key]))];
}

export function at(value: unknown, path: (string | number)[]): Record<string | number, unknown> {
  return path.reduce((node, key) => (node as never)[key], value) as never;
}

/** A copy of `value` with the node at `path` made by `change`, which gets its parent and key. */
export function changed(
  value: unknown,
  path: (string | number)[],
  change: (parent: never, key: never) => void,
) {
  const copy = structuredClone(value);
  if (path.length === 0) {
    const holder = { copy };
    change(holder as never, "copy" as never);
    return holder.copy;
  }
  change(at(copy, path.slice(0, -1)) as never, path[path.length - 1] as never);
  return copy;
}

/** Every wrong argument made from `good`: a wrong value at each node, and an unknown key in each object. */
export function* wrongShapes(
  good: unknown,
  request?: string,
): Generator<{ where: string; bad: unknown }> {
  for (const path of paths(good)) {
    const where = path.join(".");
    const nullable = NULLABLE[request ?? ""]?.includes(where);
    for (const wrong of WRONG) {
      if (wrong === null && nullable) continue;
      yield {
        where,
        bad: changed(good, path, (parent, key) => {
          parent[key] = wrong as never;
        }),
      };
    }
    const node = at(good, path.slice(0, -1));
    const here = path.length === 0 ? good : node[path[path.length - 1] as never];
    if (here instanceof Uint8Array || typeof here !== "object" || here === null) continue;
    if (!Array.isArray(here))
      yield {
        where: `${where} (unknown key)`,
        bad: changed(good, path, (parent, key) => {
          (parent[key] as Record<string, unknown>).unknown = 1;
        }),
      };
  }
}

const CARD_FIELDS = ["name", "description", "picture"];
/** Where `null` is a value and no wrong shape of a request: a card's removal, and a `set` of no folder. */
const NULLABLE: Record<string, string[]> = {
  "channels:send": ["message.folder"],
  "bots:set-card": CARD_FIELDS,
  "bots:card-settled": CARD_FIELDS,
};

/** What a file's window is handed by the main page's viewer: the bytes and what its header draws. */
export const HELD = {
  bytes: new Uint8Array(3),
  name: "a.txt",
  sender: "Mini",
  markName: "Mini",
  isBot: true,
  avatar: new Uint8Array(2),
  line: "src/a.txt",
  read: "3 bytes \u00B7 Read at 10:00",
  note: "Changed after this call (modified 10:01)",
};

/** The `window:open` of a file, which the main window alone sends: so it is no entry of `GOOD`, whose arguments every sender takes. */
export const FILE_OPEN = [
  {
    content: {
      kind: "file",
      channel: ID,
      thread: "t",
      bot: ID,
      source: { is: "sent", blob: ID, name: "a", size: 1, type: "text/plain", at: 1 },
      about: ABOUT,
    },
    held: HELD,
  },
  {
    content: {
      kind: "file",
      channel: ID,
      thread: "",
      bot: ID,
      source: { is: "path", path: "a/b.ts" },
    },
    held: { bytes: new Uint8Array(0), name: "", sender: "", markName: "", isBot: false, line: "" },
  },
];

/** A thread's note, which the main window alone sends: so it is no entry of `GOOD`, whose arguments every sender takes. */
export const NOTE = { message: { is: "note", channel: ID, thread: REF, text: "why" } };

/** A panel request's own fields, which no composer sends and the sender check takes of the main, thread and issue windows alone. */
export const PANEL_FIELDS = {
  sha: "ab".repeat(20),
  item: "pull",
  number: 7,
  title: "Crash",
  body: "",
  by: "Ana",
  template: { file: "bug.yml", oid: "ab".repeat(20) },
  expect: "0.18.0",
  restart: "now",
  answers: { "1": "x", "2": ["a", "b"], "3": [true, false] },
  run: "toolu_1",
  have: "opaque",
  card: {},
  seed: {},
};

export const BOUND = ["issue"] as const;
export const OWN = { channel: ID, bot: ID };
/** What the bound issue page sends, and the panel it names. */
export const FORM = {
  issue: {
    is: "control",
    channel: ID,
    bot: ID,
    files: [],
    panel: "issue",
  },
} as const;
export const PANEL = { issue: "issue" } as const;
