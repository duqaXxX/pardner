/**
 * The person's mark in the sidebar's foot (plan 6, "The picture"; plan 7, "Hostile"): a PNG or a JPEG drawn through a `blob:` once it has
 * loaded, anything else the initial with no `blob:` made, and every URL made revoked when the picture changes, fails or leaves.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { computed, problems } from "./components.ts";
import { literal, type Page } from "./page-driver.ts";
import { change, count, give, openSidebar, show } from "./sidebar.ts";

let page: Page;
before(async () => {
  page = await openSidebar();
});
after(() => page.close());

/** A fresh page that records the URLs it makes and revokes. */
async function fresh(personName = "carol") {
  await show(page, { personName });
  await page.eval(`(() => {
    globalThis.urls = { made: [], revoked: [] };
    const make = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (blob) => { const url = make(blob); urls.made.push([url, blob.type]); return url; };
    URL.revokeObjectURL = (url) => { urls.revoked.push(url); revoke(url); };
  })()`);
}

/** The bytes a real canvas writes in `type`. */
const painted = (type: string) =>
  page.eval<number[]>(`new Promise((resolve) => {
    const canvas = document.createElement("canvas"); canvas.width = canvas.height = 8;
    canvas.getContext("2d").fillRect(0, 0, 4, 4);
    canvas.toBlob(async (blob) => resolve([...new Uint8Array(await blob.arrayBuffer())]), ${literal(type)});
  })`);

const made = () => page.eval<[string, string][]>("urls.made");
const revoked = () => page.eval<string[]>("urls.revoked");
const IMG = ".pd-side-profile .pd-avatar img";
const drawn = () =>
  page.until(
    `(() => { const i = document.querySelector(${literal(IMG)}); return i && !i.hidden && i.naturalWidth > 0; })()`,
  );
const initial = () => page.text(".pd-side-profile .pd-avatar");

const bytesOf = (text: string) => [...new TextEncoder().encode(text)];

for (const type of ["image/png", "image/jpeg"]) {
  test(`${type}: the picture is drawn through a blob: of its type, in place of the initial`, async () => {
    await fresh();
    await give(page, { personIcon: await painted(type) });
    await drawn();
    assert.equal(await initial(), "");
    assert.deepEqual(
      (await made()).map(([, t]) => t),
      [type],
    );
    assert.ok(
      (await page.eval<string>(`document.querySelector(${literal(IMG)}).src`)).startsWith("blob:"),
    );
    assert.equal(
      await page.style(".pd-side-profile .pd-avatar", "background-color"),
      "rgba(0, 0, 0, 0)",
    );
    assert.deepEqual(await problems(page), []);
  });
}

test("another picture revokes the one before, and a sidebar that leaves revokes its own", async () => {
  await fresh();
  await give(page, { personIcon: await painted("image/png") });
  await drawn();
  await give(page, { personIcon: await painted("image/jpeg") });
  await drawn();
  await page.until("urls.made.length === 2");
  assert.deepEqual(await revoked(), [(await made())[0]?.[0]]);
  await change(page, { mounted: false });
  assert.deepEqual(
    await revoked(),
    (await made()).map(([url]) => url),
  );
});

test("bytes that are no PNG and no JPEG, or too many, make no blob: and draw the initial", async () => {
  await fresh();
  const png = await painted("image/png");
  const cases: [string, number[]][] = [
    [
      "an SVG with a script",
      bytesOf('<svg xmlns="http://www.w3.org/2000/svg"><script>__pwn("svg")</script></svg>'),
    ],
    ["an HTML file", bytesOf('<!doctype html><img src=x onerror="__pwn(1)">')],
    ["65,537 bytes of a PNG", [...png, ...new Array(65_537 - png.length).fill(0)]],
    ["no bytes", []],
    ["half a signature", png.slice(0, 7)],
  ];
  for (const [what, personIcon] of cases) {
    await fresh();
    await give(page, { personIcon });
    assert.equal(await initial(), "C", what);
    assert.equal(await count(page, IMG), 0, what);
    assert.deepEqual(await made(), [], what);
    assert.deepEqual(await page.eval("globalThis.__hits"), [], what);
    assert.deepEqual(await problems(page), [], what);
  }
});

test("65,536 bytes, the limit, are drawn", async () => {
  await fresh();
  const png = await painted("image/png");
  await give(page, { personIcon: [...png, ...new Array(65_536 - png.length).fill(0)] });
  await drawn();
  assert.equal((await made()).length, 1);
});

test("a truncated PNG: a blob: is made, the image fails, the initial is drawn and the URL revoked", async () => {
  await fresh();
  const png = await painted("image/png");
  await give(page, { personIcon: png.slice(0, 20) });
  await page.until("urls.revoked.length === 1");
  assert.deepEqual(
    await revoked(),
    (await made()).map(([url]) => url),
  );
  assert.equal(await initial(), "C");
  assert.equal(await count(page, IMG), 0);
});

test("the initial is the first character a person sees, upper-cased, or a question mark", async () => {
  await fresh();
  for (const [name, expected] of [
    ["mini", "M"],
    ["éclair", "É"],
    ["éclair", "É"],
    ["\u{1F468}‍\u{1F469}‍\u{1F467} family", "\u{1F468}‍\u{1F469}‍\u{1F467}"],
    ["", "?"],
  ] as const) {
    await give(page, { personName: name });
    assert.equal(await initial(), expected, JSON.stringify(name));
  }
});

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: the initial stands on the sidebar's soft brand, 12 px in a mark of 28`, async () => {
    await show(page, { personName: "carol" }, {}, theme);
    const mark = ".pd-side-profile .pd-avatar";
    assert.equal(
      await page.style(mark, "background-color"),
      await computed(page, "background-color", "var(--color-side-brand-soft)"),
    );
    assert.equal(
      await page.style(mark, "color"),
      await computed(page, "color", "var(--color-side-brand-text)"),
    );
    assert.equal(await page.style(mark, "font-size"), "12px");
    assert.equal(await page.style(mark, "border-radius"), "50%");
  });
}
