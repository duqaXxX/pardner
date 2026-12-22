/**
 * The `app` scheme's handler (`desktop/main/scheme.ts`), run in Node on a folder of the test's own:
 * what a path may reach, and the headers every response carries (design 4.1, layers 2, 3 and 5; 4.3).
 */
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { contentPolicy } from "../../app/main/content-policy.ts";
import { containedFile, pagesHandler } from "../../desktop/main/scheme.ts";
import { tempDirSync } from "../support/temp.ts";

/** A folder with the pages in `pages/` and, outside it, files a path must never reach. */
function site(): string {
  // The real path: the handler answers with real paths, and macOS's temp folder is a link.
  const base = realpathSync(tempDirSync("pardner-test-scheme-"));
  const root = join(base, "pages");
  mkdirSync(join(root, "assets"), { recursive: true });
  mkdirSync(join(root, "ünï cödé"));
  writeFileSync(join(root, "index.html"), "<p>home</p>");
  writeFileSync(join(root, "assets", "a.js"), "export {};");
  writeFileSync(join(root, "assets", "b.css"), "p{}");
  writeFileSync(join(root, "ünï cödé", "page 1.html"), "<p>spaces</p>");
  writeFileSync(join(root, "a.b.c.js"), "dots");
  writeFileSync(join(root, "data.json"), "{}");
  writeFileSync(join(root, "assets", "logo.svg"), "<svg xmlns='http://www.w3.org/2000/svg'/>");
  writeFileSync(join(root, "assets", "face.woff2"), "wOF2");
  writeFileSync(join(root, "assets", "notes.txt"), "text");
  writeFileSync(join(root, ".hidden.js"), "x");
  writeFileSync(join(root, "noext"), "x");
  writeFileSync(join(base, "secret.js"), "secret");
  writeFileSync(join(base, "secret.html"), "secret");
  symlinkSync(join(base, "secret.js"), join(root, "link.js"));
  symlinkSync(base, join(root, "up"));
  symlinkSync(join(root, "assets", "a.js"), join(root, "inside-link.js"));
  return root;
}

test("a path names a file of the folder, with spaces, dots and non-ASCII letters", async () => {
  const root = site();
  assert.equal(await containedFile(root, "/index.html"), join(root, "index.html"));
  assert.equal(await containedFile(root, "/assets/a.js"), join(root, "assets", "a.js"));
  assert.equal(await containedFile(root, "/a.b.c.js"), join(root, "a.b.c.js"));
  assert.equal(await containedFile(root, "/.hidden.js"), join(root, ".hidden.js"));
  assert.equal(
    await containedFile(root, "/%C3%BCn%C3%AF%20c%C3%B6d%C3%A9/page%201.html"),
    join(root, "ünï cödé", "page 1.html"),
  );
});

test("a path ending in a slash names that folder's index.html", async () => {
  const root = site();
  assert.equal(await containedFile(root, "/"), join(root, "index.html"));
  assert.equal(await containedFile(root, "/assets/"), undefined, "no index.html there");
});

test("no path leaves the folder: dot segments, escaped slashes, absolute paths and links", async () => {
  const root = site();
  for (const path of [
    "/../secret.js",
    "/..%2fsecret.js",
    "/%2e%2e%2fsecret.js",
    "/assets/..%2f..%2fsecret.js",
    "/assets/%2e%2e/%2e%2e/secret.js",
    "/..%2f..%2f..%2f..%2f..%2f..%2fetc%2fpasswd.js",
    "//etc/passwd.js",
    "/%2fetc%2fpasswd.js",
    "/link.js", // a link to a file outside
    "/up/secret.js", // a link to a folder outside
    "/up/secret.html",
    "/..%5csecret.js",
  ]) {
    assert.equal(await containedFile(root, path), undefined, path);
  }
  // A link that stays inside is no escape.
  assert.equal(await containedFile(root, "/inside-link.js"), join(root, "assets", "a.js"));
});

