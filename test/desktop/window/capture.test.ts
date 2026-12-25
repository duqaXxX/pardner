/**
 * `capture.ts`, on pages of its own in the shape of Electron's `WebContents`: what it writes of each, what it does when a step gives
 * nothing, and the file names the upload takes. `evidence.window.ts` has real windows.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { WebContents } from "electron";
import { setFailuresFolder } from "../../support/failures.ts";
import { FakeClock } from "../../support/fake-clock.ts";
import { tempDirSync } from "../../support/temp.ts";
import { beforeLimitMs, capture } from "./capture.ts";
import { SELF_END_GRACE_MS } from "./run.ts";

/** A folder for the evidence, named by the variable until the test ends. */
function evidence(t: TestContext): string {
  const folder = join(tempDirSync("pardner-test-capture-"), "failures");
  setFailuresFolder(t, folder);
  return folder;
}

const never = () => new Promise<never>(() => {});
let ids = 0;

/** A page whose steps answer as told, and the calls it got. The DevTools answer is the protocol's: `data`, base64. */
function page({
  image = async () => "png",
  html = async () => "<html>the page</html>",
  devtools = async () => "devtools",
  attached = false,
  crashed = false,
  destroyed = false,
}: {
  image?: () => Promise<string>;
  html?: () => Promise<string>;
  devtools?: () => Promise<string>;
  attached?: boolean;
  crashed?: boolean;
  destroyed?: boolean;
} = {}) {
  const calls: string[] = [];
  const contents = {
    id: ++ids,
    isDestroyed: () => destroyed,
    isCrashed: () => crashed,
    getURL: () => "app://main/index.html",
    capturePage: async () => {
      calls.push("capturePage");
      const bytes = await image();
      return { isEmpty: () => bytes === "", toPNG: () => Buffer.from(bytes) };
    },
    executeJavaScript: () => {
      calls.push("html");
      return html();
    },
    debugger: {
      isAttached: () => attached,
      attach: () => calls.push("attach"),
      detach: () => calls.push("detach"),
      sendCommand: async (method: string) => {
        calls.push(method);
        return { data: Buffer.from(await devtools()).toString("base64") };
      },
    },
  };
  return { calls, contents: contents as unknown as WebContents };
}

const lines = (folder: string) =>
  readFileSync(join(folder, "log.txt"), "utf8").trimEnd().split("\n");
const only = (folder: string, extension: string) => {
  const [file, ...more] = readdirSync(folder).filter((name) => name.endsWith(extension));
  assert.ok(file !== undefined && more.length === 0, `one ${extension} in ${readdirSync(folder)}`);
  return file;
};

test("a title that starts with a dot gives no hidden file, which the upload leaves out", async (t) => {
  const folder = evidence(t);
  await capture(".pd-block has one width", [page().contents]);
  const files = readdirSync(folder).filter((name) => name !== "log.txt");
  assert.equal(files.length, 2, files.join());
  for (const file of files) assert.match(file, /^-pd-block-has-one-width-/);
});

test("an image and the HTML of each page are left, under names the pinned upload takes, with the full title in them", async (t) => {
  const folder = evidence(t);
  const title = `a suite > a/b: "quoted" <x> | *? \\ é 😀 ${"long ".repeat(40)}-->\nsecond line`;
  await capture(title, [page().contents, page().contents]);
  const files = readdirSync(folder).filter((name) => name !== "log.txt");
  assert.equal(files.length, 4, files.join());
  // What `actions/upload-artifact` refuses a whole upload for (`path-and-artifact-name-validation.ts` of its toolkit) is not in them.
  for (const file of files) assert.match(file, /^[A-Za-z0-9._-]+\.(png|html)$/);
  const [name] = files[0]?.split(`-${process.pid}-`) ?? [];
  assert.equal(name?.length, 80);
  assert.match(name ?? "", /^a-suite---a-b---quoted---x/);
  assert.equal(new Set(files.map((file) => file.replace(/\.\w+$/, ""))).size, 2, "one name each");
  const html = readFileSync(
    join(folder, files.find((file) => file.endsWith(".html")) ?? ""),
    "utf8",
  );
  const whole = title.replaceAll("\n", " ");
  assert.equal(html.split("\n")[0], `<!-- ${whole.replaceAll("-->", "- ->")} -->`);
  assert.ok(html.endsWith("\n<html>the page</html>"));
  assert.equal(lines(folder).length, 2, "one line for each page");
  for (const line of lines(folder)) {
    assert.ok(line.startsWith(`${whole} | a-suite`), line);
    assert.ok(line.endsWith(" | app://main/index.html"), line);
  }
});

test("with the variable unset nothing is written and no page is asked", async (t) => {
  const set = setFailuresFolder(t, undefined);
  const one = page();
  await capture("unset", [one.contents]);
  set("");
  await capture("empty", [one.contents]);
  assert.deepEqual(one.calls, []);
  assert.equal(existsSync("log.txt"), false, "an empty name is not the current folder");
});

