/**
 * The recovery sheet's logic apart from its drawing (P9 design 4.3), and the key typed one key at a time: when `Confirm` is
 * possible, the answers sent, the print's order and what is wiped. Carried from the frozen app's `RecoverySheetTests`; its
 * secure-input case is the main process's here (`windows`), and a sheet that goes away with its phase declines nothing, since
 * the link has ended it by then. What is drawn is `sheet.window.ts`'s. The secrets are synthetic.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createSheet, type SheetHost } from "../../../desktop/pages/pairing/secret/sheet-model.ts";
import { createTypedKey } from "../../../desktop/pages/pairing/secret/typed-key.ts";
import { formatRecoveryKey, RECOVERY_SYMBOLS } from "../../../desktop/recovery-text.ts";

const bytes = () => Uint8Array.from({ length: 32 }, (_, i) => (i * 7 + 1) & 255);
/** The key as a person writes it down: 53 symbols with their dashes. */
const WRITTEN = formatRecoveryKey(bytes());
const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

const down = (key: string, more: Partial<{ metaKey: boolean; ctrlKey: boolean }> = {}) => ({
  key,
  metaKey: false,
  ctrlKey: false,
  ...more,
});

function type(typed: ReturnType<typeof createTypedKey>, text: string) {
  for (const key of text) typed.press(down(key));
}

/** A sheet on a host of the test's own, whose answers the test gives. */
function rig() {
  const asked: { method: keyof SheetHost; argument: unknown }[] = [];
  const waiting: { resolve(value: unknown): void; reject(error: Error): void }[] = [];
  const method = (name: keyof SheetHost) => (argument?: unknown) =>
    new Promise<never>((resolve, reject) => {
      asked.push({ method: name, argument });
      waiting.push({ resolve: resolve as (value: unknown) => void, reject });
    });
  const sheet = createSheet({
    recoveryKey: method("recoveryKey"),
    sheetAnswer: method("sheetAnswer"),
    printWindow: method("printWindow"),
    writeClipboard: method("writeClipboard"),
  } as unknown as SheetHost);
  return {
    sheet,
    asked,
    calls: (name: keyof SheetHost) =>
      asked.filter((call) => call.method === name).map((call) => call.argument),
    /** Answers the oldest call still waiting. */
    async answer(value?: unknown) {
      waiting.shift()?.resolve(value);
      await settled();
    },
    async reject() {
      waiting.shift()?.reject(new Error("refused"));
      await settled();
    },
  };
}

/** A sheet that has had its key. */
async function showing(secret = bytes()) {
  const made = rig();
  made.sheet.open();
  await made.answer(secret);
  return { ...made, secret };
}

const symbols = (sheet: ReturnType<typeof createSheet>) =>
  sheet.withSymbols((values) => Array.from(values, (v) => RECOVERY_SYMBOLS.charAt(v)).join(""));

test("each key typed adds its symbol's value, read as Crockford reads it", () => {
  const typed = createTypedKey();
  type(typed, "aAiIlLoO019*~$=U");
  assert.deepEqual([...typed.values()], [10, 10, 1, 1, 1, 1, 0, 0, 0, 1, 9, 32, 33, 34, 35, 36]);
  assert.equal(typed.count(), 16);
});

test("hyphens, spaces and other characters add nothing, and the field takes them all", () => {
  const typed = createTypedKey();
  for (const key of ["-", " ", "!", "é", "ſ", "_", "."])
    assert.equal(typed.press(down(key)), true, key);
  assert.equal(typed.count(), 0);
});

test("Backspace and Delete remove one, down to none", () => {
  const typed = createTypedKey();
  type(typed, "ABC");
  assert.equal(typed.press(down("Backspace")), true);
  assert.equal(typed.press(down("Delete")), true);
  assert.deepEqual([...typed.values()], [10]);
  typed.press(down("Delete"));
  assert.equal(typed.press(down("Backspace")), true, "with nothing typed");
  assert.equal(typed.count(), 0);
});

