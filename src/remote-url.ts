/**
 * A git remote's URL read apart, for the core's Files panel and the code host modules alike. Any
 * layer imports this.
 */
import { strip } from "./text.ts";

/**
 * The host and the parts of the path of a remote's URL, read as `repositoryName` reads them: a URL
 * with a scheme by `new URL` (its `hostname` and `pathname`, so the credentials and the port are
 * no part of either), an scp-like `[user@]host:path` after its first colon. A local path or a
 * `file:` URL names no host and gives null. The host is as written, checked by no one yet.
 */
export function remoteOf(url: string): { host: string; parts: string[] } | null {
  const text = strip(url);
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
