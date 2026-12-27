/**
 * What a drawn text asks of the host it is given: its requests, and a refusal that is quiet. The module holds no host of
 * its own, so it is run with no `window`. And which page's entry gives the host that opens a table's window.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { senderMayCall, WINDOWS, type WindowKind } from "../../../app/host-interface.ts";
import {
  copyText,
  openAddress,
  useTextHost,
  withTables,
} from "../../../app/pages/shared/markdown/host.ts";
import { blank } from "../../support/source-scan.ts";

/** Waits for the turns on which a rejection nobody handled would be reported. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

/** A host that records each request and answers it. */
function recording() {
  const seen: unknown[] = [];
  const method = (name: string) => async (argument: unknown) => {
    seen.push([name, argument]);
    return undefined;
  };
  return {
    seen,
    host: {
      openLink: method("openLink"),
      writeClipboard: method("writeClipboard"),
      openWindow: method("openWindow"),
    },
  };
}

test("a request goes to the given host's method with its argument", () => {
  const { seen, host } = recording();
  openAddress(host, "https://example.com/");
  copyText(host, "x");
  assert.deepEqual(seen, [
    ["openLink", { url: "https://example.com/" }],
    ["writeClipboard", { text: "x" }],
  ]);
});

test("a host with tables asks for the table's window too, from a message's paragraph size", () => {
  const { seen, host } = recording();
  const given = withTables(host);
  given.openTable?.("|a|", 2);
  given.openTable?.("|a|", 1, true);
  openAddress(given, "https://example.com/");
  copyText(given, "x");
  assert.deepEqual(seen, [
    ["openWindow", { content: { kind: "table", text: "|a|", piece: 2, size: 14 } }],
    // A table of a file's preview: its window reads the text as the preview did.
    ["openWindow", { content: { kind: "table", text: "|a|", piece: 1, size: 14, file: true } }],
    ["openLink", { url: "https://example.com/" }],
    ["writeClipboard", { text: "x" }],
  ]);
});

test("a host call that throws at once, or answers with a refusal, is no error of the page", async () => {
  const rejections: unknown[] = [];
  const hear = (reason: unknown) => rejections.push(reason);
  process.on("unhandledRejection", hear);
  try {
    const host = {
      openLink: () => {
        throw new Error("sync");
      },
      writeClipboard: () => Promise.reject(new Error("refused")),
      openWindow: () => Promise.reject(new Error("refused")),
    };
    openAddress(host, "https://example.com/");
    copyText(host, "x");
    withTables(host).openTable?.("|a|", 0);
    await settle();
    assert.deepEqual(rejections, []);
  } finally {
    process.off("unhandledRejection", hear);
  }
});

test("a text drawn with no host above it throws, so that a page that gives none shows at once", () => {
  const text = () => String(useTextHost());
  assert.throws(() => renderToString(createElement(text)), /no TextHost is given/);
});

test("a page's entry gives a table opener exactly when it draws texts and its window may open a table", () => {
  const content = { kind: "table", text: "|a|", piece: 0, size: 14 };
  const channel = "ab".repeat(32);
  const pages = join(import.meta.dirname, "..", "..", "..", "app", "pages");
  const opening: WindowKind[] = [];
  for (const kind of Object.keys(WINDOWS) as WindowKind[]) {
    const file = join(pages, WINDOWS[kind].entry, "main.tsx");
    const entry = blank(readFileSync(file, "utf8"), { keepText: true });
    // A page draws texts when its entry gives them a host, and that host opens tables when it is `withTables`'.
    const draws = /<TextHost\b/.test(entry);
    const gives = /\bwithTables\(|\bopenTable\b/.test(entry);
    // Some rules hang on what the window was opened with.
    const may = [null, { channel }].some((binding) =>
      senderMayCall(kind, binding, "window:open", { content }),
    );
    assert.equal(gives, draws && may, kind);
    if (gives) opening.push(kind);
  }
  assert.deepEqual(opening, ["main", "thread"]);
});
