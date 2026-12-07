/** Port of `MarkdownBlocks.Reader.isKept` (design 2.4): which link addresses a message may offer. */

const HOST = /^[a-z0-9.-]+$/;
// Foundation's `URL(string:)` read each of these as no host, no URL or a user (probed, macOS 27.2.1), and the URL
// standard reads a plain host: `http:example.com`, `http:///example.com`, a backslash. A tab or a line end is
// dropped by the standard and kept by other readers.
const WRITTEN = /^https?:\/\/[^/\\]/i;
// An `@` in the authority: Foundation gives `http://@a.com/` the user `""`, not no user, and Swift refused it.
const USER = /^https?:\/\/[^/?#]*@/i;
// biome-ignore lint/suspicious/noControlCharactersInRegex: the test is for the C0 controls and the space
const DROPPED = /\\|[\t\n\r]|[\u0000- ]$/;

/**
 * Whether a link's address may be offered: `http` or `https`, no user or password (an empty one, `http://@a.com/`, is one), and a host that is a
 * domain name (ASCII letters, digits, `-` and `.`, a dot, no empty label, a last label of letters or
 * `xn--` and then more, and not `localhost`). Anything else, an IP address in any spelling the URL
 * standard reads included (`0x7f.1`, `3232235521`, full-width digits), is drawn as text. An IDN host is
 * kept as its punycode, as Swift's was.
 *
 * The link list keeps the address as written, not as parsed, so the written form must be one every reader
 * takes the same way (`://` and a host right after it, no backslash, tab or line end, no C0 control or
 * space last). The opener (the host's open-link request, validated again by the main
 * process) opens an address only after this same check passes.
 */
export function isKept(address: string): boolean {
  if (!WRITTEN.test(address) || DROPPED.test(address) || USER.test(address)) return false;
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  if (url.username !== "" || url.password !== "") return false;
  // The URL standard has made the host ASCII (punycode) and lower case, and read an IPv4 spelling as its four numbers.
  const host = url.hostname.toLowerCase();
  if (!HOST.test(host)) return false;
  const labels = host.split(".");
  const last = labels[labels.length - 1] ?? "";
  if (labels.length < 2 || labels.some((label) => label === "") || last === "localhost")
    return false;
  return /^[a-z]{2,}$/.test(last) || (last.startsWith("xn--") && last.length > 4);
}

/** The host a link's question shows (`LinkConfirmation`): the URL's, in lower case and punycode, and none for an address that does not parse. */
export function hostOf(address: string): string {
  try {
    return new URL(address).host;
  } catch {
    return "";
  }
}
