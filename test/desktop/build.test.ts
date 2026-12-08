/**
 * The pages' build and its two checks of type. The build is Vite's, run as the package's script runs
 * it (`desktop/build/vite.config.ts`), into a folder of the test's own.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { resolveConfig } from "vite";
import { WINDOWS } from "../../desktop/host-interface.ts";
import { pagesHandler } from "../../desktop/main/scheme.ts";
import { tempDirSync } from "../support/temp.ts";
import { builtKindPages } from "./window/pages.ts";

const ROOT = join(import.meta.dirname, "..", "..");
const CONFIG = join(ROOT, "desktop", "build", "vite.config.ts");
const PRELOAD_CONFIG = join(ROOT, "desktop", "build", "vite.preload.config.ts");

test("the config builds into desktop/out/pages, with a relative base and no inlined asset", async () => {
  const config = await resolveConfig({ configFile: CONFIG }, "build");
  assert.equal(config.root, join(ROOT, "desktop", "pages"));
  assert.equal(resolve(config.root, config.build.outDir), join(ROOT, "desktop", "out", "pages"));
  assert.equal(config.base, "./");
  assert.equal(config.build.assetsInlineLimit, 0);
  const preload = config.build.modulePreload;
  assert.ok(typeof preload === "object" && preload.polyfill === false);
});

test("the page builds: a relative script, no inline script, the text in the one bundle", () => {
  const out = tempDirSync("pardner-pages-");
  // As `npm run build:pages` builds it: a test run sets NODE_ENV, which would select React's
  // development build, so the child gets none.
  const { NODE_ENV: _, ...env } = process.env;
  const built = spawnSync(
    process.execPath,
    [
      join(ROOT, "node_modules", "vite", "bin", "vite.js"),
      "build",
      "--config",
      CONFIG,
      "--outDir",
      out,
      // The test files run at once, each build into a folder of its own.
      "--bypass-lock",
    ],
    { cwd: ROOT, env, encoding: "utf8", timeout: 60_000 },
  );
  assert.equal(built.status, 0, built.stdout + built.stderr);
  const html = readFileSync(join(out, "index.html"), "utf8");
  const scripts = [...html.matchAll(/<script\b([^>]*)>([^<]*)<\/script\b[^>]*>/gi)];
  assert.equal(scripts.length, 1);
  assert.match(scripts[0]?.[1] ?? "", /src="\.\/assets\/index-[\w-]+\.js"/);
  assert.equal(scripts[0]?.[2], "", "a script written into the page is blocked by the policy");
  assert.ok(!/(?:src|href)="\//.test(html), "an address from the root is not the scheme's");
  const assets = readdirSync(join(out, "assets"));
  const ending = (extension: string) => assets.filter((name) => name.endsWith(extension));
  assert.equal(ending(".js").length, 1);
  const bundle = readFileSync(join(out, "assets", ending(".js")[0] ?? ""), "utf8");
  assert.match(bundle, /pd-sidebar/); // the main page's frame: the one bundle holds the page's own code
  assert.ok(!/jsxDEV/.test(bundle), "the production runtime of JSX");
  assert.match(html, /<html\b[^>]*\sdata-theme="light"/);
  assert.match(html, /<link\b[^>]*\bhref="\.\/assets\/index-[\w-]+\.css"/);
});

test("the page's stylesheet points at the four font files, built as files and not inlined", () => {
  const out = tempDirSync("pardner-pages-fonts-");
  const { NODE_ENV: _, ...env } = process.env;
  const built = spawnSync(
    process.execPath,
    [join(ROOT, "node_modules", "vite", "bin", "vite.js"), "build", "--config", CONFIG].concat([
      "--outDir",
      out,
      "--bypass-lock",
    ]),
    { cwd: ROOT, env, encoding: "utf8", timeout: 60_000 },
  );
  assert.equal(built.status, 0, built.stdout + built.stderr);
  const assets = readdirSync(join(out, "assets"));
  const sheets = assets.filter((name) => name.endsWith(".css"));
  assert.equal(sheets.length, 1, "one stylesheet: the tokens and the base");
  const css = readFileSync(join(out, "assets", sheets[0] ?? ""), "utf8");
  assert.ok(!/data:/.test(css), "a font inlined as a data: address is refused by font-src 'self'");
  const urls = [...css.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)].map(
    (match) => match[1] ?? "",
  );
  assert.equal(urls.length, 4);
  for (const url of urls) {
    assert.match(url, /^\.\/[\w.-]+\.ttf$/, "relative to the stylesheet, which the scheme serves");
    assert.ok(assets.includes(url.slice(2)), `${url} is emitted`);
  }
  // The files built are the shared fonts', byte for byte.
  const fonts = join(ROOT, "desktop", "pages", "shared", "fonts");
  const emitted = urls.map((url) => readFileSync(join(out, "assets", url.slice(2))));
  for (const name of readdirSync(fonts).filter((file) => file.endsWith(".ttf"))) {
    const source = readFileSync(join(fonts, name));
    assert.ok(
      emitted.some((file) => file.equals(source)),
      `${name} is built`,
    );
  }
});

test("an image a page imports is built as a file the scheme serves", async () => {
  // A page of the test's own, built with the app's configuration: Vite would inline a small asset
  // as a `data:` address, which the content policy refuses.
  const site = tempDirSync("pardner-asset-site-");
  const out = tempDirSync("pardner-asset-out-");
  writeFileSync(join(site, "index.html"), '<script type="module" src="./main.ts"></script>');
  // The import is written from a variable: `test/imports.test.ts` reads source text for imports
  // with no `.ts` extension, and this one is Vite's, for an asset.
  const asset = "./logo.svg";
  writeFileSync(join(site, "main.ts"), `import logo from "${asset}";\ndocument.title = logo;\n`);
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>';
  writeFileSync(join(site, "logo.svg"), svg);
  const { NODE_ENV: _, ...env } = process.env;
  const built = spawnSync(
    process.execPath,
    [
      join(ROOT, "node_modules", "vite", "bin", "vite.js"),
      "build",
      site,
      "--config",
      CONFIG,
      "--outDir",
      out,
      "--bypass-lock",
    ],
    { cwd: ROOT, env, encoding: "utf8", timeout: 60_000 },
  );
  assert.equal(built.status, 0, built.stdout + built.stderr);
  const files = readdirSync(join(out, "assets"));
  const logo = files.find((name) => name.endsWith(".svg"));
  assert.ok(logo, `the image is a file of the build: ${files.join(", ")}`);
  const script = readFileSync(
    join(out, "assets", files.find((n) => n.endsWith(".js")) ?? ""),
    "utf8",
  );
  assert.ok(!script.includes("data:image"), "the image is not inlined");
  assert.ok(script.includes(`./${logo}`) || script.includes(logo), "the script names the file");
  const response = await pagesHandler(
    out,
    "full",
    new Map([["app://main", "."]]),
  )(new Request(`app://main/assets/${logo}`));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "image/svg+xml");
  assert.equal(await response.text(), svg);
});

test("a multi-entry build: a kind's page and the chunk it shares are served on its own origin", {
  timeout: 60_000,
}, async () => {
  const out = await builtKindPages();
  const handle = pagesHandler(
    out,
    "full",
    new Map(Object.values(WINDOWS).map((kind) => [kind.origin, kind.entry])),
  );
  const html = readFileSync(join(out, "settings", "index.html"), "utf8");
  const script = html.match(/<script\b[^>]*\bsrc="([^"]+)"/)?.[1] ?? "";
  assert.match(
    script,
    /^\.\.\/assets\/[\w-]+\.js$/,
    "the page names the build's one assets folder",
  );
  // Each script of the page, and each module it imports in turn, answers on the page's own origin.
  const seen = new Set<string>();
  const wanted = [new URL(script, "app://settings/").href];
  while (wanted.length > 0) {
    const url = wanted.pop() ?? "";
    if (seen.has(url)) continue;
    seen.add(url);
    const response = await handle(new Request(url));
    assert.equal(response.status, 200, url);
    for (const [, from] of (await response.text()).matchAll(/\bfrom\s*["'](\.[^"']+)["']/g))
      wanted.push(new URL(from ?? "", url).href);
  }
  assert.ok(seen.size >= 2, `the entry and the chunk it shares: ${[...seen].join(" ")}`);
  assert.equal(
    (await handle(new Request("app://main/settings/index.html"))).status,
    404,
    "the main origin does not serve another kind's page",
  );
  assert.equal((await handle(new Request("app://main/"))).status, 200);
  assert.equal((await handle(new Request("app://settings/"))).status, 200);
});

/** The messages `tsc` prints for a fixture of `desktop/pages/`'s own configuration. */
function pagesCheck(source: string): string {
  const folder = tempDirSync("pardner-pages-types-");
  writeFileSync(join(folder, "page.tsx"), source);
  writeFileSync(join(folder, "package.json"), '{"type":"module"}');
  // The fixture lives outside the repository, so it finds React's types through a link.
  symlinkSync(join(ROOT, "node_modules"), join(folder, "node_modules"));
  writeFileSync(
    join(folder, "tsconfig.json"),
    JSON.stringify({
      extends: join(ROOT, "desktop", "pages", "tsconfig.json"),
      include: ["page.tsx"],
    }),
  );
  const result = spawnSync(
    process.execPath,
    [join(ROOT, "node_modules", "typescript", "bin", "tsc"), "-p", folder, "--noEmit"],
    { encoding: "utf8", timeout: 60_000 },
  );
  return `${result.status}\n${result.stdout}${result.stderr}`;
}

