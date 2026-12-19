/**
 * `picture:convert` (`desktop/main/pictures.ts`, P9 design 4.5): a picture Chromium cannot decode is
 * made a PNG by `sips`, from a folder of its own that is gone when the answer is. A fake `sips` says
 * how it is asked and each way it can fail; the real one, on a Mac, what it makes of real files.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";
import { createPictures } from "../../desktop/main/pictures.ts";
import { Refusal } from "../../desktop/main/router.ts";
import { tempDirSync } from "../support/temp.ts";
import { png } from "./panels/png.ts";

const SIPS = "/usr/bin/sips";
const bytes = new Uint8Array([1, 2, 3]);
const OUT = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
const mac = process.platform === "darwin";

const rootOf = () => join(tempDirSync("pardner-test-pictures-"), "id-convert");
const left = (root: string) => (existsSync(root) ? readdirSync(root) : []);

/** What `sips -g` prints of a file of this size; `<nil>` is its word for a file it cannot read. */
const printed = (width: number | string, height: number | string) =>
  `/x/in\n  pixelWidth: ${width}\n  pixelHeight: ${height}\n`;

interface Run {
  file: string;
  args: string[];
  timeout: number;
}

/** A converter over a `sips` that prints `size`, writes `OUT` where it is told to, or throws. */
function harness(size: string, how: { size?: Error; convert?: Error; writes?: boolean } = {}) {
  const root = rootOf();
  const runs: Run[] = [];
  const seen: { input: number[]; mode: number[] }[] = [];
  const pictures = createPictures(root, async (file, args, timeout) => {
    runs.push({ file, args, timeout });
    if (args[0] === "-g") {
      const input = args.at(-1) ?? "";
      seen.push({
        input: [...readFileSync(input)],
        mode: [root, dirname(input), input].map((path) => statSync(path).mode & 0o777),
      });
      if (how.size) throw how.size;
      return size;
    }
    if (how.convert) throw how.convert;
    if (how.writes !== false) writeFileSync(args.at(-1) ?? "", OUT);
    return "";
  });
  return { pictures, root, runs, seen };
}

test("sips is asked for the size, then for a PNG, in a private folder of the conversion's own that goes with the answer", async () => {
  const { pictures, root, runs, seen } = harness(printed(400, 200));
  assert.deepEqual(await pictures.convert(bytes), { is: "png", bytes: OUT });
  const [size, convert] = runs;
  const input = size?.args.at(-1) ?? "";
  assert.deepEqual(
    [size?.file, size?.args.slice(0, -1)],
    [SIPS, ["-g", "pixelWidth", "-g", "pixelHeight"]],
  );
  assert.equal(dirname(dirname(input)), root);
  assert.deepEqual(
    [convert?.file, convert?.args],
    [SIPS, ["-s", "format", "png", input, "--out", convert?.args.at(-1)]],
  );
  assert.equal(dirname(convert?.args.at(-1) ?? ""), dirname(input), "the output beside the input");
  assert.notEqual(basename(convert?.args.at(-1) ?? ""), basename(input));
  assert.deepEqual(seen, [{ input: [1, 2, 3], mode: [0o700, 0o700, 0o600] }]);
  assert.ok(
    runs.every((run) => run.timeout > 0),
    "each run has a time limit",
  );
  assert.deepEqual(left(root), [], "both files and their folder are gone");
});

test("only a picture longer than 1024 is shrunk, since -Z also enlarges", async () => {
  for (const [width, height, shrunk] of [
    [1024, 1024, false],
    [1025, 16, true],
    [16, 1025, true],
    [16, 16, false],
  ] as const) {
    const { pictures, runs } = harness(printed(width, height));
    await pictures.convert(bytes);
    assert.equal(runs[1]?.args.includes("-Z"), shrunk, `${width}x${height}`);
    if (shrunk) assert.deepEqual(runs[1]?.args.slice(3, 5), ["-Z", "1024"]);
  }
});

test("a shorter side under 16 pixels is refused before any conversion", async () => {
  for (const [width, height] of [
    [15, 400],
    [400, 15],
    [8, 4],
    [0, 0],
  ] as const) {
    const { pictures, root, runs } = harness(printed(width, height));
    assert.deepEqual(await pictures.convert(bytes), { is: "refused", why: "too-small" });
    assert.equal(runs.length, 1, `${width}x${height}`);
    assert.deepEqual(left(root), []);
  }
});

