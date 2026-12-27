/**
 * The main process's handlers (`desktop/main/handlers.ts`), on fakes of the two things they reach:
 * the window manager and the system (Electron's dialogs, menu, clipboard and browser). Each handler
 * has its happy path; each rule of the main process (the link's scheme, the path, the names, what a
 * refusal says) has its refusals.
 */
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  type Content,
  type Events,
  type Held,
  type MenuItem,
  REQUESTS,
  type Results,
  WINDOWS,
} from "../../app/host-interface.ts";
import type { Drafts } from "../../app/main/composer-drafts.ts";
import type { Setups } from "../../app/main/composer-setup.ts";
import type { Starts } from "../../app/main/composer-start.ts";
import { Refusal, type Sender } from "../../app/main/router.ts";
import {
  createMainHandlers,
  type LoginItem,
  type System,
  type Windows,
} from "../../desktop/main/handlers.ts";
import { createPrefs } from "../../desktop/main/prefs.ts";
import { tempDirSync } from "../support/temp.ts";
import { NOTICE, THREAD } from "./good-arguments.ts";

const from: Sender = { id: 7, kind: "main", binding: null };
const ID = "ab".repeat(32);
/** The argument of a request that takes none: the router passes nothing. */
const NONE = undefined as never;
/** What no refusal may say: a marker inside an argument. */
const MARK = "mkmark-secret";

/** Handlers over fakes that record every call, and the answers a test sets. */
function harness(stageName?: () => string) {
  const folder = tempDirSync("pardner-test-handlers-");
  const calls: [string, ...unknown[]][] = [];
  const delivered: [string, unknown][] = [];
  const answers = {
    take: null as Content | null,
    held: null as Held | null,
    opened: undefined as Awaited<ReturnType<Windows["open"]>>,
    menu: null as number | null,
    files: [] as string[],
    savePath: undefined as string | undefined,
    login: "not-registered" as LoginItem,
    access: "undecided" as Results["notifications:access"],
  };
  const windows: Windows = {
    showsThread: (id, thread) => void calls.push(["showsThread", id, thread]),
    open: async (content, held) => {
      calls.push(["open", content, held]);
      return answers.opened;
    },
    takeHeld: (id) => {
      calls.push(["takeHeld", id]);
      return answers.held;
    },
    take: (id) => {
      calls.push(["take", id]);
      return answers.take;
    },
    fit: (id, height) => void calls.push(["fit", id, height]),
    close: (id) => void calls.push(["close", id]),
    attach: (id) => void calls.push(["attach", id]),
    report: (id, reported) => void calls.push(["report", id, reported]),
    selectTab: (from, id) => void calls.push(["selectTab", from, id]),
    closeTab: (from, id) => void calls.push(["closeTab", from, id]),
    reorderTab: (from, id, index) => void calls.push(["reorderTab", from, id, index]),
    tearTab: (from, id, x, y) => void calls.push(["tearTab", from, id, x, y]),
    joinTab: (from, id) => void calls.push(["joinTab", from, id]),
    setupWindow: () => undefined,
    startWindow: () => undefined,
    showMain: async (target) => void calls.push(["showMain", target]),
  };
  const system: System = {
    openInBrowser: async (url) => void calls.push(["openInBrowser", url]),
    writeText: async (text) => void calls.push(["writeText", text]),
    showEmoji: () => void calls.push(["showEmoji"]),
    pickFiles: async (id, purpose) => {
      calls.push(["pickFiles", id, purpose]);
      return answers.files;
    },
    pickSavePath: async (id, name) => {
      calls.push(["pickSavePath", id, name]);
      return answers.savePath;
    },
    previewFile: () => assert.fail("the previews call the system, the handlers do not"),
    closePreview: () => assert.fail("the previews call the system, the handlers do not"),
    print: (id) => {
      calls.push(["print", id]);
      return job;
    },
    secureInput: () => assert.fail("the windows call the system, the handlers do not"),
    popMenu: async (id, labels, at) => {
      calls.push(at === undefined ? ["popMenu", id, labels] : ["popMenu", id, labels, at]);
      return answers.menu;
    },
    loginItem: () => answers.login,
    appearance: (value: string) => void calls.push(["system.appearance", value]),
    askReopen: () => assert.fail("the app asks at its start, the handlers do not"),
    setLoginItem: (on) => {
      calls.push(["setLoginItem", on]);
      answers.login = on ? "enabled" : "not-registered";
      return answers.login;
    },
  };
  // The print job's end, which a test says.
  let endPrint = () => {};
  const job = new Promise<void>((resolve) => {
    endPrint = resolve;
  });
  const pictures = {
    convert: async (bytes: Uint8Array) => {
      calls.push(["pictures.convert", bytes]);
      return { is: "refused" as const, why: "too-small" as const };
    },
  };
  const prefs = createPrefs(join(folder, "data", "prefs.json"));
  const router = {
    deliver: (event: keyof Events, payload: unknown) => void delivered.push([event, payload]),
  };
  // The store of drafts answers with its method's name, and records the sender and the argument it was given.
  const drafts = Object.fromEntries(
    [
      "draft",
      "set",
      "attach",
      "remove",
      "send",
      "dismiss",
      "settled",
      "pick",
      "move",
      "tick",
      "address",
    ].map((name) => [
      name,
      (sender: Sender, argument: unknown) => {
        calls.push([`drafts.${name}`, sender, argument]);
        return `answer:${name}`;
      },
    ]),
  ) as unknown as Drafts;
  // The set-up flow of the composer's held message records what the handlers tell it.
  const setups: Setups = {
    ask: async (sender, argument) => {
      calls.push(["setups.ask", sender, argument]);
      return { is: "opened" };
    },
    opened: (sender, channel, bot) => void calls.push(["setups.opened", sender, channel, bot]),
    step: (window, step) => void calls.push(["setups.step", window, step]),
  };
  // The message window's flow records what the handlers tell it.
  const starts: Starts = {
    ask: async (sender, argument) => {
      calls.push(["starts.ask", sender, argument]);
      return { is: "opened" };
    },
    send: (sender, argument) => {
      calls.push(["starts.send", sender, argument]);
      return { is: "sent" };
    },
    closed: (id) => void calls.push(["starts.closed", id]),
  };
  // The addon's picture of a text, which it may refuse as the real one does.
  const qrCode = (text: string) => {
    calls.push(["qrCode", text]);
    if (text === MARK) throw new Refusal("devices:qr", "not drawn");
    return new Uint8Array([137, 80]);
  };
  const previews = {
    show: async (id: number, name: string, bytes: Uint8Array) =>
      void calls.push(["previews.show", id, name, bytes]),
    close: (id: number) => void calls.push(["previews.close", id]),
  };
  const menuBar = {
    state: (state: unknown) => void calls.push(["menuBar.state", state]),
    shown: (on: boolean) => void calls.push(["menuBar.shown", on]),
    hidePanel: () => void calls.push(["menuBar.hidePanel"]),
  };
  const appMenu = {
    canCreate: (on: boolean) => void calls.push(["appMenu.canCreate", on]),
    appearance: (value: string) => void calls.push(["appMenu.appearance", value]),
  };
  const notifications = {
    show: (note: unknown) => void calls.push(["show", note]),
    remove: (ids: readonly string[]) => void calls.push(["remove", ids]),
    delivered: async () => [NOTICE],
    access: () => answers.access,
    enable: () => void calls.push(["enable"]),
  };
  const versions = {
    tell: (state: unknown) => void calls.push(["versions.tell", state]),
    act: (asked: unknown) => void calls.push(["versions.act", asked]),
    master: (on: boolean) => void calls.push(["versions.master", on]),
  };
  const persons = {
    switchTo: async (person: string) => void calls.push(["persons.switchTo", person]),
    add: async () => {
      calls.push(["persons.add"]);
      return true;
    },
    remove: async (person: string) => void calls.push(["persons.remove", person]),
    tell: (who: unknown) => void calls.push(["persons.tell", who]),
  };
  const handlers = createMainHandlers({
    persons,
    windows,
    system,
    pictures,
    previews,
    qrCode,
    prefs,
    router,
    drafts,
    setups,
    starts,
    menuBar,
    appMenu,
    notifications,
    versions,
    stageName,
  });
  return { handlers, calls, delivered, answers, folder, endPrint };
}