test("a malformed path, a NUL byte, an unserved type, a folder or a missing file is no file", async () => {
  const root = site();
  for (const path of [
    "/%",
    "/%E0%A4%A",
    "/index.html%00.js",
    "/assets/notes.txt",
    "/noext",
    "/assets",
    "/assets.js",
    "/missing.js",
    `/${"a".repeat(5000)}.js`,
  ]) {
    assert.equal(await containedFile(root, path), undefined, path.slice(0, 40));
  }
  assert.equal(await containedFile(join(root, "does-not-exist"), "/index.html"), undefined);
});

const ORIGINS = new Map([["app://main", "."]]);

test("every response carries no-store, nosniff and the content policy, the 404s too", async () => {
  const handle = pagesHandler(site(), "full", ORIGINS);
  const policy = contentPolicy("full");
  assert.ok(policy);
  for (const [url, status] of [
    ["app://main/index.html", 200],
    ["app://main/assets/a.js", 200],
    ["app://main/assets/b.css", 200],
    ["app://main/missing.js", 404],
    ["app://main/..%2fsecret.js", 404],
    ["app://other/index.html", 404],
    ["app://main:8080/index.html", 404],
  ] as const) {
    const response = await handle(new Request(url));
    assert.equal(response.status, status, url);
    assert.equal(response.headers.get("cache-control"), "no-store", url);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff", url);
    assert.equal(response.headers.get("content-security-policy"), policy, url);
  }
  const page = await handle(new Request("app://main/index.html"));
  assert.equal(page.headers.get("content-type"), "text/html; charset=utf-8");
  assert.equal(await page.text(), "<p>home</p>");
  const script = await handle(new Request("app://main/a.b.c.js"));
  assert.equal(script.headers.get("content-type"), "text/javascript; charset=utf-8");
  const style = await handle(new Request("app://main/assets/b.css"));
  assert.equal(style.headers.get("content-type"), "text/css; charset=utf-8");
});

test("an image, a font and a data file are served with their own types", async () => {
  const handle = pagesHandler(site(), "full", ORIGINS);
  const policy = contentPolicy("full");
  for (const [url, type] of [
    ["app://main/assets/logo.svg", "image/svg+xml"],
    ["app://main/assets/face.woff2", "font/woff2"],
    ["app://main/data.json", "application/json; charset=utf-8"],
  ] as const) {
    const response = await handle(new Request(url));
    assert.equal(response.status, 200, url);
    assert.equal(response.headers.get("content-type"), type, url);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff", url);
    assert.equal(response.headers.get("cache-control"), "no-store", url);
    assert.equal(response.headers.get("content-security-policy"), policy, url);
  }
  assert.equal(await (await handle(new Request("app://main/assets/face.woff2"))).text(), "wOF2");
});

test("every image, font and data type the pages use has its MIME type", async () => {
  const root = site();
  const handle = pagesHandler(root, "full", ORIGINS);
  for (const [extension, type] of [
    [".svg", "image/svg+xml"],
    [".png", "image/png"],
    [".jpg", "image/jpeg"],
    [".jpeg", "image/jpeg"],
    [".webp", "image/webp"],
    [".gif", "image/gif"],
    [".avif", "image/avif"],
    [".ico", "image/x-icon"],
    [".woff", "font/woff"],
    [".woff2", "font/woff2"],
    [".ttf", "font/ttf"],
    [".otf", "font/otf"],
    [".json", "application/json; charset=utf-8"],
  ] as const) {
    writeFileSync(join(root, `file${extension}`), "x");
    const response = await handle(new Request(`app://main/file${extension}`));
    assert.equal(response.headers.get("content-type"), type, extension);
  }
});

test("a query string and a fragment do not change the file", async () => {
  const handle = pagesHandler(site(), "full", ORIGINS);
  const response = await handle(new Request("app://main/index.html?x=/../secret.js#y"));
  assert.equal(await response.text(), "<p>home</p>");
});

test("the content policy is the design's, and the test variants take a layer out", () => {
  const full = contentPolicy("full");
  assert.equal(
    full,
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; font-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; object-src 'none'; require-trusted-types-for 'script'; trusted-types 'none'",
  );
  assert.equal(contentPolicy("no-trusted-types"), full?.replace(/; require-trusted-types.*$/, ""));
  assert.equal(contentPolicy("none"), undefined);
});

