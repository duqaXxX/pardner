/**
 * Each window kind may send and hear what its pages use and nothing else (#696): every request its list allows, and every event
 * it hears, has a call in the bundle of its entry, which Vite builds without the code the page never reaches. The other half, that
 * a page calls nothing its kind may not, is `tsc`'s: each entry names its kind, as `HostOf<kind>` where it declares `window.host` or
 * in its call of `hostOf`. The bundle also shows what the types do not: that it names one kind, its own, in its entry's folder, and
 * that each context a shared part reads is given.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { parseSync } from "vite";
import {
  type Channel,
  EVENT_METHODS,
  type Events,
  REQUESTS,
  WINDOWS,
  type WindowKind,
} from "../../app/host-interface.ts";
import { PAGE_BUILD } from "../../app/pages/build-options.ts";
import { builtChunks } from "./built-chunks.ts";
import { KINDS } from "./fake-host.ts";

const PAGES = join(import.meta.dirname, "..", "..", "app", "pages");
/** Where `window.host` is declared for the pages that take it from `hostOf`: its declaration names no kind. */
const SHARED_HOST = join(PAGES, "shared", "host.ts");
const METHODS = new Set<string>([
  ...Object.values(REQUESTS).map((request) => request.as),
  ...Object.values(EVENT_METHODS),
]);
/** A receiver that names a host; the bundler renames a second `host` of one bundle `host$1`. */
const HOST = /host(\$\d+)?$/i;

type Node = { type?: string; [key: string]: unknown };

/** The last name of what a method is called on: `host` of `props.host`. */
function lastName(node: Node | undefined): string {
  if (node?.type === "Identifier") return node.name as string;
  if (node?.type === "MemberExpression") return lastName(node.property as Node);
  if (node?.type === "ChainExpression" || node?.type === "ParenthesizedExpression")
    return lastName(node.expression as Node);
  return node?.type ?? "?";
}

function walk(node: unknown, visit: (node: Node) => void): void {
  if (Array.isArray(node)) {
    for (const inner of node) walk(inner, visit);
    return;
  }
  if (typeof node !== "object" || node === null) return;
  visit(node as Node);
  for (const inner of Object.values(node)) walk(inner, visit);
}

/** The receivers each host method is called on, or taken from by a pattern, in `code`. */
function receivers(code: string): Map<string, Set<string>> {
  const found = new Map<string, Set<string>>();
  const add = (method: unknown, from: Node) => {
    if (typeof method !== "string" || !METHODS.has(method)) return;
    found.set(method, (found.get(method) ?? new Set()).add(lastName(from)));
  };
  const taken = (pattern: Node | undefined, from: Node | undefined) => {
    if (pattern?.type !== "ObjectPattern" || !from) return;
    for (const property of pattern.properties as Node[])
      add((property.key as Node | undefined)?.name, from);
  };
  walk(parseSync("bundle.js", code).program, (node) => {
    if (node.type === "MemberExpression" && !node.computed)
      add((node.property as Node).name, node.object as Node);
    if (node.type === "VariableDeclarator") taken(node.id as Node, node.init as Node);
    if (node.type === "AssignmentExpression") taken(node.left as Node, node.right as Node);
  });
  return found;
}

const calledByHost = (found: Map<string, Set<string>>, method: string): boolean =>
  [...(found.get(method) ?? [])].some((receiver) => HOST.test(receiver));

/**
 * What `source`, the file at `file`, names the page's host: the type of `host` where it declares `window`, and `HostOf<…>` with the
 * type arguments of each call of the `hostOf` it imports from `shared/host.ts`, none written as `HostOf<>`.
 */
function namedHosts(file: string, source: string): string[] {
  const { program } = parseSync(file, source);
  const text = (node: unknown): string => {
    const { start, end } = node as { start: number; end: number };
    return source.slice(start, end);
  };
  let hostOf: unknown;
  for (const node of program.body as unknown as Node[]) {
    if (node.type !== "ImportDeclaration") continue;
    const from = (node.source as { value: string }).value;
    if (resolve(dirname(file), from) !== SHARED_HOST) continue;
    for (const one of node.specifiers as Node[])
      if ((one.imported as Node | undefined)?.name === "hostOf") hostOf = (one.local as Node).name;
  }
  const named: string[] = [];
  walk(program, (node) => {
    if (node.type === "VariableDeclaration" && node.declare === true) {
      for (const { id } of node.declarations as { id: Node }[]) {
        if (id.name !== "window") continue;
        walk(id.typeAnnotation, (member) => {
          if (member.type !== "TSPropertySignature" || (member.key as Node).name !== "host") return;
          const type = text((member.typeAnnotation as Node).typeAnnotation);
          if (file !== SHARED_HOST || type !== "unknown") named.push(type);
        });
      }
    }
    if (node.type === "CallExpression" && hostOf !== undefined) {
      if ((node.callee as Node).name !== hostOf) return;
      const given = (node.typeArguments as { params: unknown[] } | null | undefined)?.params ?? [];
      named.push(`HostOf<${given.map(text).join(", ")}>`);
    }
  });
  return named;
}

