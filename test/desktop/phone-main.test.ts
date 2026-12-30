/**
 * The phone's main half as its page meets it (iPhone app design, M4, M5): the window kind `phone`,
 * its requests over `PageHost`, the screens the composer's flows follow and the system's requests.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  EVENT_METHODS,
  MAX_JOIN_CODE,
  type Phase,
  REQUESTS,
  senderMayCall,
  WINDOWS,
} from "../../app/host-interface.ts";
import { phoneShell, typeDraft } from "../support/phone-shell.ts";
import { tick } from "../support/tick.ts";
import { COMPOSER_PLACE, GOOD, ID, OTHER, REF } from "./good-arguments.ts";

const PLACE = { channel: ID };
const BOT = OTHER;
const setup = (mode: "first" | "change", bot = BOT) => ({
  content: { kind: "form", form: { is: "setup", channel: ID, bot, mode } },
});

/** A phone whose page holds a draft for a bot at the channel's top. */
async function typed(text = "do it") {
  const phone = phoneShell();
  phone.open();
  await typeDraft(phone, PLACE, text, BOT);
  const state = async () => {
    const answer = await phone.request("composer:draft", { place: PLACE });
    assert.ok(answer.is === "ok");
    return answer.value as { text: string; held?: true };
  };
  return { phone, state };
}

test("the phone may send the requests its screens use, and hears their events", () => {
  assert.deepEqual(
    [...WINDOWS.phone.may].sort(),
    [
      "app:info",
      "pairing:join",
      "pairing:read-code",
      "qr:scan",
      "share:open",
      "pairing:cancel",
      "pairing:pair-again",
      "pairing:retry",
      "channels:send",
      "channels:delete-messages",
      "channels:acknowledge",
      "channels:alone",
      "files:fetch",
      "history:page",
      "history:floor",
      "history:drop",
      "link:sync",
      "composer:draft",
      "composer:set",
      "composer:attach",
      "composer:remove",
      "composer:close-update",
      "composer:send",
      "composer:dismiss",
      "composer:settled",
      "composer:setup",
      "composer:start",
      "start:send",
      "setup:step",
      "window:open",
      "window:content",
      "window:close",
      "clipboard:write",
      "link:open",
      "prefs:get",
      "prefs:set",
      "persons:switch",
      "persons:add",
      "persons:remove",
      "persons:tell",
      "window:showing-thread",
      "notify:delivered",
      "notify:remove",
    ].sort(),
  );
  assert.deepEqual(
    [...WINDOWS.phone.hears].sort(),
    [
      "link:phase",
      "link:light",
      "link:present",
      "link:relay",
      "link:devices",
      "link:channels",
      "link:reading",
      "composer:changed",
      "prefs:changed",
      "persons:changed",
      "persons:not-removed",
      "notify:open",
    ].sort(),
  );
  for (const event of WINDOWS.phone.hears) assert.ok(event in EVENT_METHODS, event);
});

test("the phone's page is bound to nothing: what its screens may send with an argument", () => {
  const may = (channel: keyof typeof REQUESTS, argument: unknown) =>
    senderMayCall("phone", null, channel, argument);
  // A set-up's screen alone is opened through `window:open`: the other screens are the page's own.
  assert.equal(may("window:open", setup("first")), true);
  assert.equal(may("window:open", setup("change")), true);
  for (const good of GOOD["window:open"] ?? []) {
    const { content } = good as { content: { kind: string; form?: { is: string } } };
    assert.equal(may("window:open", good), content.form?.is === "setup", JSON.stringify(content));
  }
  assert.equal(may("setup:step", { step: "started" }), true);
  assert.equal(may("start:send", {}), true);
  const message = (more: object) => ({
    message: { is: "prompt", channel: ID, bot: ID, text: "do", files: [], ...more },
  });
  assert.equal(may("channels:send", message({})), true);
  assert.equal(may("channels:send", message({ control: true, text: "/stop" })), true);
  assert.equal(may("channels:send", message({ sha: "abc" })), false, "the phone has no panel");
  assert.equal(may("channels:send", message({ start: {} })), false, "a start is main's to write");
  assert.equal(may("channels:send", { message: { is: "note", channel: ID } }), false, "no note");
  assert.equal(may("channels:send", { message: { is: "state", channel: ID } }), true);
  assert.equal(may("channels:send", { message: { is: "reply", channel: ID, request: REF } }), true);
});