const refusal = (channel: string, cause: string) => (error: unknown) => {
  assert.ok(error instanceof Refusal);
  assert.equal(error.message, `refused: ${channel} (${cause})`);
  return true;
};

/** The iPhone's requests: the Mac has no share sheet or scanner of the kind, and no window of it may ask. */
const PHONES = ["share:open", "qr:scan"] as const;

test("the table has a method for each request the main process answers, but the app's own and the iPhone's", () => {
  const wanted = Object.entries(REQUESTS)
    .filter(([, request]) => request.to === "main" && request.as !== "appInfo")
    .filter(([channel]) => !(PHONES as readonly string[]).includes(channel))
    .map(([, request]) => request.as)
    .sort();
  assert.deepEqual(Object.keys(harness().handlers).sort(), wanted);
  // And reading a join code, which the link answers: the Mac's pairing screens offer none of the three.
  for (const channel of [...PHONES, "pairing:read-code"])
    assert.deepEqual(
      Object.entries(WINDOWS)
        .filter(([, window]) => (window.may as readonly string[]).includes(channel))
        .map(([kind]) => kind),
      ["phone"],
      channel,
    );
});

test("the notifications' messages go to the notifications, whose delivered ids are the answer", async () => {
  const { handlers, calls, delivered } = harness();
  const notice = { id: NOTICE, group: THREAD, title: "t", subtitle: "", body: "" };
  handlers.showNotification(from, notice);
  handlers.removeNotifications(from, { ids: [NOTICE] });
  assert.deepEqual(await handlers.deliveredNotifications(from, NONE), [NOTICE]);
  assert.deepEqual(calls, [
    ["show", notice],
    ["remove", [NOTICE]],
  ]);
  assert.deepEqual(delivered, []);
});