test("the pages are checked with the DOM's types and with no Node type", () => {
  const dom = pagesCheck(
    "export const title: string = document.title;\nexport const el = <b>x</b>;\n",
  );
  assert.match(dom, /^0\n/, dom);
  const node = pagesCheck("export const home = process.env.HOME;\n");
  assert.match(node, /^[12]\n/, node);
  assert.match(node, /process/, node);
  const buffer = pagesCheck("export const b = Buffer.from('x');\n");
  assert.match(buffer, /Buffer/, buffer);
});

test("the preload builds to one CommonJS file that requires electron and nothing else", () => {
  const out = tempDirSync("pardner-preload-");
  const { NODE_ENV: _, ...env } = process.env;
  const built = spawnSync(
    process.execPath,
    [
      join(ROOT, "node_modules", "vite", "bin", "vite.js"),
      "build",
      "--config",
      PRELOAD_CONFIG,
      "--outDir",
      out,
      // The test files run at once, each build into a folder of its own.
      "--bypass-lock",
    ],
    { cwd: ROOT, env, encoding: "utf8", timeout: 60_000 },
  );
  assert.equal(built.status, 0, built.stdout + built.stderr);
  assert.deepEqual(readdirSync(out), ["index.cjs"]);
  const bundle = readFileSync(join(out, "index.cjs"), "utf8");
  // A sandboxed preload may require `electron` and a few built-ins: nothing of ours, and no module syntax.
  assert.deepEqual(
    [...bundle.matchAll(/require\(["']([^"']+)["']\)/g)].map((match) => match[1]),
    ["electron"],
  );
  assert.ok(!/^\s*(?:import|export)\s/m.test(bundle));
  assert.match(bundle, /exposeInMainWorld\("host"/);
});