/** The one panel request the phone's page sends: the agent's view's (#617), as its exchange writes it. */
const AGENT = {
  text: "/agent",
  panel: "agent",
  open: true,
  run: "session/agent",
  about: { channel: ID, thread: "a".repeat(96) },
};

test("of the panels, the phone's page asks the agent's and a word's answer, and no send of it carries another's fields", () => {
  const prompt = (more: object) => ({ is: "prompt", channel: ID, bot: ID, text: "do", ...more });
  const sent = (more: object) =>
    senderMayCall("phone", null, "channels:send", {
      message: { ...prompt({ files: [] }), ...more },
    });
  const composed = (more: object) =>
    senderMayCall("phone", null, "composer:send", {
      place: PLACE,
      generation: 1,
      files: [],
      message: prompt(more),
    });
  assert.equal(sent(AGENT), true);
  assert.equal(sent({ ...AGENT, have: "h1" }), true);
  assert.equal(sent({ ...AGENT, about: undefined }), true);
  assert.equal(composed(AGENT), false, "a composer asks no panel");
  const word = (text: string, more: object = {}) => ({
    text,
    panel: "word",
    open: true,
    about: { channel: ID },
    ...more,
  });
  for (const text of ["/status", "/help", "/help stop", "/guide", "/memory", "/skills", "/pardner"])
    assert.equal(sent(word(text)), true, text);
  assert.equal(sent(word("  /Status")), true, "read as the bot reads it");
  assert.equal(sent(word("/status", { about: { channel: ID, thread: "a".repeat(96) } })), true);
  assert.equal(composed(word("/status")), false, "a composer's send asks no panel");
  // No word that changes anything, and nothing beside the word.
  for (const text of [
    "/bypass on",
    "/pardner update",
    "/pardner restart",
    "/stop",
    "/status now",
    "!ls",
    "hello",
    "/word",
  ])
    assert.equal(sent(word(text)), false, text);
  for (const [what, more] of [
    ["in a thread", { thread: REF }],
    ["as a control word", { control: true }],
    ["with another panel's field", { title: "t" }],
    ["with an agent's field", { run: "session/agent" }],
    ["with a file", { files: [{ type: "a/b", bytes: new Uint8Array(1) }] }],
    ["without open", { open: undefined }],
    ["as another panel", { panel: "files" }],
  ] as const)
    assert.equal(sent(word("/status", more)), false, what);
  const panels: [what: string, more: object][] = [
    ["no run", { ...AGENT, run: undefined }],
    ["files", { text: "/files", panel: "files", open: true, about: { channel: ID } }],
    ["github", { text: "/github", panel: "github", open: true, about: { channel: ID } }],
    ["usage", { text: "/usage", panel: "usage", open: true }],
    ["update", { text: "/update", panel: "update", open: true, expect: "1.2.3" }],
    ["a path, as a panel", { text: "/open /etc/hosts", panel: "open", open: true }],
    ["a path", { text: "/open /etc/hosts", open: true, thread: REF }],
    ["open alone", { open: true }],
    ["a panel alone", { panel: "files" }],
    ["a subject alone", { about: { channel: ID } }],
    ["a run alone", { run: "session/agent" }],
    ["an agent's request in a thread", { ...AGENT, thread: REF }],
    ["an agent's request as a word", { ...AGENT, control: true }],
    ["another word as the agent's", { ...AGENT, text: "/bypass on" }],
    ["an agent's request with another field", { ...AGENT, title: "t" }],
    [
      "an agent's request with a file",
      { ...AGENT, files: [{ type: "a/b", bytes: new Uint8Array(1) }] },
    ],
    ["an agent's request with an image", { ...AGENT, images: [{ name: "a", sha256: "0" }] }],
  ];
  for (const [what, more] of panels) {
    assert.equal(sent(more), false, `channels:send: ${what}`);
    if (!("files" in more)) assert.equal(composed(more), false, `composer:send: ${what}`);
  }
  // What the owner types goes by both.
  for (const typed of [
    {},
    { text: "/open src/a.ts", thread: REF },
    { text: "/stop", control: true },
  ]) {
    assert.equal(sent(typed), true, JSON.stringify(typed));
    assert.equal(composed(typed), true, JSON.stringify(typed));
  }
});

