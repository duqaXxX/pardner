/**
 * What a file's own window is given and reads back (P8 plan 4, "What a file window is given"). What is given is judged by the contract's own shape, which the main process checks it with.
 * Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { REQUESTS } from "../../../app/host-interface.ts";
import type { OpenedFile, PanelState } from "../../../app/pages/panels/exchange/exchange.ts";
import {
  type ViewerTarget,
  type ViewerView,
  viewOf,
} from "../../../app/pages/panels/viewer/model.ts";
import {
  fileWindowOf,
  openInWindow,
  windowHeader,
} from "../../../app/pages/panels/viewer/window-content.ts";
import { refKey } from "../../../app/pages/shared/reading/ids.ts";
import { Talk } from "../conversation/data.ts";
import { hexOf } from "../reading/fixtures.ts";
import { ALICE, BOT as BOT_BYTE } from "../rows/session.ts";

const REGION = { locale: "en-US", timeZone: "UTC" };
const CHANNEL = hexOf(1, 32);
const BOT = hexOf(BOT_BYTE, 32);
const BYTES = new TextEncoder().encode("hi\n");
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 1]);
const GIF = new TextEncoder().encode("GIF89a..");
const ROOT = { device: hexOf(ALICE, 32), name: hexOf(7, 16) };
const AT = 1_700_000_000_000;

const SENT: ViewerTarget = {
  from: "sent",
  channel: CHANNEL,
  thread: refKey(ROOT),
  blob: hexOf(0x23, 32),
  name: "report.txt",
  type: "text/plain",
  sender: BOT,
  at: AT,
};
const CALL: ViewerTarget = {
  from: "call",
  channel: CHANNEL,
  root: ROOT,
  bot: BOT,
  path: "src/a b.txt",
  lineEnd: AT,
};
const TREE: ViewerTarget = {
  from: "tree",
  place: { channel: CHANNEL, thread: refKey(ROOT), bot: BOT },
  path: "/work/notes.txt",
};

const done = (value: OpenedFile): PanelState<OpenedFile> => ({
  step: "done",
  value,
  readAt: AT + 60_000,
  refused: false,
});
const OPENED: OpenedFile = {
  bytes: BYTES,
  name: "a b.txt",
  type: "application/octet-stream",
  modified: AT + 120_000,
};

const reading = () => {
  const talk = new Talk();
  talk.publishProfile();
  return talk.state;
};
const view = (target: ViewerTarget) => viewOf(target, done(OPENED), reading(), REGION);
const accepted = (given: unknown) => REQUESTS["window:open"].arg.is(given);

function given(target: ViewerTarget, shown: ViewerView = view(target)) {
  const made = fileWindowOf(target, shown);
  assert.ok(made, "the file is there");
  assert.ok(accepted(made), "the contract takes it");
  return made;
}

test("a bot known by its pairing label goes to the window in quotes and bare, for its mark", () => {
  const labelled = {
    ...reading(),
    ownBots: new Set([BOT]),
    profiles: new Map(),
    botLabels: new Map([[BOT, "studio"]]),
  };
  const shown = viewOf(SENT, done(OPENED), labelled, REGION);
  const held = fileWindowOf(SENT, shown)?.held;
  assert.deepEqual([held?.sender, held?.markName], ["\u201cstudio\u201d", "studio"]);
});

test("a sent file's window is given its message's file and the header's strings", () => {
  const { content, held } = given(SENT);
  assert.deepEqual(content, {
    kind: "file",
    channel: CHANNEL,
    thread: refKey(ROOT),
    bot: BOT,
    source: {
      is: "sent",
      blob: hexOf(0x23, 32),
      name: "report.txt",
      size: BYTES.length,
      type: "text/plain",
      at: AT,
    },
  });
  const { header } = view(SENT);
  assert.deepEqual(held, {
    bytes: BYTES,
    name: "report.txt",
    sender: header.sender,
    markName: header.markName,
    isBot: true,
    line: header.line,
  });
  // A file outside every thread.
  const { thread: _, ...outside } = SENT;
  assert.equal(given(outside as ViewerTarget).content.thread, "");
});

test("a call's path is a window of its thread, and a tree file one of the panel's subject", () => {
  const call = given(CALL);
  assert.deepEqual(call.content, {
    kind: "file",
    channel: CHANNEL,
    thread: refKey(ROOT),
    bot: BOT,
    source: { is: "path", path: "src/a b.txt" },
  });
  assert.match(call.held.read ?? "", /^3 bytes · Read at /);
  assert.match(call.held.note ?? "", /^Changed after this call \(modified /);
  assert.equal(call.held.name, "a b.txt");

  assert.deepEqual(given(TREE).content, {
    kind: "file",
    channel: CHANNEL,
    thread: "",
    bot: BOT,
    source: { is: "path", path: "/work/notes.txt" },
    about: { channel: CHANNEL, thread: refKey(ROOT) },
  });
  const folder = { ...TREE, place: { channel: CHANNEL, bot: BOT } } as ViewerTarget;
  assert.deepEqual(given(folder).content.about, { channel: CHANNEL });
});

test("the window reads back the header the card drew", () => {
  for (const target of [SENT, CALL, TREE]) {
    const { content, held } = given(target);
    assert.deepEqual(windowHeader(content.source, held, REGION), view(target).header);
  }
});

test("the sender's first picture that an avatar draws goes with it, and no other", () => {
  const shown = view(SENT);
  const with_ = (...pictures: Uint8Array[]) =>
    given(SENT, { ...shown, header: { ...shown.header, pictures } }).held;
  assert.equal(with_(GIF, PNG, JPEG).avatar, PNG);
  assert.equal(with_(JPEG).avatar, JPEG);
  assert.equal("avatar" in with_(), false);
  assert.equal("avatar" in with_(new Uint8Array(65_537)), false, "no picture");
  const sized = (n: number) => {
    const picture = new Uint8Array(n);
    picture.set(PNG);
    return picture;
  };
  // A bot's avatar has the larger limit, a person's picture the profile's.
  const goes = (isBot: boolean, n: number) =>
    "avatar" in
    given(SENT, { ...shown, header: { ...shown.header, isBot, pictures: [sized(n)] } }).held;
  assert.deepEqual(
    [goes(true, 65_537), goes(true, 300_000), goes(true, 300_001)],
    [true, true, false],
  );
  assert.deepEqual([goes(false, 65_536), goes(false, 65_537)], [true, false]);
  const { content, held } = given(SENT, { ...shown, header: { ...shown.header, pictures: [PNG] } });
  assert.deepEqual(windowHeader(content.source, held, REGION).pictures, [PNG]);
});

test("what is longer than the contract takes is cut, never between the halves of a character", () => {
  const long = `${"n".repeat(255)}\u{1F600}${"m".repeat(70_000)}`;
  const name = `${long}.html`;
  const shown = view(SENT);
  const { content, held } = given({ ...SENT, name, type: long } as ViewerTarget, {
    header: { ...shown.header, sender: long, line: long },
    file: { bytes: BYTES, name, type: long },
  });
  assert.equal(held.sender, "n".repeat(255), "256 units would end in half a character");
  assert.equal(held.line.length, 65_536);
  assert.ok(held.line.startsWith(`${"n".repeat(255)}\u{1F600}`));
  // A name keeps its extension, which says whether Quick Look may be given the file.
  assert.ok(held.name.endsWith(".html"));
  assert.ok(content.source.is === "sent" && content.source.name.endsWith(".html"));

  const path = `/${"d/".repeat(40_000)}a.txt`;
  const call = given({ ...CALL, path } as ViewerTarget);
  assert.ok(call.content.source.is === "path" && call.content.source.path.length === 4096);
});

test("a file not there yet gives no window anything", () => {
  const waiting = viewOf(CALL, { step: "waiting", refused: false }, reading(), REGION);
  assert.equal(fileWindowOf(CALL, waiting), undefined);
});

/** A viewer showing `target`, and the calls of a host that answers the window's opening when told. */
function opening(target: ViewerTarget) {
  let shot: { target: ViewerTarget } | undefined = { target };
  const asked: unknown[] = [];
  let resolve: (value: undefined) => void = () => {};
  let reject: (error: Error) => void = () => {};
  const answered = new Promise<undefined>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  let closed = 0;
  return {
    asked,
    answer: { resolve: () => resolve(undefined), reject: () => reject(new Error("refused")) },
    closed: () => closed,
    show: (next: ViewerTarget) => {
      shot = { target: next };
    },
    viewer: {
      get: () => shot as ReturnType<Parameters<typeof openInWindow>[0]["get"]>,
      close: () => void closed++,
    },
    host: {
      openWindow: (argument: unknown) => {
        asked.push(argument);
        return answered;
      },
    },
  };
}

test("Open in a window closes the viewer once the window is open", async () => {
  const run = opening(SENT);
  const opened = openInWindow(run.viewer, run.host, SENT, view(SENT));
  assert.deepEqual(run.asked, [given(SENT)]);
  assert.equal(run.closed(), 0, "a window that cannot be opened is still told on the card");
  run.answer.resolve();
  assert.equal(await opened, true);
  assert.equal(run.closed(), 1);
});

test("a window that opens late leaves the file the viewer has moved to", async () => {
  const run = opening(SENT);
  const opened = openInWindow(run.viewer, run.host, SENT, view(SENT));
  run.show(CALL);
  run.answer.resolve();
  assert.equal(await opened, true);
  assert.equal(run.closed(), 0);
});

test("a window that cannot be opened keeps the viewer", async () => {
  const run = opening(SENT);
  const opened = openInWindow(run.viewer, run.host, SENT, view(SENT));
  run.answer.reject();
  assert.equal(await opened, false);
  assert.equal(run.closed(), 0);
});
