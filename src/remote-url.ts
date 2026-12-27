/**
 * A git remote's URL read apart, for the core's Files panel and the code host modules alike. Any
 * layer imports this.
 */
import { strip } from "./text.ts";

// git hands `<helper>::<address>` to the program `git-remote-<helper>`, whose name it takes by
// these characters (transport.c, `is_urlschemechar`, git 2.54.0).
const REMOTE_HELPER = /^[A-Za-z0-9][A-Za-z0-9+.-]*::/;

/**
 * The host and the parts of the path of a remote's URL, read as `repositoryName` reads them: a URL
 * with a scheme by `new URL` (its `hostname` and `pathname`, so the credentials and the port are
 * no part of either), an scp-like `[user@]host:path` after its first colon. A local path or a
 * `file:` URL names no host and gives null, and so does a remote helper's address, its own to read
 * (a command line for `ext::`). The host is as written, checked by no one yet.
 */
export function remoteOf(url: string): { host: string; parts: string[] } | null {
  const text = strip(url);
  if (REMOTE_HELPER.test(text)) return null;
  let host: string;
  let path: string;
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(text)) {
    try {
      const parsed = new URL(text);
      if (parsed.protocol === "file:") return null;
      host = parsed.hostname;
      path = parsed.pathname;
    } catch {
      return null;
    }
  } else {
    const colon = text.indexOf(":");
    // No colon, or a slash before it, is a local path.
    if (colon < 1 || text.slice(0, colon).includes("/")) return null;
    host = text.slice(0, colon).split("@").at(-1) ?? "";
    path = text.slice(colon + 1);
  }
  const parts = path
    .replace(/\/+$/, "")
    .replace(/\.git$/, "")
    .split("/")
    .filter((part) => part !== "");
  return { host, parts };
}

/**
 * `owner/name` from a remote's URL, the last two parts of its path; null when the path has fewer, or
 * when either holds an `@` (an scp-like `user:token@host:path`, whose first colon is not the host's).
 * Only the path is read, so the host and any credentials in the URL never reach the name.
 */
export function repositoryName(url: string): string | null {
  const name = remoteOf(url)?.parts.slice(-2) ?? [];
  return name.length === 2 && !name.some((part) => part.includes("@")) ? name.join("/") : null;
}

/**
 * The host and the whole path a remote's URL names, for a remote of any host; null for a URL that
 * names none, or whose path holds an `@` (as `repositoryName` refuses it: it may be a credential).
 */
export function remotePlace(url: string): { host: string; path: string } | null {
  const remote = remoteOf(url);
  if (remote === null || remote.host === "" || remote.parts.length === 0) return null;
  if (remote.parts.some((part) => part.includes("@"))) return null;
  return { host: remote.host, path: remote.parts.join("/") };
}

/**
 * A repository of no known code host as the channel view names it, from the host and path its `origin` names. A released app takes a
 * name of two parts with no dot before the slash for an `owner/name` of its own code host and links it there, so such a one is
 * written as git writes it, with a colon.
 */
export const unhostedName = (host: string, path: string): string =>
  `${host}${host.includes(".") || path.includes("/") ? "/" : ":"}${path}`;