test("a panel's request by the composer's send reaches no link, and the agent's by the send does", async () => {
  for (const more of [
    { text: "/files", panel: "files", open: true, about: { channel: ID } },
    { text: "/open /etc/hosts", open: true },
  ]) {
    const { phone } = await typed();
    const draft = await phone.request("composer:draft", { place: PLACE });
    assert.ok(draft.is === "ok");
    const { generation } = draft.value as { generation: number };
    const answer = await phone.request("composer:send", {
      place: PLACE,
      generation,
      files: [],
      message: { is: "prompt", channel: ID, bot: BOT, ...more },
    });
    assert.equal(answer.is, "refused", JSON.stringify(more));
    await tick();
    assert.equal(phone.calls("channels:send").length, 0, JSON.stringify(more));
  }
  const phone = phoneShell();
  phone.open();
  const asked = await phone.request("channels:send", {
    message: { is: "prompt", channel: ID, bot: BOT, files: [], ...AGENT },
  });
  assert.equal(asked.is, "ok", JSON.stringify(asked));
  assert.equal((await phone.request("channels:alone", { channel: ID })).is, "ok");
  assert.equal(phone.calls("channels:send").length, 1);
  assert.equal(phone.calls("channels:alone").length, 1);
});

test("every request the phone may send has its answer on the phone", async () => {
  const phone = phoneShell();
  phone.open();
  for (const channel of WINDOWS.phone.may) {
    const request = REQUESTS[channel];
    for (const good of request.arg === null ? [undefined] : (GOOD[channel] ?? [])) {
      const asked = phone.request(channel, good);
      // The two that wait for a sheet to close: the system closes it at once.
      if (channel === "qr:scan") phone.scans.at(-1)?.({ is: "cancelled" });
      if (channel === "share:open") phone.shared.at(-1)?.close();
      // `persons:add` waits for the new person's view.
      if (channel === "persons:add") {
        await tick();
        phone.page().loaded(phone.renewed());
      }
      const answer = await asked;
      if (answer.is === "refused")
        assert.doesNotMatch(answer.message, /not built|wrong sender|unknown channel/, channel);
    }
  }
});

test("the thread's actions pass the phone's router: its status, its deletion and a refused pick's acknowledging", async () => {
  const phone = phoneShell();
  phone.open();
  const thread = REF;
  for (const [channel, argument] of [
    ["channels:send", { message: { is: "state", channel: ID, thread, state: "verify" } }],
    ["channels:delete-messages", { channel: ID, targets: [thread] }],
    ["channels:acknowledge", { channel: ID, names: [thread.name] }],
  ] as const) {
    const answer = await phone.request(channel, argument);
    assert.equal(answer.is, "ok", `${channel} ${JSON.stringify(answer)}`);
    assert.equal(phone.calls(channel).length, 1, `${channel} reaches the link`);
  }
});

test("a request is answered to the main frame of the phone's origin alone", async () => {
  const phone = phoneShell();
  const view = phone.open();
  assert.deepEqual(await phone.request("app:info"), {
    is: "ok",
    value: {
      version: "1.2.3",
      build: "7",
      computerName: "iPhone",
      userName: "",
    },
  });
  const refused = (message: RegExp) => (answer: { is: string; message?: string }) => {
    assert.equal(answer.is, "refused");
    assert.match(answer.message ?? "", message);
  };
  // A frame that is not the main one has no origin; another origin is no page of the phone's.
  for (const origin of [undefined, "app://main", "app://phone.evil", "null"])
    refused(/wrong sender/)(await phone.request("app:info", undefined, { origin }));
  refused(/wrong sender/)(await phone.request("app:info", undefined, { view: view + 1 }));
  refused(/unknown channel/)(await phone.request("constructor"));
  refused(/not allowed/)(await phone.request("devices:handoff").then((a) => a));
  refused(/wrong shape/)(await phone.request("app:info", { extra: 1 }));
  for (const args of ["", "[", "{}", "5", '{"~":"!"}'])
    refused(/wrong shape/)(await phone.request("app:info", undefined, { args }));
});

test("bytes cross a request and its answer, and an event reaches the page as it was", async () => {
  const phone = phoneShell();
  phone.open();
  const bytes = new Uint8Array([0, 1, 255]);
  phone.answers.set("files:fetch", { is: "file", bytes });
  const answer = await phone.request("files:fetch", { channel: ID, blob: OTHER });
  assert.deepEqual(answer, { is: "ok", value: { is: "file", bytes } });
  phone.say({ is: "event", event: "link:light", payload: "connected" });
  phone.say({ is: "event", event: "link:reading", payload: { is: "page", value: { bytes } } });
  assert.deepEqual(phone.heard("link:light"), ["connected"]);
  assert.deepEqual(phone.heard("link:reading"), [{ is: "page", value: { bytes } }]);
});