test("a key typed past the 53rd adds nothing", () => {
  const typed = createTypedKey();
  type(typed, "7".repeat(53));
  assert.equal(typed.press(down("8")), true);
  assert.equal(typed.count(), 53);
  assert.ok(typed.values().every((value) => value === 7));
});

test("Return, Escape, Tab, chords and a composition pass on, and change nothing", () => {
  const typed = createTypedKey();
  type(typed, "AB");
  const passing = [
    ...["Enter", "Escape", "Tab", "Shift", "Dead", "ArrowLeft", "F1", "Process"].map((k) =>
      down(k),
    ),
    down("v", { metaKey: true }),
    down("a", { ctrlKey: true }),
    down("Backspace", { metaKey: true }),
    { ...down("a"), isComposing: true },
    { ...down("Backspace"), isComposing: true },
  ];
  for (const event of passing) assert.equal(typed.press(event), false, JSON.stringify(event));
  assert.deepEqual([...typed.values()], [10, 11]);
});

test("the values are a view of the one array, which a wipe zeroes, and each change is told", () => {
  const typed = createTypedKey();
  let told = 0;
  const stop = typed.subscribe(() => told++);
  type(typed, "ZZ-");
  assert.equal(told, 2, "a dash changes nothing");
  const held = typed.values();
  typed.wipe();
  assert.equal(typed.count(), 0);
  assert.deepEqual([...held], [0, 0]);
  assert.equal(told, 3);
  type(typed, "Z");
  typed.press(down("Backspace"));
  assert.deepEqual([...held], [0, 0], "a removed symbol is zeroed");
  stop();
  type(typed, "Z");
  assert.equal(told, 5);
});

test("the sheet asks for its key once and holds its bytes", async () => {
  const { sheet, calls, answer } = rig();
  assert.equal(sheet.get().shown, false);
  sheet.open();
  sheet.open();
  assert.equal(calls("recoveryKey").length, 1);
  await answer(bytes());
  assert.equal(sheet.get().shown, true);
  assert.equal(symbols(sheet), WRITTEN.replaceAll("-", ""));
});

test("the symbol values lent are zeroed after the call", async () => {
  const { sheet } = await showing();
  let lent: Uint8Array = new Uint8Array(0);
  sheet.withSymbols((values) => {
    lent = values;
  });
  assert.equal(lent.length, 53);
  assert.ok(lent.every((value) => value === 0));
});

test("a null answer and a failed request draw no key and leave Confirm off", async () => {
  for (const failing of [false, true]) {
    const { sheet, calls, answer, reject } = rig();
    sheet.open();
    await (failing ? reject() : answer(null));
    assert.equal(sheet.get().shown, false);
    assert.equal(symbols(sheet), undefined);
    type(sheet.typed, "0".repeat(53));
    assert.equal(sheet.matches(), false);
    sheet.confirm();
    assert.deepEqual(calls("sheetAnswer"), []);
    sheet.cancel();
    assert.deepEqual(calls("sheetAnswer"), [{ confirmed: false }]);
  }
});

test("Confirm is possible only for the whole key as shown", async () => {
  const { sheet, calls } = await showing();
  type(sheet.typed, WRITTEN.slice(0, 40));
  assert.equal(sheet.matches(), false, "a short text never matches");
  sheet.confirm();
  assert.deepEqual(calls("sheetAnswer"), []);
  type(sheet.typed, WRITTEN.slice(40).toLowerCase());
  assert.equal(sheet.typed.count(), 53, "dashes are ignored");
  assert.equal(sheet.matches(), true, "lower case reads the same");
  sheet.confirm();
  assert.deepEqual(calls("sheetAnswer"), [{ confirmed: true }]);
  assert.equal(sheet.get().answered, true);
});

test("one wrong symbol at any place never matches", async () => {
  const { sheet, calls } = await showing();
  const written = WRITTEN.replaceAll("-", "");
  for (let i = 0; i < 53; i++) {
    sheet.typed.wipe();
    const wrong = written[i] === "0" ? "2" : "0";
    type(sheet.typed, written.slice(0, i) + wrong + written.slice(i + 1));
    assert.equal(sheet.typed.count(), 53);
    assert.equal(sheet.matches(), false, `place ${i}`);
    sheet.confirm();
  }
  assert.deepEqual(calls("sheetAnswer"), []);
});