test("the versions' messages go to the versions store", async () => {
  const { handlers, calls } = harness();
  const state = { app: "0.9.0", bots: [] };
  handlers.tellVersions(from, state);
  handlers.actVersions(from, { is: "update", bot: ID });
  assert.deepEqual(calls, [
    ["versions.tell", state],
    ["versions.act", { is: "update", bot: ID }],
  ]);
});

test("the panel's word on the master switch reaches the versions store, and on it the notifications; a state without it says nothing", async () => {
  const { handlers, calls } = harness();
  const panel: Sender = { id: 9, kind: "menu-panel", binding: null };
  const state = { face: "idle", waiting: 0, canCreate: true } as const;
  await handlers.panelState(panel, state);
  await handlers.panelState(panel, { ...state, notifications: false });
  await handlers.panelState(panel, { ...state, notifications: true });
  assert.deepEqual(
    calls.filter(([name]) => name === "versions.master" || name === "enable"),
    [["versions.master", false], ["versions.master", true], ["enable"]],
  );
});

test("the panel's state goes to the menu bar and the application menu, and a stored setting is followed", async () => {
  const { handlers, calls } = harness();
  const panel: Sender = { id: 9, kind: "menu-panel", binding: null };
  const state = { face: "waiting", waiting: 2, canCreate: true } as const;
  await handlers.panelState(panel, state);
  await handlers.setPrefs(from, { menuBarItem: false });
  await handlers.setPrefs(from, { appearance: "Dark" });
  await handlers.setPrefs(from, { menuBarItem: true });
  assert.deepEqual(calls, [
    ["menuBar.state", state],
    ["appMenu.canCreate", true],
    // Each change says where the item and the appearance stand; one that stands there already changes nothing.
    ["system.appearance", "System"],
    ["menuBar.shown", false],
    ["appMenu.appearance", "System"],
    ["system.appearance", "Dark"],
    ["menuBar.shown", false],
    ["appMenu.appearance", "Dark"],
    ["system.appearance", "Dark"],
    ["menuBar.shown", true],
    ["appMenu.appearance", "Dark"],
  ]);
});

test("a press in the panel that opens a window hides the panel, and no other window's does", async () => {
  const { handlers, calls } = harness();
  const panel: Sender = { id: 9, kind: "menu-panel", binding: null };
  const settings: Content = { kind: "settings" };
  await handlers.openWindow(panel, { content: settings });
  await handlers.showMain(panel, { channel: ID });
  await handlers.showMain(panel, {});
  await handlers.openWindow(from, { content: settings });
  await handlers.showMain(from, {});
  assert.deepEqual(
    calls.map(([what]) => what),
    [
      ...["menuBar.hidePanel", "open", "menuBar.hidePanel", "showMain"],
      ...["menuBar.hidePanel", "showMain", "open", "showMain"],
    ],
  );
});

test("a window opens with its content, and a file's with what the viewer holds beside it", async () => {
  const { handlers, calls } = harness();
  const settings: Content = { kind: "settings", pane: "Relay" };
  // A call's path is as the agent wrote it, often relative: the main process reads no such file.
  const file: Extract<Content, { kind: "file" }> = {
    kind: "file",
    channel: ID,
    thread: "t",
    bot: ID,
    source: { is: "path", path: "src/ünï cödé/a b.txt" },
  };
  const held = {
    bytes: new Uint8Array([1]),
    name: "a b.txt",
    sender: "Mini",
    markName: "Mini",
    isBot: true,
    line: "",
  };
  await handlers.openWindow(from, { content: settings });
  await handlers.openWindow(from, { content: file, held });
  assert.deepEqual(calls, [
    ["open", settings, undefined],
    ["open", file, held],
  ]);
});

test("a preview and its close go to the previews with the window that asked", async () => {
  const { handlers, calls } = harness();
  const bytes = new Uint8Array([1]);
  await handlers.previewFile(from, { name: "a.pdf", bytes });
  await handlers.closePreview(from, NONE);
  assert.deepEqual(calls, [
    ["previews.show", from.id, "a.pdf", bytes],
    ["previews.close", from.id],
  ]);
});

