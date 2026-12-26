/**
 * `npm run menu-bar:images`'s script as a process: a failure and a run that hangs each end it with a
 * line and a code of their own. It runs from a copy of its folders, so that nothing is written over
 * the committed images.
 */
import assert from "node:assert/strict";
import {
  chmodSync,
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { electronBinary } from "../../../desktop/build/electron-binary.ts";
import { tempDirSync } from "../../support/temp.ts";
import { finish, launch } from "./run.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const SCRIPT = join("desktop", "build", "menu-bar-images.ts");

/**
 * Runs a copy of the script, with `draw` in place of the drawing's source, `limit` of its time limit and, with `keptProfile`, a
 * profile that cannot be removed. The run's own limit is past the script's, which so ends a run that hangs and says why.
 */
async function run(change: { draw?: string | null; limit?: number; keptProfile?: boolean }) {
  const copy = tempDirSync("pardner-test-images-");
  writeFileSync(join(copy, "package.json"), '{ "type": "module" }\n');
  for (const file of [
    SCRIPT,
    join("desktop", "build", "menu-bar-draw.js"),
    join("desktop", "main", "os", "menu-bar-look.ts"),
    join("desktop", "main", "os", "window-place.ts"),
    join("app", "pages", "shared", "logo-paths.ts"),
  ]) {
    mkdirSync(dirname(join(copy, file)), { recursive: true });
    cpSync(join(ROOT, file), join(copy, file));
  }
  const draw = join(copy, "desktop", "build", "menu-bar-draw.js");
  if (change.draw === null) rmSync(draw);
  else if (change.draw !== undefined) writeFileSync(draw, change.draw);
  const edit = (from: string | RegExp, to: string, names: string) => {
    const source = readFileSync(join(copy, SCRIPT), "utf8");
    const edited = source.replace(from, to);
    assert.notEqual(edited, source, `the script ${names}`);
    writeFileSync(join(copy, SCRIPT), edited);
  };
  if (change.limit !== undefined)
    edit(/const LIMIT_MS = [\d_]+;/, `const LIMIT_MS = ${change.limit};`, "names its time limit");
  // A folder in the profile that lets nothing out of it.
  if (change.keptProfile) {
    const set = 'app.setPath("userData", profile);';
    edit(
      set,
      `${set}
const fs = process.getBuiltinModule("node:fs");
fs.mkdirSync(join(profile, "kept", "in"), { recursive: true });
fs.chmodSync(join(profile, "kept"), 0o500);`,
      "sets its profile",
    );
  }
  // The profile is made in the copy, which is removed with it.
  const exit = await finish(launch(electronBinary(), [join(copy, SCRIPT)], { TMPDIR: copy }));
  for (const name of readdirSync(copy))
    if (change.keptProfile && name.startsWith("pardner-menu-bar-"))
      chmodSync(join(copy, name, "kept"), 0o700);
  const out = join(copy, "desktop", "build", "menu-bar");
  return { ...exit, images: () => readdirSync(out).length };
}

// Six faces and the eight frames of the turning arc in both looks, each at 1x and 2x.
const IMAGES = 44;

test("it writes every image and ends", async () => {
  const done = await run({});
  assert.equal(done.timedOut, false, done.stderr);
  assert.equal(done.code, 0, done.stderr);
  assert.equal(done.images(), IMAGES);
});

test("a failure ends it with a line that says why and a code that is not zero", async () => {
  const done = await run({ draw: null });
  assert.equal(done.timedOut, false, `it did not end by itself: ${done.stderr}`);
  assert.equal(done.code, 1, done.stderr);
  assert.match(done.stderr, /pardner: the menu bar images were not drawn: .*ENOENT/);
});

test("a profile that cannot be removed does not keep it from ending", async () => {
  const done = await run({ keptProfile: true });
  assert.equal(done.timedOut, false, `it did not end by itself: ${done.stderr}`);
  assert.equal(done.code, 0, done.stderr);
  assert.equal(done.images(), IMAGES);
  assert.match(done.stderr, /pardner: the temporary profile was not removed: .*EACCES/);
});

test("a drawing that never answers ends at the script's own time limit", async () => {
  const done = await run({ draw: "globalThis.draw = () => new Promise(() => {});", limit: 3_000 });
  assert.equal(done.timedOut, false, `it did not end by itself: ${done.stderr}`);
  assert.equal(done.code, 1, done.stderr);
  assert.match(done.stderr, /pardner: the menu bar images were not drawn: no end in 3 s/);
});