test("the first answer stands, whichever it is", async () => {
  const yes = await showing();
  type(yes.sheet.typed, WRITTEN);
  yes.sheet.confirm();
  yes.sheet.confirm();
  yes.sheet.cancel();
  assert.deepEqual(yes.calls("sheetAnswer"), [{ confirmed: true }]);
  const no = await showing();
  type(no.sheet.typed, WRITTEN);
  no.sheet.cancel();
  no.sheet.cancel();
  no.sheet.confirm();
  assert.deepEqual(no.calls("sheetAnswer"), [{ confirmed: false }]);
});

test("an answer that failed to be sent answered nothing: it can be given again", async () => {
  const { sheet, calls, reject } = await showing();
  sheet.cancel();
  await reject();
  assert.equal(sheet.get().answered, false);
  sheet.cancel();
  assert.equal(calls("sheetAnswer").length, 2);
});

test("closing zeroes the bytes and the typed key, sends nothing, and nothing is sent after it", async () => {
  const { sheet, asked, secret } = await showing();
  type(sheet.typed, WRITTEN);
  const held = sheet.typed.values();
  const sent = asked.length;
  sheet.close();
  assert.ok(
    secret.every((byte) => byte === 0),
    "the bytes the host gave",
  );
  assert.ok(
    held.every((value) => value === 0),
    "the typed values",
  );
  assert.equal(sheet.typed.count(), 0);
  assert.equal(symbols(sheet), undefined);
  assert.equal(sheet.matches(), false);
  sheet.close();
  sheet.confirm();
  sheet.cancel();
  sheet.print((change) => change());
  assert.equal(asked.length, sent);
});

test("a key that arrives after the sheet is gone is zeroed at once", async () => {
  const { sheet, answer } = rig();
  sheet.open();
  sheet.close();
  const secret = bytes();
  await answer(secret);
  assert.ok(secret.every((byte) => byte === 0));
  assert.equal(sheet.get().shown, false);
});

test("Print draws the sheet without the key before it asks, and asks once while one is pending", async () => {
  const { sheet, calls, answer, reject } = await showing();
  const order: string[] = [];
  const commit = (change: () => void) => {
    change();
    order.push(`drawn, printing ${sheet.get().printing}, asked ${calls("printWindow").length}`);
  };
  sheet.print(commit);
  assert.deepEqual(order, ["drawn, printing true, asked 0"]);
  assert.equal(calls("printWindow").length, 1);
  sheet.print(commit);
  assert.equal(calls("printWindow").length, 1);
  await answer();
  assert.equal(sheet.get().printing, false);
  sheet.print(commit);
  await reject();
  assert.equal(sheet.get().printing, false, "a print that failed gives the key back too");
});

test("nothing but the key's return waits for the print's answer", async () => {
  const { sheet, calls } = await showing();
  sheet.print((change) => change());
  type(sheet.typed, WRITTEN);
  assert.equal(sheet.matches(), true);
  sheet.confirm();
  assert.deepEqual(calls("sheetAnswer"), [{ confirmed: true }]);
});

test("Copy writes the public lines it is given, and a failure is silent", async () => {
  const { sheet, calls, reject } = await showing();
  sheet.copy("Person: 00\nRelay: relay.example:1\nRelay key: 04");
  await reject();
  assert.deepEqual(calls("writeClipboard"), [
    { text: "Person: 00\nRelay: relay.example:1\nRelay key: 04" },
  ]);
});

test("no page names the functions that make or read a string of a recovery key", () => {
  const pages = join(import.meta.dirname, "..", "..", "..", "desktop", "pages");
  const files = readdirSync(pages, { recursive: true, encoding: "utf8" }).filter((file) =>
    /\.tsx?$/.test(file),
  );
  assert.ok(files.includes("pairing/secret/sheet.tsx"));
  assert.deepEqual(
    files.filter((file) =>
      /\b(formatRecoveryKey|readRecoveryKey)\b/.test(readFileSync(join(pages, file), "utf8")),
    ),
    [],
  );
});
