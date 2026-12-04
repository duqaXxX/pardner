/**
 * A panel request (design 4): a kind 2 with `panel`, routed before the `open` branch to
 * `ChatInbound.panelFiles` or `panelOpen` for the channel and thread `about` names, whatever channel
 * it came in, and answered by the request's kind 5 with one blob, or a sentence and no blob. Only a
 * channel of the owner's alone is served.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { FilesPanel } from "../../../src/chat/seam.ts";
import { texts } from "../../../src/core/port.ts";
import { OWNER_ALONE, OWNER_AND_ANOTHER, rig, wait } from "./inbound-rig.ts";

const ABOUT = { channel: "ab".repeat(16), thread: "cd".repeat(32) + "ef".repeat(8) };
const PANEL: FilesPanel = {
  folder: "/work",
  repository: "owner/name",
  branch: "main",
  scope: "thread",
  partial: false,
  entries: [{ path: "a.ts", size: 3, changed: true }],
};

const asked = async (content: object) => {
  const r = rig();
  r.prompt({ open: true, ...content });
  await r.feed();
  await r.echo();
  await wait();
  return r;
};
const answers = (r: Awaited<ReturnType<typeof asked>>) =>
  r.queued.filter((q) => q.draft.kind === 5);
const said = (r: Awaited<ReturnType<typeof asked>>) =>
  JSON.parse(answers(r)[0]?.draft.content ?? "{}");

test("a files request is served for about, never reaching openFile or the core's message", async () => {
  const r = rig();
  r.panels.run = async () => PANEL;
  r.prompt({ text: "/files", open: true, panel: "files", about: ABOUT });
  await r.feed();
  await r.echo();
  await wait();
  assert.deepEqual(r.panels.asked, [["files", ABOUT]]);
  assert.deepEqual([r.opening.asked, r.messages.length], [[], 0]);
  const [a] = answers(r);
  assert.ok(a);
  const content = JSON.parse(a.draft.content);
  assert.deepEqual([content.markdown, content.panel, content.session], ["", "files", false]);
  assert.equal(content.modified, undefined);
  assert.equal(a.draft.name, undefined, "no row, no name");
  assert.equal(a.draft.files?.length, 1);
  assert.deepEqual(JSON.parse(Buffer.from(a.draft.files?.[0]?.bytes ?? []).toString()), PANEL);
  assert.equal(r.store.saved.decided.size, 1, "decided in the write of the answer");
});

test("an about with no thread is served for the channel alone", async () => {
  const r = rig();
  r.panels.run = async () => PANEL;
  r.prompt({ text: "/files", open: true, panel: "files", about: { channel: ABOUT.channel } });
  await r.feed();
  await r.echo();
  await wait();
  assert.deepEqual(r.panels.asked, [["files", { channel: ABOUT.channel }]]);
});

test("an open request opens a path for about and answers its bytes, name and change time", async () => {
  const r = rig();
  r.panels.run = async () => ({
    name: "a.ts",
    title: "src/a.ts",
    content: Buffer.from("const a = 1;\n"),
    modified: 1_700_000_000_000,
  });
  r.prompt({ text: "/open src/a.ts", open: true, panel: "open", about: ABOUT });
  await r.feed();
  await r.echo();
  await wait();
  assert.deepEqual(r.panels.asked, [["open", ABOUT, "src/a.ts"]]);
  assert.deepEqual(r.opening.asked, [], "not the thread's own /open");
  const content = said(r);
  assert.deepEqual(
    [content.markdown, content.panel, content.modified, content.session],
    ["", "open", 1_700_000_000_000, false],
  );
  const [a] = answers(r);
  assert.deepEqual(
    [a?.draft.files?.[0]?.name, Buffer.from(a?.draft.files?.[0]?.bytes ?? []).toString()],
    ["a.ts", "const a = 1;\n"],
  );
});

test("a refusal is a sentence, no blob and no row", async () => {
  const r = rig();
  r.panels.run = async () => ({ refusal: texts.PANEL_NO_FOLDER });
  r.prompt({ text: "/files", open: true, panel: "files", about: ABOUT });
  await r.feed();
  await r.echo();
  await wait();
  const [a] = answers(r);
  const content = JSON.parse(a?.draft.content ?? "{}");
  assert.deepEqual([content.markdown, content.panel], [texts.PANEL_NO_FOLDER, undefined]);
  assert.equal(a?.draft.files, undefined);
  assert.equal(a?.draft.name, undefined, "an open refusal makes no row");
  assert.equal(r.store.saved.decided.size, 1);
});

test("an about that is no channel, or names a thread that is no message, is refused before the core", async () => {
  for (const about of [
    undefined,
    null,
    "x",
    {},
    { channel: 5 },
    { channel: "XYZ" },
    { channel: "abc" }, // not whole bytes
    { channel: "AB".repeat(4) }, // ids are lowercase
    { channel: ABOUT.channel, thread: "ab" },
    { channel: ABOUT.channel, thread: 7 },
  ]) {
    const r = await asked({ text: "/files", panel: "files", about });
    assert.deepEqual(r.panels.asked, [], JSON.stringify(about));
    assert.equal(said(r).markdown, texts.PANEL_NO_FOLDER, JSON.stringify(about));
  }
});

test("a panel the bot does not serve, a bad word and a core that throws are refusals", async () => {
  for (const content of [
    { text: "/github", panel: "github", about: ABOUT },
    { text: "/files", panel: 5, about: ABOUT },
    { text: "/files", panel: "", about: ABOUT },
    { text: "/files", panel: null, about: ABOUT },
    { text: "files", panel: "open", about: ABOUT }, // not `/open <path>`
    { text: "/open", panel: "open", about: ABOUT }, // no path
  ]) {
    const r = await asked(content);
    assert.deepEqual(r.panels.asked, [], JSON.stringify(content));
    assert.equal(said(r).markdown, "The bot did not run this prompt.", JSON.stringify(content));
    assert.equal(r.messages.length, 0);
  }
  const r = rig();
  r.panels.run = async () => {
    throw new Error("boom");
  };
  r.prompt({ text: "/files", open: true, panel: "files", about: ABOUT });
  await r.feed();
  await r.echo();
  await wait();
  assert.equal(said(r).markdown, "The bot did not run this prompt.");
});

test("a panel prompt never reaches the core's message, with or without open", async () => {
  const r = rig();
  r.panels.run = async () => PANEL;
  r.prompt({ text: "/files", panel: "files", about: ABOUT });
  await r.feed();
  await r.echo();
  await wait();
  assert.equal(r.messages.length, 0);
  assert.equal(r.panels.asked.length, 1);
});

test("a relay that takes no blob answers with its reason and the prompt is decided", async () => {
  for (const says of ["too-large", "refused", "not-queued"] as const) {
    const r = rig();
    r.files.says = says;
    r.panels.run = async () => PANEL;
    r.prompt({ text: "/files", open: true, panel: "files", about: ABOUT });
    await r.feed();
    await r.echo();
    await wait();
    const [a] = answers(r);
    const content = JSON.parse(a?.draft.content ?? "{}");
    // A sentence of its own for the list: it names no file, and not one called `files`.
    assert.match(content.markdown, /^The list of files could not be shared: .+\.$/);
    assert.doesNotMatch(content.markdown, /`/);
    // As every refusal of a panel: no session in the thread, so the app draws a message.
    assert.deepEqual([content.session, content.panel], [false, undefined], says);
    assert.equal(a?.draft.files, undefined);
    assert.equal(r.store.saved.decided.size, 1);
  }
});

test("a relay that refuses an opened file names the file, as the click's refusal does", async () => {
  const r = rig();
  r.files.says = "too-large";
  r.panels.run = async () => ({ name: "a.ts", title: "src/a.ts", content: Buffer.from("x") });
  r.prompt({ text: "/open src/a.ts", open: true, panel: "open", about: ABOUT });
  await r.feed();
  await r.echo();
  await wait();
  const content = said(r);
  assert.match(content.markdown, /^`src\/a\.ts` could not be shared: it is too large/);
  assert.deepEqual([content.session, content.panel], [false, undefined]);
});

test("a panel request is answered in a channel of the owner's alone, and refused with no blob where another person is a member or the channel is not read", async () => {
  const requests = [
    { text: "/files", open: true, panel: "files", about: ABOUT },
    { text: "/open src/a.ts", open: true, panel: "open", about: ABOUT },
    { text: "/github", open: true, panel: "github", about: ABOUT },
  ];
  for (const [log, served] of [
    [OWNER_ALONE, true],
    [OWNER_AND_ANOTHER, false],
    [undefined, false],
  ] as const) {
    for (const content of requests.slice(0, 2)) {
      const r = rig();
      r.members.log = log ? [...log] : undefined;
      r.panels.run = async () => PANEL;
      r.prompt(content);
      await r.feed();
      await r.echo();
      await wait();
      const [a] = answers(r);
      assert.ok(a, JSON.stringify(content));
      const body = JSON.parse(a.draft.content);
      if (served) {
        assert.equal(r.panels.asked.length, 1);
        assert.equal(body.panel, content.panel);
        assert.equal(a.draft.files?.length, 1);
      } else {
        assert.deepEqual(r.panels.asked, [], "the core is not asked");
        assert.deepEqual(
          [body.markdown, body.panel, body.session],
          [texts.PANEL_NOT_ALONE, undefined, false],
        );
        assert.equal(a.draft.files, undefined, "no blob is sent");
        assert.equal(a.draft.name, undefined, "no row");
        assert.equal(r.store.saved.decided.size, 1, "decided in the write of the answer");
        assert.equal(r.messages.length, 0);
      }
    }
  }
  // A panel the bot does not serve is refused for the same reason in a shared channel.
  const r = rig();
  r.members.log = [...OWNER_AND_ANOTHER];
  r.prompt(requests[2] as object);
  await r.feed();
  await r.echo();
  await wait();
  assert.equal(said(r).markdown, texts.PANEL_NOT_ALONE);
});