test("a file sips cannot read is unreadable, whichever way sips says it, and nothing is left", async () => {
  const cases = {
    "no size": harness(printed("<nil>", "<nil>")),
    "a warning alone": harness("Warning: /x/in not a valid file - skipping\n"),
    "the size's run fails or outlives its limit": harness("", { size: new Error("killed") }),
    "the conversion fails": harness(printed(20, 20), { convert: new Error("Error 13") }),
    // sips exits 0 for a file it skips.
    "no output": harness(printed(20, 20), { writes: false }),
  };
  for (const [what, { pictures, root }] of Object.entries(cases)) {
    assert.deepEqual(await pictures.convert(bytes), { is: "refused", why: "unreadable" }, what);
    assert.deepEqual(left(root), [], what);
  }
});

test("two conversions at once have a folder each", async () => {
  const { pictures, root, runs } = harness(printed(20, 20));
  await Promise.all([pictures.convert(bytes), pictures.convert(bytes)]);
  const folders = runs
    .filter((run) => run.args[0] === "-g")
    .map((run) => dirname(run.args.at(-1) ?? ""));
  assert.equal(new Set(folders).size, 2);
  assert.deepEqual(left(root), []);
});

test("a folder that cannot be written refuses the request with no path in its words", async () => {
  const root = rootOf();
  writeFileSync(root, "a file where the folder goes");
  const pictures = createPictures(root, async () => assert.fail("no run"));
  await assert.rejects(pictures.convert(bytes), (error: unknown) => {
    assert.ok(error instanceof Refusal);
    assert.equal(error.message, "refused: picture:convert (not converted)");
    return true;
  });
});

test("a sweep removes what a run that ended midway left, and a root that is not there is no error", () => {
  const root = rootOf();
  const pictures = createPictures(root);
  pictures.sweep();
  mkdirSync(join(root, "c-left"), { recursive: true });
  writeFileSync(join(root, "c-left", "in"), "an earlier run's");
  pictures.sweep();
  assert.equal(existsSync(root), false);
});

// MARK: the real sips

/** `source` (a PNG) as a file of another format. */
function as(format: "tiff" | "heic" | "jpeg", source: Uint8Array): Uint8Array {
  const folder = tempDirSync("pardner-test-sips-");
  writeFileSync(join(folder, "in.png"), source);
  execFileSync(
    SIPS,
    ["-s", "format", format, join(folder, "in.png"), "--out", join(folder, "out")],
    { stdio: "ignore", timeout: 60_000 },
  );
  return new Uint8Array(readFileSync(join(folder, "out")));
}

const sizeOfPng = (data: Uint8Array) => {
  const head = Buffer.from(data.subarray(0, 24));
  assert.equal(head.subarray(1, 4).toString(), "PNG");
  return [head.readUInt32BE(16), head.readUInt32BE(20)];
};

test("on a Mac a TIFF and a HEIC come out as PNGs of their size, a large one shrunk", {
  skip: !mac,
}, async () => {
  const pictures = createPictures(rootOf());
  for (const format of ["tiff", "heic"] as const) {
    const answer = await pictures.convert(as(format, png(40, 20)));
    assert.ok(answer.is === "png", `${format}: ${JSON.stringify(answer)}`);
    assert.deepEqual(sizeOfPng(answer.bytes), [40, 20], format);
  }
  const large = await pictures.convert(as("tiff", png(2048, 512)));
  assert.ok(large.is === "png");
  assert.deepEqual(sizeOfPng(large.bytes), [1024, 256]);
});

test("on a Mac an 8x4 TIFF is too small, and an empty file and a text are unreadable", {
  skip: !mac,
}, async () => {
  const pictures = createPictures(rootOf());
  assert.deepEqual(await pictures.convert(as("tiff", png(8, 4))), {
    is: "refused",
    why: "too-small",
  });
  for (const data of [new Uint8Array(0), new TextEncoder().encode("no picture\n")])
    assert.deepEqual(await pictures.convert(data), { is: "refused", why: "unreadable" });
});