test("a page whose process ended is registered anew, and is told the last state", async () => {
  const phone = phoneShell();
  const first = phone.open();
  phone.phase({ is: "paired" });
  phone.page().gone(first);
  phone.say({ is: "event", event: "link:light", payload: "connected" });
  assert.deepEqual(phone.heard("link:light", first), [], "a page that is gone hears nothing");
  assert.equal((await phone.request("app:info", undefined, { view: first })).is, "refused");
  const second = phone.open();
  assert.deepEqual(phone.heard("link:phase", second), [{ is: "paired" }]);
  assert.deepEqual(phone.heard("link:light", second), ["connected"]);
  assert.equal((await phone.request("app:info")).is, "ok");
  // A second load of the same view is told again, as `did-finish-load` says it.
  phone.page().loaded(second);
  assert.deepEqual(phone.heard("link:light", second), ["connected", "connected"]);
});

test("the clipboard and a link go to the system, a link of http and https alone", async () => {
  const phone = phoneShell();
  phone.open();
  assert.equal((await phone.request("clipboard:write", { text: "a ☃" })).is, "ok");
  assert.deepEqual(phone.written, ["a ☃"]);
  assert.equal((await phone.request("link:open", { url: "HTTPS://Example.com/A" })).is, "ok");
  assert.deepEqual(phone.opened, ["https://example.com/a"], "the parser's form, never the page's");
  for (const url of ["javascript:alert(1)", "file:///etc", "tel:1", "app://phone/"]) {
    const answer = await phone.request("link:open", { url });
    assert.deepEqual(answer, { is: "refused", message: "refused: link:open (not allowed)" }, url);
  }
  assert.equal(phone.opened.length, 1);
});

test("a system that refuses the text says so", async () => {
  const phone = phoneShell();
  phone.host.system.writeText = (_, done) => setImmediate(() => done(false));
  phone.open();
  assert.deepEqual(await phone.request("clipboard:write", { text: "a" }), {
    is: "refused",
    message: "refused: clipboard:write (not written)",
  });
});

test("a first mention waits for its set-up's screen, and goes when the set-up is done", async () => {
  const { phone, state } = await typed();
  assert.deepEqual(await phone.request("composer:setup", { place: PLACE, bot: BOT }), {
    is: "ok",
    value: { is: "opened" },
  });
  assert.deepEqual(await phone.request("window:content"), {
    is: "ok",
    value: setup("first").content,
  });
  assert.deepEqual(await phone.request("window:content"), { is: "ok", value: null }, "once");
  // The same screen asked again stays, and says so.
  assert.deepEqual(await phone.request("composer:setup", { place: PLACE, bot: BOT }), {
    is: "ok",
    value: { is: "setting-up" },
  });
  await phone.request("setup:step", { step: "started" });
  assert.equal((await state()).held, true);
  await phone.request("setup:step", { step: "done" });
  await tick();
  assert.equal(phone.calls("channels:send").length, 1);
  assert.equal((await state()).text, "");
});

for (const [how, leave] of [
  ["closes the screen", (phone: ReturnType<typeof phoneShell>) => phone.request("window:close")],
  ["is gone", async (phone: ReturnType<typeof phoneShell>) => phone.page().gone(1)],
  [
    "opens another set-up",
    (phone: ReturnType<typeof phoneShell>) => phone.request("window:open", setup("change", ID)),
  ],
  [
    "is unpaired",
    async (phone: ReturnType<typeof phoneShell>) => phone.phase({ is: "removed" } as Phase),
  ],
] as const) {
  test(`a set-up's screen ends when the page ${how}: the held message is not sent`, async () => {
    const { phone, state } = await typed();
    await phone.request("composer:setup", { place: PLACE, bot: BOT });
    await phone.request("setup:step", { step: "started" });
    assert.equal((await state()).held, true);
    await leave(phone);
    assert.equal(phone.calls("channels:send").length, 0);
    // A step of a screen that is over is no one's.
    await phone.request("setup:step", { step: "done" });
    await tick();
    assert.equal(phone.calls("channels:send").length, 0);
    // The held message is the draft again, on the disk too; a pairing that ended keeps neither.
    if (how === "is gone") phone.open();
    const kept = how !== "is unpaired";
    assert.equal((await state()).text, kept ? "do it" : "");
    assert.equal(phone.disk.files.has("/data/drafts.json"), kept);
  });
}

