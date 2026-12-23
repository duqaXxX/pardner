/**
 * The QR code the main process draws (`desktop/main/qr-code.ts`): over the real addon, built from
 * `desktop/native/` into a scratch folder and read back with Core Image's detector, on macOS alone;
 * and over what stands for an addon that is missing or fails.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { before, type TestContext, test } from "node:test";
import { MAX_JOIN_CODE } from "../../app/host-interface.ts";
import { Refusal } from "../../app/main/router.ts";
import { createQrCode } from "../../desktop/main/qr-code.ts";
import { tempDirSync } from "../support/temp.ts";

const skip = process.platform === "darwin" ? false : "the addon is Core Image's, on macOS";
const BUILD = join(import.meta.dirname, "..", "..", "desktop", "native", "build.sh");

/** Prints what Core Image's detector reads in the picture at the argument, one line per code. */
const DECODE = `import CoreImage
import Foundation
let image = CIImage(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))!
let detector = CIDetector(ofType: CIDetectorTypeQRCode, context: nil, options: [CIDetectorAccuracy: CIDetectorAccuracyHigh])!
for case let code as CIQRCodeFeature in detector.features(in: image) { print(code.messageString ?? "") }
`;

let folder = "";
let draw: (text: string) => Uint8Array;
before(
  () => {
    if (skip) return;
    folder = tempDirSync("pardner-test-qr-");
    execFileSync(BUILD, [folder], { stdio: "pipe", timeout: 300_000 });
    writeFileSync(join(folder, "decode.swift"), DECODE);
    execFileSync("swiftc", [join(folder, "decode.swift"), "-o", join(folder, "decode")], {
      stdio: "pipe",
      timeout: 300_000,
    });
    draw = createQrCode(join(folder, "qrcode.node"));
  },
  { timeout: 600_000 },
);

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** What the detector reads in the picture of `text`. */
function scanned(text: string): string {
  const png = draw(text);
  assert.deepEqual([...png.subarray(0, 8)], PNG);
  const file = join(folder, "code.png");
  writeFileSync(file, png);
  return execFileSync(join(folder, "decode"), [file], { encoding: "utf8", timeout: 60_000 });
}

test("the picture is a PNG that reads back to the text", { skip }, () => {
  // The shape of a join code, with invented values.
  const text = JSON.stringify({
    v: 1,
    address: "relay.example.net:7443",
    relayKey: `04${"0123456789abcdef".repeat(8)}`,
    person: "9f".repeat(32),
  });
  assert.equal(scanned(text), `${text}\n`);
});

test("the picture is square, with a white margin of four modules around the code", { skip }, () => {
  const png = draw("x");
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const [width, height] = [view.getUint32(16), view.getUint32(20)];
  assert.equal(width, height);
  // Version 1 is 21 modules; four of margin on each side, each module 8 pixels.
  assert.equal(width, (21 + 8) * 8);
});

test("the longest text the request takes is drawn", { skip }, () => {
  const text = "x".repeat(MAX_JOIN_CODE);
  assert.equal(scanned(text), `${text}\n`);
});

test("a text past what a QR code holds is refused, and the next one is drawn", { skip }, () => {
  // The request's bound counts UTF-16 units; three bytes each pass the code's capacity.
  assert.throws(() => draw("€".repeat(MAX_JOIN_CODE)), refused);
  assert.equal(scanned("after"), "after\n");
});

const refused = (error: unknown) => {
  assert.ok(error instanceof Refusal);
  // No path of the Mac reaches the page.
  assert.equal(error.message, "refused: devices:qr (not drawn)");
  return true;
};

/** What the main process writes to its log while `t` runs. */
function logged(t: TestContext): string[] {
  const lines: string[] = [];
  t.mock.method(console, "error", (line: string) => void lines.push(line));
  return lines;
}

test("an addon that is not there is a refusal, not the end of the process", (t) => {
  const lines = logged(t);
  const none = createQrCode(join(tempDirSync("pardner-test-no-qr-"), "qrcode.node"));
  assert.throws(() => none("x"), refused);
  assert.throws(() => none("x"), refused);
  // The page hears no cause, so the log holds it.
  assert.equal(lines.length, 2);
  assert.match(lines[0] ?? "", /^pardner: the QR code was not drawn: Cannot find module /);
});

test("an addon that throws is a refusal", (t) => {
  const lines = logged(t);
  const file = join(tempDirSync("pardner-test-bad-qr-"), "addon.cjs");
  // An error that names a folder of the Mac, built from fragments as a fixture's path is.
  const path = ["", "Users", "someone", "app"].join("/");
  writeFileSync(file, `exports.png = () => { throw new Error("${path} failed"); };\n`);
  assert.throws(() => createQrCode(file)("a text of the code"), refused);
  assert.deepEqual(lines, [`pardner: the QR code was not drawn: ${path} failed`]);
});