test("with no content policy the response has no policy header", async () => {
  const response = await pagesHandler(
    site(),
    "none",
    ORIGINS,
  )(new Request("app://main/index.html"));
  assert.equal(response.headers.get("content-security-policy"), null);
  assert.equal(response.headers.get("cache-control"), "no-store");
});

/** A site with the main page at the root, the shared `assets/` and the folders of two other kinds. */
function kindsSite(): { root: string; handle: ReturnType<typeof pagesHandler> } {
  const root = site();
  for (const kind of ["settings", "form"]) {
    mkdirSync(join(root, kind, "assets"), { recursive: true });
    writeFileSync(join(root, kind, "index.html"), `<p>${kind}</p>`);
    writeFileSync(join(root, kind, "assets", "own.js"), `export const own = "${kind}";`);
    writeFileSync(join(root, kind, "private.json"), `{"of":"${kind}"}`);
  }
  symlinkSync(join(root, "settings"), join(root, "alias"));
  const origins = new Map([
    ["app://main", "."],
    ["app://settings", "settings"],
    ["app://form", "form"],
  ]);
  return { root, handle: pagesHandler(root, "full", origins) };
}
const body = async (handle: ReturnType<typeof pagesHandler>, url: string) => {
  const response = await handle(new Request(url));
  return response.status === 200 ? await response.text() : response.status;
};

test("a kind's origin serves its own folder and the build's shared assets, and nothing else", async () => {
  const { handle } = kindsSite();
  assert.equal(await body(handle, "app://settings/"), "<p>settings</p>");
  assert.equal(await body(handle, "app://settings/private.json"), '{"of":"settings"}');
  // `../assets/x.js` from a kind's page is the origin's `/assets/x.js`: the shared folder of the build.
  assert.equal(await body(handle, "app://settings/assets/a.js"), "export {};");
  assert.equal(await body(handle, "app://form/assets/b.css"), "p{}");
  assert.equal(
    await body(handle, "app://settings/assets/own.js"),
    'export const own = "settings";',
  );
  assert.equal(await body(handle, "app://form/assets/own.js"), 'export const own = "form";');
  // Not the main page's other files, a sibling's folder, or what is above.
  for (const url of [
    "app://settings/data.json",
    "app://settings/a.b.c.js",
    "app://settings/form/index.html",
    "app://settings/form/private.json",
    "app://settings/alias/index.html",
    "app://settings/..%2fdata.json",
    "app://settings/%2e%2e/data.json",
    "app://settings/assets/..%2fdata.json",
    "app://settings/assets/..%2f..%2fsecret.js",
    "app://settings/assets/%2e%2e%2f%2e%2e%2fsecret.js",
    "app://settings/assets/..%5c..%5csecret.js",
    "app://settings/assets/missing.js",
    "app://settings/assets/",
    "app://settings/up/secret.js",
    "app://settings/link.js",
    "app://form/assets/../settings/index.html",
    "app://nowhere/assets/a.js",
  ])
    assert.equal(await body(handle, url), 404, url);
  // The headers of every response are the same for every origin.
  const response = await handle(new Request("app://settings/assets/a.js"));
  assert.equal(response.headers.get("content-security-policy"), contentPolicy("full"));
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("content-type"), "text/javascript; charset=utf-8");
});

test("the main origin serves its entry and the shared assets, and refuses every other kind's folder", async () => {
  const { handle } = kindsSite();
  assert.equal(await body(handle, "app://main/"), "<p>home</p>");
  assert.equal(await body(handle, "app://main/assets/a.js"), "export {};");
  for (const url of [
    "app://main/settings/index.html",
    "app://main/settings/",
    "app://main/settings/private.json",
    "app://main/settings/assets/own.js",
    "app://main/form/index.html",
    "app://main/%73ettings/index.html",
    "app://main/Settings/index.html",
    "app://main//settings/index.html",
    "app://main/./settings/index.html",
    "app://main/assets/../settings/index.html",
    "app://main/assets/..%2fsettings%2findex.html",
    "app://main/alias/index.html", // a link of the main folder to a kind's folder
  ])
    assert.equal(await body(handle, url), 404, url);
});