/** The entry of `kind`, built as a page is, without its minification: its code and the files that are in it. */
async function bundle(kind: WindowKind): Promise<{ code: string; files: string[] }> {
  const root = join(PAGES, WINDOWS[kind].entry);
  const chunks = await builtChunks({
    ...PAGE_BUILD,
    root,
    configFile: false,
    plugins: [
      {
        name: "no-styles",
        enforce: "pre",
        load: (id) => (id.split("?")[0]?.endsWith(".css") ? "" : null),
      },
    ],
    build: {
      ...PAGE_BUILD.build,
      minify: false,
      rolldownOptions: { input: join(root, "main.tsx"), external: [/^react/] },
    },
  });
  return {
    code: chunks.map((chunk) => chunk.code).join("\n"),
    files: chunks.flatMap((chunk) => chunk.moduleIds).filter((id) => id.startsWith(PAGES)),
  };
}

const bundles = new Map<WindowKind, Awaited<ReturnType<typeof bundle>>>();
/** Built one after another, once for every test of this file. */
async function built(): Promise<typeof bundles> {
  for (const kind of KINDS) if (!bundles.has(kind)) bundles.set(kind, await bundle(kind));
  return bundles;
}

test("a host method is a call when a host is its receiver, or gives it to a pattern", () => {
  const found = receivers(`
    host.openLink();
    host$1.fitWindow();
    props.host.send();
    const { arrange } = host;
    ({ floor } = props.host);
    raw.closeWindow();
    parts.join();
  `);
  const called = ["openLink", "fitWindow", "send", "arrange", "floor"];
  for (const method of called) assert.ok(calledByHost(found, method), method);
  for (const method of ["closeWindow", "join"]) assert.ok(!calledByHost(found, method), method);
  assert.deepEqual([...(found.get("closeWindow") ?? [])], ["raw"]);
});

test("each window may send and hear only what its page calls", { timeout: 120_000 }, async () => {
  const unused: string[] = [];
  for (const [kind, { code }] of await built()) {
    const found = receivers(code);
    const { may, hears } = WINDOWS[kind];
    const rights: [string, string][] = [
      ...(may as readonly Channel[]).map((c): [string, string] => [c, REQUESTS[c].as]),
      ...(hears as readonly (keyof Events)[]).map((e): [string, string] => [e, EVENT_METHODS[e]]),
    ];
    for (const [name, method] of rights)
      if (!calledByHost(found, method))
        unused.push(`${kind}: ${name} (called on: ${[...(found.get(method) ?? [])].join(", ")})`);
  }
  assert.deepEqual(unused, []);
});

test("a host's kind is read where `window` is declared and where the shared `hostOf` is called", () => {
  const entry = join(PAGES, "reply", "main.tsx");
  const called = (call: string) =>
    namedHosts(entry, `import { hostOf } from "../shared/host.ts";\nexport const host = ${call};`);
  assert.deepEqual(called('hostOf<"reply">()'), ['HostOf<"reply">']);
  assert.deepEqual(called('hostOf<"reply" | "file">()'), ['HostOf<"reply" | "file">']);
  assert.deepEqual(called("hostOf<WindowKind>()"), ["HostOf<WindowKind>"]);
  assert.deepEqual(called("hostOf()"), ["HostOf<>"]);
  const declared = 'declare const window: Window & { host: HostOf<"reply"> };';
  assert.deepEqual(namedHosts(entry, declared), ['HostOf<"reply">']);
  assert.deepEqual(namedHosts(SHARED_HOST, "declare const window: { host: unknown };"), []);
  assert.deepEqual(namedHosts(entry, "declare const window: { host: unknown };"), ["unknown"]);
  // Another function of that name is not the pages' host.
  const other = 'import { hostOf } from "../shared/markdown/links.ts";\nhostOf(address);';
  assert.deepEqual(namedHosts(entry, other), []);
});

test("each window's bundle holds its own host alone", { timeout: 120_000 }, async () => {
  for (const [kind, { files }] of await built()) {
    const named = files
      .filter((file) => /\.tsx?$/.test(file))
      .flatMap((file) =>
        namedHosts(file, readFileSync(file, "utf8")).map((name) => ({ at: dirname(file), name })),
      );
    // Typed as another kind's, or as more than one, `tsc` would let the page call what its own window may not.
    const own = { at: join(PAGES, WINDOWS[kind].entry), name: `HostOf<"${kind}">` };
    assert.deepEqual(named, [own], kind);
  }
});

test("a window that draws what reads a context gives it", { timeout: 120_000 }, async () => {
  for (const [kind, { code }] of await built()) {
    const read = new Set<string>();
    const given = new Set<string>();
    walk(parseSync("bundle.js", code).program, (node) => {
      if (node.type !== "CallExpression") return;
      const callee = lastName(node.callee as Node);
      const context = /^use(TextHost|FormFrame|FormScreen)(\$\d+)?$/.exec(callee)?.[1];
      if (context) read.add(context);
      // With React outside the bundle, `<X value={…}>` is a call of the runtime with `X` first.
      const first = lastName((node.arguments as Node[])[0]);
      if (/^jsxs?(\$\d+)?$/.test(callee)) given.add(first.replace(/\$\d+$/, ""));
    });
    for (const context of read) assert.ok(given.has(context), `${kind} gives no ${context}`);
  }
});
