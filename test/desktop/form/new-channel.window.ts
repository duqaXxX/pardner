/**
 * The New channel form in a real window (P3, unit S4; `ChannelSheet.swift` and `ChannelsModel`): its words,
 * when Create is on, the name rule on real keys, what each answer does, the duplicate-name warning from the
 * reading store, and what every form does (the window's height, Escape, the theme, no form to show).
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { computed, problems } from "../window/components.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { hostileTexts } from "../window/pages/hostile-texts.ts";
import { testPages } from "../window/pages.ts";
import { waitFor } from "../window/wait.ts";
import {
  asked,
  CHANNEL,
  called,
  DEVICES,
  deleted,
  holds,
  names,
  OTHER,
  off,
  on,
  open,
  PREFS,
  panels,
  paste,
  says,
  text,
  value,
} from "./form-page.ts";

const NOT_ALLOWED = "Only a to z, 0 to 9, - and _ are allowed in a channel name.";
const CUT = "A channel name has at most 80 characters: the rest was cut.";
const FAILED = "Pardner could not do this. Try again.";
const warning = (name: string) => `Another of your channels is already called ${name}.`;
const create = { is: "create" } as const;
const created = { createChannel: { is: "created", channel: CHANNEL } } as const;

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
});
after(() => page.close());

test("the form's words, its focus and the window's title", async () => {
  await open(page, create);
  assert.equal(await text(page, "h1"), "New channel");
  assert.equal(await text(page, "label"), "Channel name");
  assert.equal(
    await text(page, ".pd-field-hint"),
    "Lowercase letters, digits, - and _. Bots join when you first mention them in the channel.",
  );
  assert.equal(await page.eval("document.querySelector('input').ariaLabel"), "Channel name");
  assert.deepEqual(
    await page.eval(
      "[...document.querySelectorAll('button')].map((b) => [b.textContent, b.ariaLabel])",
    ),
    [["Create", "Create the channel"]],
  );
  assert.equal(await page.eval("document.title"), "New Channel");
  assert.deepEqual(await asked(page, "windowContent"), [undefined]);
  assert.deepEqual(await problems(page), []);
});

test("Create needs a name and a log that is read", async () => {
  await open(page, create, created, false);
  assert.equal(await off(page), true, "no name");
  await page.type("docs");
  await holds(page, "docs");
  assert.equal(await off(page), true, "the log is not read yet");
  await page.type("\r");
  await page.eval("document.querySelector('form').requestSubmit()");
  assert.deepEqual(await asked(page, "createChannel"), [], "neither Return nor a submit asks");
  await page.emit("link:devices", { ...DEVICES, rows: [] });
  assert.equal(await off(page), true, "an empty list is not a read log");
  await page.emit("link:devices", DEVICES);
  await on(page);
  await paste(page, "");
  await page.until("document.querySelector('button[type=submit]').disabled");
});

test("what is typed becomes the name, and the line lasts until the next good key", async () => {
  await open(page, create);
  // Two spaces typed one at a time are two `-`, as in Swift: the rule reads the first as the `-` it made.
  await page.type("My  Do");
  await holds(page, "my--do");
  await paste(page, "my  do");
  await holds(page, "my-do");
  assert.equal(await text(page, ".pd-name-note"), null);
  await page.type("!");
  await says(page, ".pd-name-note", NOT_ALLOWED);
  assert.equal(await value(page), "my-do");
  await page.type("c");
  await says(page, ".pd-name-note", null);
  await holds(page, "my-doc");
});

test("a pasted name is rewritten and keeps its line through what the page hears", async () => {
  await open(page, create);
  await paste(page, "Web!");
  await holds(page, "web");
  await says(page, ".pd-name-note", NOT_ALLOWED);
  await page.emit("link:devices", DEVICES);
  await names(page, { [OTHER]: "web" });
  await says(page, ".pd-name-warning", warning("web"));
  assert.equal(await text(page, ".pd-name-note"), NOT_ALLOWED);
  await paste(page, "a".repeat(95));
  await says(page, ".pd-name-note", CUT);
  assert.equal((await value(page)).length, 80);
  await page.type("b");
  await says(page, ".pd-name-note", CUT);
  assert.equal(await value(page), "a".repeat(80), "the 81st key is cut too");
});

test("a rewrite leaves the caret where the person types", async () => {
  await open(page, create);
  await page.type("docs");
  await holds(page, "docs");
  const caret = () => page.eval<number>("document.querySelector('input').selectionStart");
  await page.eval("document.querySelector('input').setSelectionRange(2, 2)");
  await page.type("X");
  await holds(page, "doxcs");
  assert.equal(await caret(), 3, "a letter the rule lowercased");
  await page.type("!");
  await says(page, ".pd-name-note", NOT_ALLOWED);
  assert.equal(await caret(), 3, "a character the rule dropped");
  await page.type("y");
  await holds(page, "doxycs");
});

test("a composition is left alone until it ends", async () => {
  await open(page, create);
  await page.eval(
    `(() => { const input = document.querySelector("input");
      input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "Caf´");
      input.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true })); })()`,
  );
  assert.equal(await value(page), "Caf´", "a rewrite would end the composition");
  await page.eval(
    `(() => { const input = document.querySelector("input");
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true }));
      input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "´" })); })()`,
  );
  await holds(page, "caf");
  assert.deepEqual(
    await asked(page, "closeWindow"),
    [],
    "an Escape of a composition closes nothing",
  );
});

test("Return and Create ask once, and a created channel closes the window", async () => {
  for (const act of [() => page.type("\r"), () => page.click("button[type=submit]")]) {
    await open(page, create, created);
    await page.type("docs");
    await on(page);
    await act();
    await called(page, "closeWindow");
    assert.deepEqual(await asked(page, "createChannel"), [{ name: "docs" }]);
    assert.equal(await off(page), true, "nothing more to ask while the window goes");
  }
  assert.deepEqual(await problems(page), []);
});

test("two submits at once make one channel", async () => {
  await open(page, create, created);
  await page.type("docs");
  await on(page);
  await page.eval(
    "(() => { const form = document.querySelector('form'); form.requestSubmit(); form.requestSubmit(); })()",
  );
  await called(page, "closeWindow");
  assert.deepEqual(await asked(page, "createChannel"), [{ name: "docs" }]);
  assert.deepEqual(await asked(page, "closeWindow"), [undefined]);
});

test("a refusal stays with the fields until the person types, and Create is on again", async () => {
  await open(page, create, { createChannel: { is: "refused", why: "busy" } });
  await page.type("docs");
  await on(page);
  await page.type("\r");
  await says(page, ".pd-form-problem", "Another channel is being created.");
  await on(page);
  assert.equal(await value(page), "docs");
  assert.deepEqual(await asked(page, "closeWindow"), []);
  await page.type("2");
  await says(page, ".pd-form-problem", null);
  // The next answer is another one, and a second ask is made.
  await page.set({ createChannel: { is: "not-saved", channel: CHANNEL } });
  await page.type("\r");
  await says(page, ".pd-form-problem", "Pardner could not save the new channel. Try again.");
  assert.deepEqual(await asked(page, "createChannel"), [{ name: "docs" }, { name: "docs2" }]);
});

test("a request that fails has its own words", async () => {
  await open(page, create);
  await page.type("docs");
  await on(page);
  await page.type("\r");
  await says(page, ".pd-form-problem", FAILED);
  await on(page);
  assert.deepEqual(await problems(page), []);
});

test("a name another channel has is warned about, from the store that `link:sync` fills", async () => {
  await open(page, create);
  await called(page, "sync");
  await page.type("web");
  await holds(page, "web");
  assert.equal(await text(page, ".pd-name-warning"), null);
  await names(page, { [CHANNEL]: "docs", [OTHER]: "web" });
  await says(page, ".pd-name-warning", warning("web"));
  await on(page);
  await panels(page, OTHER);
  await says(page, ".pd-name-warning", null);
  await paste(page, "docs");
  await says(page, ".pd-name-warning", warning("docs"));
  await deleted(page, CHANNEL);
  await says(page, ".pd-name-warning", null);
  assert.deepEqual(await asked(page, "sync"), [undefined], "asked once");
});

test("the window takes the page's height, and follows it", async () => {
  await open(page, create);
  const height = () =>
    page.eval<number>("Math.ceil(document.querySelector('form').getBoundingClientRect().height)");
  /** Waits until the last height the window was asked for is the page's own. */
  const fitted = async () => {
    const own = await height();
    await waitFor(`the window to take ${own}`, async () => {
      const last = (await asked(page, "fitWindow")).at(-1) as { height: number } | undefined;
      return last?.height === own;
    });
    return own;
  };
  const before = await fitted();
  await page.type("!");
  await says(page, ".pd-name-note", NOT_ALLOWED);
  assert.ok((await fitted()) > before);
});