test("the pages are asked at once", async (t) => {
  const folder = evidence(t);
  const clock = new FakeClock();
  const pages = [page({ image: never, html: never }), page({ image: never, html: never })];
  const taken = capture(
    "at once",
    pages.map((one) => one.contents),
    clock,
  );
  assert.deepEqual(
    pages.map((one) => one.calls),
    [
      ["capturePage", "html"],
      ["capturePage", "html"],
    ],
  );
  await clock.advance(5);
  await taken;
  assert.equal(readdirSync(folder).filter((name) => name.endsWith(".png")).length, 2);
});

test("a page capturePage fails on is asked through DevTools, and capturePage is not asked for it again", async (t) => {
  const folder = evidence(t);
  const one = page({ image: () => Promise.reject(new Error("no surface")) });
  await capture("first", [one.contents]);
  assert.equal(readFileSync(join(folder, only(folder, ".png")), "utf8"), "devtools");
  await capture("second", [one.contents]);
  assert.equal(one.calls.filter((call) => call === "capturePage").length, 1);
  assert.equal(one.calls.filter((call) => call === "Page.captureScreenshot").length, 2);
  assert.deepEqual(
    one.calls.filter((call) => call === "attach" || call === "detach"),
    ["attach", "detach", "attach", "detach"],
  );
});

test("an empty image counts as a failed one", async (t) => {
  const folder = evidence(t);
  const one = page({ image: async () => "" });
  await capture("empty image", [one.contents]);
  await capture("empty image", [one.contents]);
  assert.equal(one.calls.filter((call) => call === "capturePage").length, 1);
  assert.equal(readdirSync(folder).filter((name) => name.endsWith(".png")).length, 2);
});

test("a page whose capturePage has not answered yet is not asked a second time", async (t) => {
  evidence(t);
  const clock = new FakeClock();
  const one = page({ image: never });
  const first = capture("first", [one.contents], clock);
  const second = capture("second", [one.contents], clock);
  await clock.advance(5);
  await Promise.all([first, second]);
  assert.equal(one.calls.filter((call) => call === "capturePage").length, 1);
});

test("a page capturePage gave an image of is asked again by the next failed test", async (t) => {
  evidence(t);
  const one = page();
  await capture("first", [one.contents]);
  await capture("second", [one.contents]);
  assert.equal(one.calls.filter((call) => call === "capturePage").length, 2);
});

test("a debugger that was attached already is left attached", async (t) => {
  evidence(t);
  const one = page({ image: async () => "", attached: true });
  await capture("attached", [one.contents]);
  assert.deepEqual(one.calls, ["capturePage", "html", "Page.captureScreenshot"]);
});

test("each step is given 5 seconds, what was not taken is one line of the log, and capture does not fail", async (t) => {
  const folder = evidence(t);
  const clock = new FakeClock();
  const one = page({ image: never, html: never, devtools: never });
  let over = false;
  const taken = capture("a hung page", [one.contents], clock).then(() => {
    over = true;
  });
  await clock.advance(4);
  assert.ok(!one.calls.includes("Page.captureScreenshot"), "capturePage has its 5 s");
  await clock.advance(1);
  assert.ok(one.calls.includes("Page.captureScreenshot"));
  await clock.advance(4);
  assert.equal(over, false, "the DevTools command has its own 5 s");
  await clock.advance(1);
  await taken;
  assert.deepEqual(readdirSync(folder), ["log.txt"]);
  const [line, ...more] = lines(folder);
  assert.deepEqual(more, []);
  assert.match(
    line ?? "",
    /^a hung page \| .*no HTML: the HTML: no answer in 5000 ms.*no image: capturePage: capturePage: no answer in 5000 ms; DevTools: Page\.captureScreenshot: no answer in 5000 ms/,
  );
});

test("a page with no HTML still leaves its image", async (t) => {
  const folder = evidence(t);
  await capture("no html", [page({ html: () => Promise.reject(new Error("gone")) }).contents]);
  only(folder, ".png");
  assert.match(lines(folder)[0] ?? "", /\| no HTML: gone$/);
});

test("a page whose process is gone is asked nothing, and the log says so", async (t) => {
  const folder = evidence(t);
  const pages = [page({ crashed: true }), page({ destroyed: true })];
  await capture(
    "gone",
    pages.map((one) => one.contents),
  );
  assert.deepEqual(
    pages.flatMap((one) => one.calls),
    [],
  );
  assert.deepEqual(readdirSync(folder), ["log.txt"]);
  for (const line of lines(folder)) assert.match(line, /nothing taken: the page is gone/);
});

test("a folder that cannot be made does not fail the capture", async (t) => {
  const file = join(tempDirSync("pardner-test-capture-"), "file");
  writeFileSync(file, "");
  setFailuresFolder(t, file);
  const said = t.mock.method(console, "error", () => {});
  await capture("unwritable", [page().contents]);
  assert.ok(said.mock.callCount() > 0, "it says what it could not write");
});

test("a run with no driver is captured 15 s before its caller's limit, when that is a minute or more", () => {
  // The run's own limit is its caller's and the grace after it.
  assert.equal(beforeLimitMs(60_000 + SELF_END_GRACE_MS), 45_000);
  assert.equal(beforeLimitMs(180_000 + SELF_END_GRACE_MS), 165_000);
  assert.equal(beforeLimitMs(59_999 + SELF_END_GRACE_MS), undefined);
});
