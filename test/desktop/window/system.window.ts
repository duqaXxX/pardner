/**
 * What the main process does for a page that reaches the system (design 3.5, 4.1 layer 6, 4.3): a
 * page's call through the real preload and router, with Electron's dialogs, menu, clipboard,
 * browser and login item replaced at the seam. The settings file is the run's own.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { before, test } from "node:test";
import { tempDirSync } from "../../support/temp.ts";
import { pagesOfEveryKind } from "./pages.ts";
import { type Outcome, runScenario } from "./run.ts";

type Answer = { value?: unknown; error?: string };
let result: Outcome;
let live: {
  answers: Record<string, Answer> & { open: { name: string; type: string; bytes: number[] }[] };
  calls: unknown[][];
  panels: { properties: string[]; filters?: { extensions: string[] }[] }[];
  saved: number[];
  savedFolder: string[];
  heard: { appearance: string; columns: Record<string, number> }[];
  prefsFile: Record<string, unknown>;
  userDataFiles: string[];
};

/** What the page was answered to the call `name`. */
const value = <T>(name: string) => live.answers[name]?.value as T;

before(async () => {
  const folder = tempDirSync("pardner-test-system-");
  mkdirSync(join(folder, "in"));
  const picked = join(folder, "in", "notes.txt");
  writeFileSync(picked, "abc");
  result = await runScenario({
    name: "system-calls",
    params: { folder, picked },
    options: { pages: pagesOfEveryKind() },
  });
  live = result.result as typeof live;
});

test("the scenario ran to its end", () => {
  assert.equal(result.exit.code, 0, JSON.stringify(result.result));
  assert.equal(
    (result.result as { error?: string }).error,
    undefined,
    JSON.stringify(result.result),
  );
});

test("a link reaches the browser as the normalised address, and every other scheme is refused", () => {
  const { answers } = live;
  assert.equal(answers.link?.error, undefined);
  assert.equal(answers.http?.error, undefined);
  for (const bad of ["file", "script", "data", "relative"])
    assert.match(answers[bad]?.error ?? "", /refused: link:open \(not allowed\)$/, bad);
  assert.deepEqual(
    live.calls.filter(([name]) => name === "openInBrowser"),
    [
      ["openInBrowser", "https://example.com/a%20b"],
      ["openInBrowser", "http://example.com/"],
    ],
  );
});

test("the clipboard, the emoji panel and the menu are asked for as the page said", () => {
  const { answers, calls } = live;
  assert.deepEqual(
    calls.find(([name]) => name === "writeText"),
    ["writeText", "copied ü"],
  );
  assert.equal(calls.filter(([name]) => name === "showEmoji").length, 1);
  assert.equal(answers.emoji?.error, undefined);
  // The menu was shown the labels, and the id of the item at the index chosen comes back.
  assert.deepEqual(calls.find(([name]) => name === "popMenu")?.slice(2, 3), [
    [
      { label: "A", enabled: true },
      { label: "B", enabled: true },
    ],
  ]);
  assert.equal(answers.menu?.value, "b");
  // A submenu reaches the system with its own labels, and the index chosen is read as the handler counts.
  assert.deepEqual(calls.filter(([name]) => name === "popMenu")[1]?.slice(2, 3), [
    [
      {
        label: "S",
        enabled: true,
        items: [
          { label: "A", enabled: true },
          { label: "B", enabled: true },
        ],
      },
      { label: "C", enabled: false },
    ],
  ]);
  assert.equal(answers.submenu?.value, "b");
  // A submenu in a submenu never reaches the system.
  assert.match(answers.deepMenu?.error ?? "", /refused: menu:pop \(wrong shape\)$/);
  // With no point the system is given none (the scenario's JSON shows it as null) and the menu opens at the pointer.
  for (const call of calls.filter(([name]) => name === "popMenu").slice(0, 2))
    assert.equal(call[3] ?? null, null);
  // A point the page names reaches the system as it was given.
  assert.deepEqual(calls.filter(([name]) => name === "popMenu")[2]?.slice(2), [
    [{ label: "A", enabled: true }],
    { x: 12, y: 340 },
  ]);
  assert.equal(answers.menuAt?.error, undefined);
  assert.match(answers.badPoint?.error ?? "", /refused: menu:pop \(wrong shape\)$/);
  assert.equal(calls.filter(([name]) => name === "popMenu").length, 3);
});

test("the open panel brings the chosen file's name, type and bytes, and the save panel writes the bytes where it was told", () => {
  assert.deepEqual(live.answers.open, [
    { name: "notes.txt", type: "text/plain", bytes: [97, 98, 99] },
  ]);
  assert.deepEqual(live.calls.find(([name]) => name === "pickFiles")?.slice(2), ["attachments"]);
  assert.equal(live.answers.save?.value, true);
  // The name offered to the panel holds no folder.
  assert.deepEqual(live.calls.find(([name]) => name === "pickSavePath")?.slice(2), [".._out.bin"]);
  assert.deepEqual(live.saved, [7, 8, 9]);
  assert.deepEqual(live.savedFolder, ["out.bin"], "no temporary file is left");
});

test("the picture panel offers every picture the app takes, HEIC and TIFF among them, and one file", () => {
  const [picture, attachments] = live.panels;
  assert.deepEqual(picture?.properties, ["openFile"]);
  assert.deepEqual(
    picture?.filters?.flatMap((filter) => filter.extensions),
    ["png", "jpg", "jpeg", "gif", "webp", "bmp", "avif", "heic", "heif", "tif", "tiff"],
  );
  assert.deepEqual(attachments?.properties, ["openFile", "multiSelections"]);
  assert.equal(attachments?.filters, undefined);
});

test("the settings are read, changed, kept in the data folder's one file and announced", () => {
  const before = value<{ appearance: string }>("prefsBefore").appearance;
  const after = value<{ appearance: string; columns: object }>("prefsAfter");
  assert.equal(before, "System");
  assert.equal(after.appearance, "Dark");
  assert.deepEqual(after.columns, { sidebar: 200 });
  assert.deepEqual(live.prefsFile, after);
  assert.deepEqual(live.userDataFiles, ["prefs.json"]);
  assert.deepEqual(live.heard, [after]);
});

test("the login item is read as one of the contract's words, set through the seam, and the notification access is undecided", () => {
  assert.ok(
    ["enabled", "requires-approval", "not-registered"].includes(
      live.answers.loginRead?.value as string,
    ),
    JSON.stringify(live.answers.loginRead),
  );
  assert.equal(live.answers.loginSet?.value, "enabled");
  assert.deepEqual(
    live.calls.find(([name]) => name === "setLoginItem"),
    ["setLoginItem", true],
  );
  assert.equal(live.answers.notifications?.value, "undecided");
});
