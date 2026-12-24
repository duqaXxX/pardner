/**
 * What P9 adds to the main process, in real windows: the main window's protection while the recovery
 * key is shown or typed (P9 design 4.4), a quit during the sheet, and the new requests through the
 * preload and the router.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import manifest from "../../../desktop/package.json" with { type: "json" };
import { png } from "../../support/png.ts";
import { tempDirSync } from "../../support/temp.ts";
import { pagesOfEveryKind } from "./pages.ts";
import { runScenario } from "./run.ts";

const state = (protectedContent: boolean, closable: boolean, secured: boolean) => ({
  protected: protectedContent,
  closable,
  secured,
});

test("the main window is protected while the key is shown or typed, and cannot be closed under the sheet", async () => {
  const outcome = await runScenario({ name: "windows-guard" });
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  assert.deepEqual(outcome.result, {
    open: state(false, true, false),
    sheet: state(true, false, true),
    stayed: true,
    blurred: state(true, false, false),
    focused: state(true, false, true),
    entry: state(true, true, true),
    reading: state(false, true, false),
    readingFocused: state(false, true, false),
    destroyed: false,
    early: { ...state(true, false, false), loading: true },
    again: state(true, false, true),
    atQuit: false,
  });
});

test("a quit goes through while the sheet holds the window", async () => {
  const outcome = await runScenario({ name: "windows-guard-quit", limitMs: 60_000 });
  assert.equal(outcome.exit.timedOut, false, "the window that cannot close refused the quit");
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  assert.deepEqual(outcome.result, { asked: true, closable: false });
});

test("a print is answered when its job ends, app:info has the user's name, and a TIFF comes back as a PNG", async () => {
  const temp = tempDirSync("pardner-test-temp-");
  const root = join(temp, `${manifest.identifier}-convert`);
  mkdirSync(root);
  writeFileSync(join(root, "stale"), "an earlier run's");
  const folder = tempDirSync("pardner-test-tiff-");
  writeFileSync(join(folder, "in.png"), png(40, 20));
  execFileSync(
    "/usr/bin/sips",
    ["-s", "format", "tiff", join(folder, "in.png"), "--out", join(folder, "out.tiff")],
    { stdio: "ignore", timeout: 60_000 },
  );
  const outcome = await runScenario({
    name: "windows-calls",
    options: { pages: pagesOfEveryKind(), temp },
    params: { root, tiff: [...readFileSync(join(folder, "out.tiff"))] },
  });
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  const { user, ...rest } = outcome.result as { user: { type: string; bytes: number } };
  assert.deepEqual(rest, {
    swept: true,
    pending: 0,
    converted: { is: "png", start: [80, 78, 71] },
    refused: { is: "refused", why: "unreadable" },
  });
  assert.equal(user.type, "string");
  assert.ok(user.bytes <= 64);
  assert.equal(existsSync(root), false, "the quit swept the conversions' folder");
});
