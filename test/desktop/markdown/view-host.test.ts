/**
 * What the view asks of the host (`window.host`): a request the host refuses, and a page that has no host, are quiet.
 * The preload's `window.host` cannot be taken away in a real window (the bridge makes it non-configurable), so the
 * module is run against a `window` of its own.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { copyText, openAddress } from "../../../desktop/pages/shared/markdown/host.ts";

const scope = globalThis as { window?: unknown };
afterEach(() => {
  delete scope.window;
});

/** Waits for the turns on which a rejection nobody handled would be reported. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test("a request goes to the host's method with its argument", () => {
  const seen: unknown[] = [];
  scope.window = {
    host: {
      openLink: (argument: unknown) => (seen.push(["openLink", argument]), Promise.resolve()),
      writeClipboard: (argument: unknown) => (
        seen.push(["writeClipboard", argument]), Promise.resolve()
      ),
    },
  };
  openAddress("https://example.com/");
  copyText("x");
  assert.deepEqual(seen, [
    ["openLink", { url: "https://example.com/" }],
    ["writeClipboard", { text: "x" }],
  ]);
});

test("a page with no host asks nothing and throws nothing", () => {
  scope.window = {};
  openAddress("https://example.com/");
  copyText("x");
  delete scope.window;
  openAddress("https://example.com/");
  copyText("x");
});

test("a host call that throws at once, or answers with a refusal, is no error of the page", async () => {
  const rejections: unknown[] = [];
  const hear = (reason: unknown) => rejections.push(reason);
  process.on("unhandledRejection", hear);
  try {
    scope.window = {
      host: {
        openLink: () => {
          throw new Error("sync");
        },
        writeClipboard: () => Promise.reject(new Error("refused")),
      },
    };
    openAddress("https://example.com/");
    copyText("x");
    await settle();
    assert.deepEqual(rejections, []);
  } finally {
    process.off("unhandledRejection", hear);
  }
});