test("a new thread's screen sends the message with its settings, once", async () => {
  const { phone, state } = await typed();
  const choice = { model: "opus", effort: "high", mode: "normal" };
  // No screen asked for: nothing is followed.
  assert.equal((await phone.request("start:send", { choice })).is, "refused");
  assert.deepEqual(await phone.request("composer:start", { place: PLACE, bot: BOT }), {
    is: "ok",
    value: { is: "opened" },
  });
  assert.deepEqual(await phone.request("composer:start", { place: PLACE, bot: BOT }), {
    is: "ok",
    value: { is: "starting" },
  });
  assert.deepEqual(await phone.request("start:send", { choice }), {
    is: "ok",
    value: { is: "sent" },
  });
  await tick();
  const [call] = phone.calls("channels:send");
  const sent = call?.argument as { message: { start: unknown } } | undefined;
  assert.deepEqual(sent?.message.start, choice);
  assert.equal((await state()).text, "");
  assert.equal((await phone.request("start:send", { choice })).is, "refused");
});

test("a new thread's screen that is closed sends nothing and keeps the draft", async () => {
  const { phone, state } = await typed();
  await phone.request("composer:start", { place: PLACE, bot: BOT });
  await phone.request("window:close");
  assert.equal((await phone.request("start:send", {})).is, "refused");
  assert.equal((await state()).text, "do it");
  assert.equal(phone.calls("channels:send").length, 0);
});

test("the settings are read and written, and the app's return dials at once", async () => {
  const phone = phoneShell();
  phone.open();
  await phone.request("prefs:set", { lastChannel: ID });
  const prefs = await phone.request("prefs:get");
  assert.equal((prefs as { value: { lastChannel: string } }).value.lastChannel, ID);
  assert.equal(phone.heard("prefs:changed").length, 1);
  phone.returned();
  assert.equal(phone.posted.at(-1)?.is, "network-up");
  assert.ok(COMPOSER_PLACE);
});

test("the link's init names the push folder the shell gave, and none without one", () => {
  for (const pushFolder of ["/group/io.example.app/push", undefined]) {
    const phone = phoneShell(undefined, pushFolder === undefined ? {} : { pushFolder });
    const init = phone.posted.find((message) => message.is === "init");
    assert.ok(init?.is === "init");
    assert.equal(init.pushFolder, pushFolder);
    assert.equal("pushFolder" in init, pushFolder !== undefined);
  }
});

test("app:info says the phone can scan where its shell says so", async () => {
  for (const scans of [true, false, undefined]) {
    const phone = phoneShell(undefined, scans === undefined ? {} : { scans });
    phone.open();
    const answer = await phone.request("app:info");
    assert.ok(answer.is === "ok");
    assert.equal((answer.value as { scans?: true }).scans, scans === true ? true : undefined);
  }
});

test("the scanner's outcome goes to the page as the system gave it: the link judges the text", async () => {
  const phone = phoneShell();
  phone.open();
  for (const outcome of [
    { is: "scanned", text: "{}" },
    { is: "scanned", text: "x".repeat(MAX_JOIN_CODE + 1) },
    // A code with no text in it.
    { is: "scanned", text: "" },
    { is: "cancelled" },
    { is: "denied" },
    { is: "unavailable" },
  ] as const) {
    const asked = phone.request("qr:scan");
    await tick();
    phone.scans.at(-1)?.(outcome);
    assert.deepEqual(await asked, { is: "ok", value: outcome }, outcome.is);
  }
});

test("any scanned text goes to the link, which alone says whether it is a join code", () => {
  // The request's shape bounds the text as any input of the page: a QR code holds 7089 characters at most.
  for (const text of ["", "{}", "x".repeat(MAX_JOIN_CODE + 1), "x".repeat(8192)])
    assert.ok(REQUESTS["pairing:read-code"].arg.is({ text }), `${text.length} units`);
});

test("a shared text reaches the system's sheet, answered once it closed", async () => {
  const phone = phoneShell();
  phone.open();
  let answered = false;
  const asked = phone.request("share:open", { text: "ab".repeat(259) }).then((answer) => {
    answered = true;
    return answer;
  });
  await tick();
  assert.deepEqual(
    phone.shared.map((one) => one.text),
    ["ab".repeat(259)],
  );
  assert.equal(answered, false);
  phone.shared[0]?.close();
  assert.equal((await asked).is, "ok");
  assert.equal((await phone.request("share:open", { text: "" })).is, "refused");
});
