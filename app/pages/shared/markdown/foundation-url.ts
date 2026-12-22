/**
 * What Foundation's Markdown reader makes of a link or image address: the `absoluteString` of `NSURL(string:)`,
 * or no URL. It is not Foundation's `URL(string:)`, which rebuilds an address and drops an empty port: probed on
 * macOS 27.2.1, `NSURL` gave the reader's address on 28,230 of 28,230 random strings. The inline parser draws an
 * image's address as text and keeps a link's address as Foundation spells it, so that one address is one entry
 * and the text has the same shape: a space is `%20`, a lone `%` is `%25`, a host with a non-ASCII letter after
 * a scheme is its punycode. The cases are in `test/desktop/markdown/inline-urls.test.ts`.
 */

const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*$/;
const SPECIAL = /^(?:https?|ftp|wss?|file)$/i;
// What each part keeps as written; any other character is written as the percent-encoding of its UTF-8 bytes,
// and a `%` stays when two hex digits follow it.
const KEEP = {
  user: /^[A-Za-z0-9\-._~!$&'()*+,;=:]$/,
  path: /^[A-Za-z0-9\-._~!$&'()*+,;=:@/?#]$/,
};
const encoder = new TextEncoder();

function percent(text: string, part: keyof typeof KEEP): string {
  let out = "";
  for (let at = 0; at < text.length; ) {
    const char = String.fromCodePoint(text.codePointAt(at) ?? 0);
    if (
      KEEP[part].test(char) ||
      (char === "%" && /^%[0-9A-Fa-f]{2}/.test(text.slice(at, at + 3)))
    ) {
      out += char;
    } else {
      for (const byte of encoder.encode(char))
        out += `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
    }
    at += char.length;
  }
  return out;
}

/** The host as Foundation writes it after a scheme of the URL standard, or `null` when it reads none: ASCII as written, anything else through IDNA. */
function hostOf(host: string): string | null {
  // A valid escape stays as written, and the name is not read as a domain (`%C3%A9` is not decoded to `é`).
  if (/^(?:[A-Za-z0-9\-._~!$&'()*+,;=]|%[0-9A-Fa-f]{2})*$/.test(host)) return host;
  if (!/^[A-Za-z0-9\-._~!$&'()*+,;=\u0080-\u{10ffff}]*$/u.test(host)) return null;
  // A name with a non-ASCII letter is read as a domain: its labels are not empty and neither start nor end with a hyphen.
  const labels = host.replace(/\.$/, "").split(".");
  if (labels.some((label) => label === "" || label.startsWith("-") || label.endsWith("-")))
    return null;
  try {
    // A last label of digits would read as an IPv4 address in the URL standard, which Foundation does not.
    const name = new URL(`http://${host.replace(/\.$/, "")}.x/`).hostname.slice(0, -2);
    // A label that maps to nothing (a zero-width space) makes it no host.
    return name.split(".").some((label) => label === "")
      ? null
      : host.endsWith(".")
        ? `${name}.`
        : name;
  } catch {
    return null;
  }
}

/** `rest` (what follows a scheme) with each part written as Foundation writes it; a `#` inside a fragment is written too. */
function written(rest: string): string {
  const hash = rest.indexOf("#");
  if (hash < 0) return percent(rest, "path");
  return `${percent(rest.slice(0, hash), "path")}#${percent(rest.slice(hash + 1), "path").replaceAll("#", "%23")}`;
}

// The Bidi_Control characters: the reader drops them from an address before `NSURL` sees it (probed over every code point, macOS 27.2.1).
const BIDI_CONTROL = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/** `address` as the Markdown reader's `NSURL(string:)` spells it, or `null` when it is no URL (empty, or a bad scheme, host or port). */
export function foundationUrl(spelled: string): string | null {
  const address = spelled.replace(BIDI_CONTROL, "");
  if (address === "") return null;
  const found = /^(?:([^:/?#]*):)?((?:\/\/[^/?#]*)?)([^?#]*)(?:\?([^#]*))?(?:#([\s\S]*))?$/.exec(
    address,
  );
  if (!found) return null;
  const [, scheme = "", authority = ""] = found;
  const named = scheme !== "" && SCHEME.test(scheme);
  // What stands before a colon and is no scheme is a first path segment, which Foundation takes only when the path
  // needs no escaping (the query and the fragment are escaped as always).
  if (scheme !== "" && !named) {
    const path = address.slice(0, address.search(/[?#]|$/));
    if (percent(path, "path") !== path) return null;
  }
  const prefix = scheme === "" && !address.startsWith(":") ? "" : `${scheme}:`;
  if (authority === "") return prefix + written(address.slice(prefix.length));
  const body = authority.slice(2);
  const at = body.lastIndexOf("@");
  const hostPort = body.slice(at + 1);
  // The port starts at the first colon after the host, which for a bracketed host is the one after its `]`.
  const colon = hostPort.indexOf(
    ":",
    hostPort.startsWith("[") ? Math.max(0, hostPort.indexOf("]")) : 0,
  );
  const name = colon < 0 ? hostPort : hostPort.slice(0, colon);
  if (colon >= 0 && !/^[0-9]*$/.test(hostPort.slice(colon + 1))) return null;
  const bracketed = name.startsWith("[");
  if (bracketed && !/^\[[A-Za-z0-9\-._~!$&'()*+,;=:%]*\]$/.test(name)) return null;
  // The `%` of a bracketed host is written as `%25` unless it is an IPv6 zone: the first escape is `%25` and no `%` is bare.
  const zone = /^[^%]*%25/.test(name) && !/%(?![0-9A-Fa-f]{2})/.test(name);
  const bracket = zone ? name : name.replaceAll("%", "%25");
  // Only the schemes of the URL standard with a host (not `mailto`, not a scheme of the app's own) read the host as a domain.
  const domain =
    named && SPECIAL.test(scheme) && !bracketed
      ? hostOf(name)
      : bracketed
        ? bracket
        : percent(name, "path");
  if (domain === null) return null;
  const user = at < 0 ? "" : `${percent(body.slice(0, at), "user")}@`;
  const port = colon < 0 ? "" : hostPort.slice(colon);
  return `${prefix}//${user}${domain}${port}${written(address.slice(prefix.length + authority.length))}`;
}
