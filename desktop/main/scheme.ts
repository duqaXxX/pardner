import { readFile, realpath, stat } from "node:fs/promises";
import { extname, isAbsolute, join, relative, resolve, sep } from "node:path";

const DIRECTIVES = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' blob:",
  "font-src 'self'",
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-src 'none'",
  "object-src 'none'",
];
const TRUSTED_TYPES = ["require-trusted-types-for 'script'", "trusted-types 'none'"];

/**
 * The content policy (design 4.1, layers 2 and 3). `full` is the one the app sends; the other two
 * leave a layer out so that a test can measure the layers behind it.
 */
export type PolicyName = "full" | "no-trusted-types" | "none";

/** The `content-security-policy` header value, or undefined when no layer is on. */
export function contentPolicy(name: PolicyName): string | undefined {
  if (name === "none") return undefined;
  return [...DIRECTIVES, ...(name === "full" ? TRUSTED_TYPES : [])].join("; ");
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  // What Vite emits as a file beside the scripts (`assetsInlineLimit: 0`): images, fonts, data.
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".json": "application/json; charset=utf-8",
};

/**
 * The file under `root` that a request path names, or undefined: a path that leaves `root` by a
 * dot segment, an escaped slash or a link, a name that is no regular file and a type the scheme
 * does not serve all give undefined. A path ending in `/` names that folder's `index.html`.
 */
export async function containedFile(root: string, pathname: string): Promise<string | undefined> {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return undefined;
  }
  if (decoded.includes("\0")) return undefined;
  const wanted = resolve(root, `.${decoded.endsWith("/") ? `${decoded}index.html` : decoded}`);
  if (!(extname(wanted) in TYPES)) return undefined;
  try {
    // The real paths: a link inside `root` that points outside it is no file of `root`.
    const [base, file] = [await realpath(root), await realpath(wanted)];
    const inside = relative(base, file);
    if (inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside)) return undefined;
    return (await stat(file)).isFile() ? file : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The request handler of the `app` scheme: `root` is the built pages and `origins` maps each origin
 * it serves to its folder under `root` (`.` for the pages root). A build puts the scripts every page
 * shares in `root/assets/`, which a kind's page reaches as `/assets/...` of its own origin (a
 * relative `../assets/x.js` from the kind's folder); so an origin serves its own folder, then the
 * shared `assets/`, each with every check of `containedFile`. The main origin has the pages root
 * for its own folder and refuses the folder of every other kind, so a page of kind X is never
 * served with the main origin's permissions.
 */
export function pagesHandler(
  root: string,
  policy: PolicyName,
  origins: ReadonlyMap<string, string>,
): (request: Request) => Promise<Response> {
  const csp = contentPolicy(policy);
  const headers = (type: string): Record<string, string> => ({
    "content-type": type,
    "x-content-type-options": "nosniff",
    // Invariant 3: nothing of a page stays in the profile's cache.
    "cache-control": "no-store",
    ...(csp === undefined ? {} : { "content-security-policy": csp }),
  });
  const kindFolders = [...origins.values()].filter((folder) => folder !== ".");
  /** Whether a file of the pages root lies in a kind's folder: by the real path, which a link or a letter's case does not change. */
  const inKindFolder = async (file: string) => {
    const inside = relative(await realpath(root), file);
    return kindFolders.some((folder) => inside === folder || inside.startsWith(`${folder}${sep}`));
  };
  const find = async (folder: string, pathname: string) => {
    const own = await containedFile(join(root, folder), pathname);
    if (own !== undefined && !(folder === "." && (await inKindFolder(own)))) return own;
    return pathname.startsWith("/assets/")
      ? containedFile(join(root, "assets"), pathname.slice("/assets".length))
      : undefined;
  };
  return async (request) => {
    const url = new URL(request.url);
    const folder = origins.get(`${url.protocol}//${url.host}`);
    const file = folder === undefined ? undefined : await find(folder, url.pathname);
    if (file === undefined)
      return new Response("", { status: 404, headers: headers("text/plain") });
    try {
      const type = TYPES[extname(file)] ?? "text/plain";
      return new Response(await readFile(file), { headers: headers(type) });
    } catch {
      return new Response("", { status: 404, headers: headers("text/plain") });
    }
  };
}