test("a print is answered when the job has ended, not before, for the window that asked", async () => {
  const { handlers, calls, endPrint } = harness();
  let answered = false;
  const asked = Promise.resolve(handlers.printWindow(from, NONE)).then(() => {
    answered = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(answered, false, "the page keeps the key out of the document until the answer");
  endPrint();
  await asked;
  assert.deepEqual(calls, [["print", from.id]]);
});

test("a picture to convert goes to the converter, and its answer back", async () => {
  const { handlers, calls } = harness();
  const bytes = new Uint8Array([1, 2]);
  const answer = await handlers.convertPicture(
    { id: 9, kind: "settings", binding: null },
    { bytes },
  );
  assert.deepEqual(answer, { is: "refused", why: "too-small" });
  assert.deepEqual(calls, [["pictures.convert", bytes]]);
});

test("the text of a join code is drawn by the addon, and its refusal goes back to the page", async () => {
  const { handlers, calls } = harness();
  const settings: Sender = { id: 9, kind: "settings", binding: null };
  assert.deepEqual(
    await handlers.deviceQr(settings, { text: "a code" }),
    new Uint8Array([137, 80]),
  );
  assert.deepEqual(calls, [["qrCode", "a code"]]);
  assert.throws(() => handlers.deviceQr(settings, { text: MARK }), /refused: devices:qr/);
});

test("a window pulls what was held for it", () => {
  const { handlers, calls, answers } = harness();
  answers.held = {
    bytes: new Uint8Array([1]),
    name: "a",
    sender: "",
    markName: "",
    isBot: false,
    line: "",
  };
  const file: Sender = { id: 11, kind: "file", binding: null };
  assert.equal(handlers.windowHeld(file, NONE), answers.held);
  assert.deepEqual(calls, [["takeHeld", 11]]);
});

test("an ask to open answers what the windows did", async () => {
  const { handlers, answers } = harness();
  const content: Content = {
    kind: "form",
    form: { is: "setup", channel: ID, bot: ID, mode: "first" },
  };
  for (const opened of [
    { is: "opened" },
    { is: "setting-up" },
    { is: "busy" },
    undefined,
  ] as const) {
    answers.opened = opened;
    assert.deepEqual(await handlers.openWindow(from, { content }), opened);
  }
});

test("a window pulls its content, fits to its page's height, closes and shows the main window", async () => {
  const { handlers, calls, answers, delivered } = harness();
  answers.take = { kind: "table", text: "t", piece: 0, size: 12 };
  assert.deepEqual(handlers.windowContent(from, NONE), answers.take);
  await handlers.fitWindow(from, { height: 321 });
  await handlers.closeWindow(from, NONE);
  assert.deepEqual(calls, [
    ["take", 7],
    ["fit", 7, 321],
    ["close", 7],
  ]);
  calls.length = 0;
  await handlers.showMain(from, {});
  await handlers.showMain(from, { channel: ID });
  await handlers.showMain(from, { channel: ID, thread: "t1" });
  await handlers.showMain(from, { channel: ID, thread: "t1", inChannel: true });
  await handlers.showMain(from, { channel: ID, thread: "t1", inChannel: false });
  // With no channel there is no content to carry it.
  await handlers.showMain(from, { inChannel: true });
  // The thread to show is the main window's content, which its page pulls: no event carries it.
  assert.deepEqual(calls, [
    ["showMain", undefined],
    ["showMain", { kind: "main", channel: ID }],
    ["showMain", { kind: "main", channel: ID, thread: "t1" }],
    ["showMain", { kind: "main", channel: ID, thread: "t1", inChannel: true }],
    ["showMain", { kind: "main", channel: ID, thread: "t1", inChannel: false }],
    ["showMain", undefined],
  ]);
  assert.deepEqual(delivered, []);
});

test("a thread window's attach reaches the windows with the window that asked", async () => {
  const { handlers, calls } = harness();
  await handlers.attachThread(from, NONE);
  assert.deepEqual(calls, [["attach", from.id]]);
});

test("a window's requests for its tabs reach the windows with the page that asked and the tab it names", async () => {
  const { handlers, calls } = harness();
  await handlers.selectTab(from, { id: 11 });
  await handlers.closeTab(from, { id: 12 });
  await handlers.reorderTab(from, { id: 13, index: 2 });
  await handlers.tearTab(from, { id: 14, x: -30, y: 40 });
  await handlers.joinTab(from, { id: 15 });
  assert.deepEqual(calls, [
    ["selectTab", from.id, 11],
    ["closeTab", from.id, 12],
    ["reorderTab", from.id, 13, 2],
    ["tearTab", from.id, 14, -30, 40],
    ["joinTab", from.id, 15],
  ]);
});

test("a menu answers the id of the item chosen, and null when none or nothing was", async () => {
  const { handlers, calls, answers } = harness();
  const items = [
    { is: "item", id: "open", label: "Open" },
    { is: "item", id: "delete", label: "Delete" },
  ] as const;
  answers.menu = 1;
  assert.equal(await handlers.popMenu(from, { items: [...items] }), "delete");
  assert.deepEqual(calls[0], [
    "popMenu",
    7,
    [
      { label: "Open", enabled: true },
      { label: "Delete", enabled: true },
    ],
  ]);
  answers.menu = 0;
  assert.equal(await handlers.popMenu(from, { items: [...items] }), "open");
  for (const chosen of [null, 2, -1]) {
    answers.menu = chosen;
    assert.equal(await handlers.popMenu(from, { items: [...items] }), null, String(chosen));
  }
  calls.length = 0;
  assert.equal(await handlers.popMenu(from, { items: [] }), null);
  assert.deepEqual(calls, [], "no menu with nothing in it");
});

test("a menu's point reaches the system, and a menu with none is left to open at the pointer", async () => {
  const { handlers, calls, answers } = harness();
  const items: MenuItem[] = [{ is: "item", id: "open", label: "Open" }];
  answers.menu = 0;
  await handlers.popMenu(from, { items, at: { x: 12, y: 340 } });
  await handlers.popMenu(from, { items });
  assert.deepEqual(calls, [
    ["popMenu", 7, [{ label: "Open", enabled: true }], { x: 12, y: 340 }],
    ["popMenu", 7, [{ label: "Open", enabled: true }]],
  ]);
});

test("an entry's check reaches the system, and an entry that says nothing of it has none", async () => {
  const { handlers, calls, answers } = harness();
  answers.menu = 1;
  const items: MenuItem[] = [
    { is: "item", id: "0", label: "api", checked: false },
    { is: "item", id: "1", label: "web", checked: true },
    { is: "item", id: "2", label: "Plain" },
  ];
  assert.equal(await handlers.popMenu(from, { items }), "1");
  assert.deepEqual(calls, [
    [
      "popMenu",
      7,
      [
        { label: "api", enabled: true, checked: false },
        { label: "web", enabled: true, checked: true },
        { label: "Plain", enabled: true },
      ],
    ],
  ]);
});

test("a submenu is shown with its own entries, and the index chosen counts every entry of the menu, a submenu's in place of itself", async () => {
  const { handlers, calls, answers } = harness();
  const items: MenuItem[] = [
    { is: "item", id: "rename", label: "Rename…" },
    {
      is: "submenu",
      label: "Move to Section",
      items: [
        { is: "item", id: "to-a", label: "A" },
        { is: "item", id: "new", label: "New Section…" },
      ],
    },
    { is: "item", id: "delete", label: "Delete" },
  ];
  const choose = async (index: number | null) => {
    answers.menu = index;
    return handlers.popMenu(from, { items });
  };
  assert.equal(await choose(0), "rename");
  assert.deepEqual(calls[0], [
    "popMenu",
    7,
    [
      { label: "Rename…", enabled: true },
      {
        label: "Move to Section",
        enabled: true,
        items: [
          { label: "A", enabled: true },
          { label: "New Section…", enabled: true },
        ],
      },
      { label: "Delete", enabled: true },
    ],
  ]);
  assert.equal(await choose(1), "to-a");
  assert.equal(await choose(2), "new");
  assert.equal(await choose(3), "delete");
  // Nothing, and an index past the entries, answer nothing.
  for (const chosen of [null, 4, -1, 1.5]) assert.equal(await choose(chosen), null, String(chosen));
  // A menu of a submenu alone is a menu.
  answers.menu = 0;
  const alone: MenuItem[] = [
    { is: "submenu", label: "S", items: [{ is: "item", id: "x", label: "X" }] },
  ];
  assert.equal(await handlers.popMenu(from, { items: alone }), "x");
});

test("an entry that is off is shown off and answers nothing, and so does every entry of a submenu that is off", async () => {
  const { handlers, calls, answers } = harness();
  const items: MenuItem[] = [
    { is: "item", id: "rename", label: "Rename…", enabled: false },
    { is: "item", id: "copy", label: "Copy", enabled: true },
    {
      is: "submenu",
      label: "Move",
      items: [
        { is: "item", id: "a", label: "A" },
        { is: "item", id: "b", label: "B", enabled: false },
      ],
    },
    {
      is: "submenu",
      label: "Off",
      enabled: false,
      items: [{ is: "item", id: "c", label: "C" }],
    },
  ];
  const choose = async (index: number) => {
    answers.menu = index;
    return handlers.popMenu(from, { items });
  };
  await choose(0);
  assert.deepEqual(calls[0]?.[2], [
    { label: "Rename…", enabled: false },
    { label: "Copy", enabled: true },
    {
      label: "Move",
      enabled: true,
      items: [
        { label: "A", enabled: true },
        { label: "B", enabled: false },
      ],
    },
    { label: "Off", enabled: false, items: [{ label: "C", enabled: true }] },
  ]);
  // The system never answers an entry that is off, but a seam that did would be told nothing was chosen.
  assert.equal(await choose(0), null, "an item that is off");
  assert.equal(await choose(1), "copy");
  assert.equal(await choose(2), "a");
  assert.equal(await choose(3), null, "an item of a submenu that is off, itself off");
  assert.equal(await choose(4), null, "an item that is on, in a submenu that is off");
});

test("the clipboard gets the text, and the emoji panel is asked for", async () => {
  const { handlers, calls } = harness();
  await handlers.writeClipboard(from, { text: "héllo\n\0" });
  handlers.showEmoji(from, NONE);
  assert.deepEqual(calls, [["writeText", "héllo\n\0"], ["showEmoji"]]);
});

test("a link opens as the normalised address, and every other scheme is refused without a word of it", async () => {
  const { handlers, calls } = harness();
  await handlers.openLink(from, { url: " HTTPS://Example.com/a b " });
  await handlers.openLink(from, { url: "http://example.com" });
  assert.deepEqual(calls, [
    ["openInBrowser", "https://example.com/a%20b"],
    ["openInBrowser", "http://example.com/"],
  ]);
  calls.length = 0;
  for (const url of [
    `file:///etc/${MARK}`,
    `javascript:alert('${MARK}')`,
    `data:text/html,${MARK}`,
    `x-${MARK}:1`,
    MARK,
  ])
    await assert.rejects(
      async () => handlers.openLink(from, { url }),
      (error: unknown) => {
        refusal("link:open", "not allowed")(error);
        assert.equal((error as Error).message.includes(MARK), false);
        return true;
      },
    );
  assert.deepEqual(calls, [], "the system's browser never heard of them");
});

test("the open panel answers the chosen files with their bytes, null when cancelled", async () => {
  const { handlers, calls, answers, folder } = harness();
  mkdirSync(join(folder, "f"));
  writeFileSync(join(folder, "f", "a.png"), "png");
  writeFileSync(join(folder, "f", "b.txt"), "text");
  answers.files = [join(folder, "f", "a.png"), join(folder, "f", "b.txt")];
  const got = (await handlers.openPanel(from, { purpose: "attachments" })) as {
    name: string;
    type: string;
    bytes: Uint8Array;
  }[];
  assert.deepEqual(
    got?.map((file) => [file.name, file.type, Buffer.from(file.bytes).toString()]),
    [
      ["a.png", "image/png", "png"],
      ["b.txt", "text/plain", "text"],
    ],
  );
  assert.deepEqual(calls, [["pickFiles", 7, "attachments"]]);
  answers.files = [];
  assert.equal(await handlers.openPanel(from, { purpose: "picture" }), null);
  assert.deepEqual(calls[1], ["pickFiles", 7, "picture"]);
  answers.files = [join(folder, "f")]; // a folder: refused whole, with no path in the answer
  await assert.rejects(
    async () => handlers.openPanel(from, { purpose: "attachments" }),
    (error: unknown) => {
      refusal("dialog:open", "not a regular file")(error);
      assert.equal((error as Error).message.includes(folder), false);
      return true;
    },
  );
});

test("an unreadable chosen file and a settings write that fails reach the page with no path", async () => {
  const { handlers, calls, delivered, answers, folder } = harness();
  const file = join(folder, "private-folder", "unreadable.txt");
  mkdirSync(join(folder, "private-folder"));
  writeFileSync(file, "x");
  chmodSync(file, 0o000);
  answers.files = [file];
  await assert.rejects(
    async () => handlers.openPanel(from, { purpose: "attachments" }),
    (error: unknown) => {
      refusal("dialog:open", "not read")(error);
      assert.equal((error as Error).message.includes("private-folder"), false);
      return true;
    },
  );
  // A file where the settings' folder should be: the settings cannot be written, and nothing is announced.
  writeFileSync(join(folder, "data"), "");
  await assert.rejects(
    async () => handlers.setPrefs(from, { appearance: "Dark" }),
    (error: unknown) => {
      refusal("prefs:set", "not saved")(error);
      assert.equal((error as Error).message.includes(folder), false);
      return true;
    },
  );
  assert.deepEqual(delivered, []);
  assert.ok(
    !calls.some(([what]) =>
      ["system.appearance", "menuBar.shown", "appMenu.appearance"].includes(what as string),
    ),
    "nor is the theme, the item or the menu changed",
  );
});

test("the save panel replaces the chosen file whole: its mode stays, no temporary file is left, a long name", async () => {
  const { handlers, answers, folder } = harness();
  mkdirSync(join(folder, "out"));
  const target = join(folder, "out", "existing.bin");
  writeFileSync(target, "old");
  chmodSync(target, 0o640);
  answers.savePath = target;
  await handlers.savePanel(from, { name: "a", bytes: new Uint8Array([9]) });
  assert.deepEqual([...readFileSync(target)], [9]);
  assert.equal(statSync(target).mode & 0o777, 0o640, "the mode of the replaced file stays");
  // A name at the file system's limit: a staged `<name>.<uuid>.tmp` beside it would be too long.
  const long = join(folder, "out", `${"a".repeat(250)}.b`);
  answers.savePath = long;
  assert.equal(await handlers.savePanel(from, { name: "a", bytes: new Uint8Array([7]) }), true);
  assert.deepEqual([...readFileSync(long)], [7]);
  assert.deepEqual(readdirSync(join(folder, "out")).sort(), [
    `${"a".repeat(250)}.b`,
    "existing.bin",
  ]);
});

test("a saved file has no exec bit, over an executable one too: its other bits stay", async () => {
  const { handlers, answers, folder } = harness();
  mkdirSync(join(folder, "out"));
  for (const [before, after] of [
    [0o755, 0o644],
    [0o700, 0o600],
    [0o751, 0o640],
    [0o111, 0o000],
  ] as const) {
    const target = join(folder, "out", `run-${before.toString(8)}.sh`);
    writeFileSync(target, "old");
    chmodSync(target, before);
    answers.savePath = target;
    await handlers.savePanel(from, { name: "a", bytes: new Uint8Array([35, 33]) });
    assert.equal(statSync(target).mode & 0o7777, after, before.toString(8));
  }
  // Through a symlink to an executable file, whose mode the new file would take.
  const run = join(folder, "out", "run.sh");
  const link = join(folder, "out", "link.sh");
  writeFileSync(run, "old");
  chmodSync(run, 0o755);
  symlinkSync(run, link);
  answers.savePath = link;
  await handlers.savePanel(from, { name: "a", bytes: new Uint8Array([1]) });
  assert.equal(statSync(link).mode & 0o111, 0);
  // A new file takes the umask's mode, which gives a plain file no exec bit.
  const fresh = join(folder, "out", "new.sh");
  answers.savePath = fresh;
  await handlers.savePanel(from, { name: "a", bytes: new Uint8Array([1]) });
  assert.equal(statSync(fresh).mode & 0o111, 0);
});

test("a save that fails leaves the existing file as it was and no temporary file", async () => {
  const { handlers, answers, folder } = harness();
  const out = join(folder, "out");
  mkdirSync(out);
  const target = join(out, "report.txt");
  writeFileSync(target, "the person's existing work");
  answers.savePath = target;
  const save = async () => handlers.savePanel(from, { name: "a", bytes: new Uint8Array(64) });
  const notSaved = (error: unknown) => {
    refusal("dialog:save", "not saved")(error);
    assert.equal((error as Error).message.includes(folder), false);
    return true;
  };
  // The staged file cannot be made (a folder that takes no new file): a write in place would
  // have emptied the target and written the new bytes anyway, so only a staged write fails here.
  chmodSync(out, 0o555);
  try {
    await assert.rejects(save, notSaved);
  } finally {
    chmodSync(out, 0o755);
  }
  assert.equal(readFileSync(target, "utf8"), "the person's existing work");
  assert.deepEqual(readdirSync(out), ["report.txt"]);
  // The staged file is made but cannot take the place of the target (a folder is there): it goes.
  const taken = join(out, "taken");
  mkdirSync(join(taken, "inside"), { recursive: true });
  answers.savePath = taken;
  await assert.rejects(save, notSaved);
  assert.deepEqual(readdirSync(out).sort(), ["report.txt", "taken"]);
});

test("a save over a symlink replaces the link, as the settings' rename does, and the target of the link stays", async () => {
  const { handlers, answers, folder } = harness();
  mkdirSync(join(folder, "out"));
  const real = join(folder, "out", "real.txt");
  const link = join(folder, "out", "link.txt");
  writeFileSync(real, "kept");
  symlinkSync(real, link);
  answers.savePath = link;
  await handlers.savePanel(from, { name: "a", bytes: new Uint8Array([5]) });
  assert.equal(lstatSync(link).isSymbolicLink(), false);
  assert.deepEqual([...readFileSync(link)], [5]);
  assert.equal(readFileSync(real, "utf8"), "kept");
});

test("the save panel is offered a name with no folder, writes the bytes to the place chosen and says so", async () => {
  const { handlers, calls, answers, folder } = harness();
  mkdirSync(join(folder, "out")); // the panel's folder exists
  const target = join(folder, "out", "ünï.bin");
  answers.savePath = target;
  assert.equal(
    await handlers.savePanel(from, { name: "../x/a.bin", bytes: new Uint8Array([1, 2]) }),
    true,
  );
  assert.deepEqual(calls, [["pickSavePath", 7, ".._x_a.bin"]]);
  assert.deepEqual([...readFileSync(target)], [1, 2]);
  answers.savePath = undefined;
  assert.equal(await handlers.savePanel(from, { name: "a", bytes: new Uint8Array(1) }), false);
  // A place that cannot be written: the answer is a refusal that names no path.
  answers.savePath = join(folder, "out", "ünï.bin", "inside");
  await assert.rejects(
    async () => handlers.savePanel(from, { name: "a", bytes: new Uint8Array(1) }),
    (error: unknown) => {
      refusal("dialog:save", "not saved")(error);
      assert.equal((error as Error).message.includes(folder), false);
      return true;
    },
  );
});

test("the settings are read, changed, kept and announced to every window", async () => {
  const { handlers, delivered } = harness();
  assert.equal((await handlers.prefs(from, NONE)).appearance, "System");
  await handlers.setPrefs(from, { appearance: "Dark", columns: { panel: 300 } });
  const now = await handlers.prefs(from, NONE);
  assert.equal(now.appearance, "Dark");
  assert.deepEqual(delivered, [["prefs:changed", now]]);
  await handlers.setPrefs(from, { notifyDone: false });
  assert.equal(delivered.length, 2);
  assert.deepEqual((delivered[1]?.[1] as typeof now | undefined)?.columns, { panel: 300 });
});

test("the login item is read and set, and the notification access is what the notifications met", async () => {
  const { handlers, calls, answers } = harness();
  assert.equal(handlers.loginItem(from, NONE), "not-registered");
  assert.equal(handlers.setLoginItem(from, { on: true }), "enabled");
  answers.login = "requires-approval";
  assert.equal(handlers.loginItem(from, NONE), "requires-approval");
  assert.deepEqual(calls, [["setLoginItem", true]]);
  assert.equal(await handlers.notificationAccess(from, NONE), "undecided");
  answers.access = "refused";
  assert.equal(await handlers.notificationAccess(from, NONE), "refused");
});

test("a save whose stage name is taken fails and leaves the other file where it was", async () => {
  const { handlers, answers, folder } = harness(() => ".taken.tmp");
  const target = join(folder, "report.txt");
  const other = join(folder, ".taken.tmp");
  writeFileSync(other, "another program's file");
  answers.savePath = target;
  await assert.rejects(
    async () => handlers.savePanel(from, { name: "a", bytes: new Uint8Array(3) }),
    refusal("dialog:save", "not saved"),
  );
  assert.equal(readFileSync(other, "utf8"), "another program's file");
  assert.equal(existsSync(target), false);
});

test("each of the composer's requests is the store's: it gets the sender and the argument, and its answer goes back whole", async () => {
  const { handlers, calls } = harness();
  const argument = { place: { channel: ID } } as never;
  const table = [
    ["draft", "draft"],
    ["setDraft", "set"],
    ["attach", "attach"],
    ["removeFile", "remove"],
    ["sendDraft", "send"],
    ["dismiss", "dismiss"],
    ["settled", "settled"],
    ["tickDraft", "tick"],
    ["addressDraft", "address"],
  ] as const;
  for (const [method, store] of table) {
    calls.length = 0;
    assert.equal(await handlers[method](from, argument), `answer:${store}`, method);
    assert.deepEqual(calls, [[`drafts.${store}`, from, argument]], method);
  }
});

test("a set-up's step is told to the flow of the held message with the id of its window", () => {
  const { handlers, calls } = harness();
  const other = "cd".repeat(32);
  const window: Sender = { id: 9, kind: "form", binding: { channel: ID, bot: other } };
  for (const step of ["started", "failed", "done"] as const) handlers.setupStep(window, { step });
  assert.deepEqual(
    calls.map(([name, ...rest]) => [name, ...rest]),
    ["started", "failed", "done"].map((step) => ["setups.step", 9, step]),
  );
});

test("composer:start and start:send are the start flow's, answered whole, with the sender the router checked", async () => {
  const { handlers, calls } = harness();
  const ask = { place: { channel: ID }, bot: "cd".repeat(32) };
  assert.deepEqual(await handlers.askStart(from, ask), { is: "opened" });
  const window: Sender = { id: 9, kind: "form", binding: { channel: ID } };
  const choice = { model: "opus", effort: "high", mode: "plan" as const };
  assert.deepEqual(handlers.sendStart(window, { choice }), { is: "sent" });
  assert.deepEqual(calls, [
    ["starts.ask", from, ask],
    ["starts.send", window, { choice }],
  ]);
});

test("composer:setup is the flow's ask, answered whole, and a first set-up opened by a window is noted with its asker", async () => {
  const { handlers, calls, answers } = harness();
  const ask = { place: { channel: ID }, bot: "cd".repeat(32) };
  assert.deepEqual(await handlers.askSetup(from, ask), { is: "opened" });
  assert.deepEqual(calls, [["setups.ask", from, ask]]);
  calls.length = 0;
  const setup = (mode: "first" | "change"): Extract<Content, { kind: "form" }> => ({
    kind: "form",
    form: { is: "setup", channel: ID, bot: ask.bot, mode },
  });
  answers.opened = { is: "opened" };
  await handlers.openWindow(from, { content: setup("first") });
  assert.deepEqual(calls.at(-1), ["setups.opened", from, ID, ask.bot]);
  calls.length = 0;
  // A change of a set-up, a window that was not opened, and any other form are not a first mention's.
  await handlers.openWindow(from, { content: setup("change") });
  answers.opened = { is: "setting-up" };
  await handlers.openWindow(from, { content: setup("first") });
  answers.opened = undefined;
  await handlers.openWindow(from, { content: { kind: "settings" } });
  assert.deepEqual(
    calls.filter(([name]) => name === "setups.opened"),
    [],
  );
});

test("the open panel with a place stores what it reads and answers each file, a refusal for each one that fails", async () => {
  const { handlers, calls, answers, folder } = harness();
  mkdirSync(join(folder, "f"));
  writeFileSync(join(folder, "f", "a.txt"), "text");
  answers.files = [join(folder, "f", "a.txt"), join(folder, "f", "missing.txt")];
  const place = { channel: ID };
  const got = await handlers.openPanel(from, { purpose: "attachments", place });
  assert.deepEqual(got, { picked: "answer:pick" });
  const pick = calls.find(([name]) => name === "drafts.pick") as [string, Sender, unknown];
  assert.deepEqual(pick[1], from);
  const asked = pick[2] as { place: unknown; files: { is: string; name: string }[] };
  assert.deepEqual(asked.place, place);
  assert.deepEqual(
    asked.files.map((one) => [one.is, one.name]),
    [
      ["offered", "a.txt"],
      ["refused", "missing.txt"],
    ],
    "the files reach the store looked at, not read: it reads them one at a time",
  );
  // Cancelled: nothing was picked, nothing is stored.
  answers.files = [];
  calls.length = 0;
  assert.equal(await handlers.openPanel(from, { purpose: "attachments", place }), null);
  assert.equal(
    calls.some(([name]) => name === "drafts.pick"),
    false,
  );
});

test("the sweep of the agent exchanges is asked once per run of the app, with the run's start, until it is done", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
  const { handlers } = harness();
  t.mock.timers.tick(60_000);
  // A main window made again before the sweep ended is asked again, of the same start.
  assert.deepEqual(handlers.agentSweep(from, NONE), { before: 1_800_000_000_000 });
  assert.deepEqual(handlers.agentSweep(from, NONE), { before: 1_800_000_000_000 });
  handlers.agentSwept(from, NONE);
  assert.equal(handlers.agentSweep(from, NONE), null);
});