test("Escape closes the window", async () => {
  await open(page, create);
  await page.press("Escape");
  await called(page, "closeWindow");
  assert.deepEqual(await asked(page, "createChannel"), []);
});

test("the form follows the app's appearance, and its lines take their tokens in both", async () => {
  const themed = (theme: string) =>
    page.until(`document.documentElement.dataset.theme === ${literal(theme)}`);
  await open(page, create, {
    prefs: { ...PREFS, appearance: "Dark" },
    createChannel: { is: "refused", why: "busy" },
  });
  await themed("dark");
  await names(page, { [OTHER]: "web" });
  await paste(page, "web!");
  await says(page, ".pd-name-warning", warning("web"));
  await on(page);
  await page.type("\r");
  await says(page, ".pd-form-problem", "Another channel is being created.");
  const colours = async () => {
    for (const [selector, token] of [
      [".pd-name-note", "muted"],
      [".pd-name-warning", "agent-text"],
      [".pd-form-problem", "del-text"],
      [".pd-field-hint", "muted"],
    ] as const)
      assert.equal(
        await page.style(selector, "color"),
        await computed(page, "color", `var(--color-${token})`),
        selector,
      );
    assert.equal(
      await page.style("input", "background-color"),
      await computed(page, "background-color", "var(--color-surface)"),
    );
  };
  await colours();
  await page.emit("prefs:changed", PREFS);
  await themed("light");
  await colours();
});

test("a hostile refusal is drawn as text", async () => {
  const hostile = hostileTexts("1").join(" ");
  await open(page, create, { createChannel: { is: "refused", why: hostile } });
  await page.type("docs");
  await on(page);
  await page.type("\r");
  await says(page, ".pd-form-problem", `The new channel could not be made (${hostile}).`);
  assert.equal(await page.eval("document.querySelector('.pd-form-problem').children.length"), 0);
  assert.equal(
    await page.eval("document.querySelectorAll('img, a, iframe, style, svg').length"),
    0,
  );
  assert.deepEqual(await page.eval("__hits"), []);
  assert.deepEqual(await problems(page), []);
});

test("a window with no form to show closes", async () => {
  for (const windowContent of [
    null,
    { kind: "form", form: { is: "settings", channel: CHANNEL } },
  ] as const) {
    await page.load(
      "form.html",
      { windowContent, closeWindow: undefined, prefs: PREFS },
      { kind: "form" },
    );
    await called(page, "closeWindow");
    assert.equal(await page.eval("document.querySelector('form')"), null);
  }
});
