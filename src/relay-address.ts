/**
 * The relay's address as a person types it, `host:port` or `[IPv6]:port` with no scheme and no path,
 * read the same way by the bot and the app, and written back. It imports nothing, so that the bot, the
 * app's link (the iPhone's too, which has no `node:net`) and the pages may import it.
 */

/** Labels of ASCII letters, digits, `-` and `_`, none empty and none edged by a hyphen: an IPv4 address is one. */
const LABEL = /^(?!-)[A-Za-z0-9_-]+(?<!-)$/;

const GROUP = /^[0-9a-fA-F]{1,4}$/;
const OCTET = "(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])";
const IPV4 = new RegExp(`^(?:${OCTET}\\.){3}${OCTET}$`);
const ZONE = /^[0-9a-zA-Z.:-]+$/;

/**
 * Whether `text` is an IPv6 literal: the forms of RFC 4291 section 2.2, with an IPv4 address as the
 * last two groups, and a zone id after `%` of the characters Node's `isIPv6` takes there.
 */
export function isIPv6(text: string): boolean {
  const percent = text.indexOf("%");
  if (percent >= 0 && !ZONE.test(text.slice(percent + 1))) return false;
  const address = percent >= 0 ? text.slice(0, percent) : text;
  const halves = address.split("::");
  if (halves.length > 2) return false;
  const groups = halves.flatMap((half) => (half === "" ? [] : half.split(":")));
  // An IPv4 address ends the text and stands for two groups.
  let size = groups.length;
  if (!address.endsWith("::") && IPV4.test(groups.at(-1) ?? "")) {
    groups.pop();
    size++;
  }
  if (!groups.every((group) => GROUP.test(group))) return false;
  // `::` stands for one group or more.
  return halves.length === 2 ? size <= 7 : size === 8;
}

// One dot may end a name: the root of a full name.
const isName = (text: string): boolean =>
  text
    .replace(/\.$/, "")
    .split(".")
    .every((label) => LABEL.test(label));

/** The relay at `text`, `host:port` with blanks around it dropped, or undefined. A bracketed host comes back with no brackets. */
export function readAddress(text: string): { host: string; port: number } | undefined {
  const parts = /^(?:\[([^\]]*)\]|([^[\]:]*)):([0-9]+)$/.exec(text.trim());
  if (!parts) return undefined;
  const [, six, name = "", digits] = parts;
  if (six !== undefined ? !isIPv6(six) : !isName(name)) return undefined;
  const port = Number(digits);
  if (port < 1 || port > 65535) return undefined;
  return { host: six ?? name, port };
}

/** What says that `readAddress` refused. */
export const BAD_ADDRESS = "write the address as host:port, for example 127.0.0.1:4433.";

/** `host:port` as `readAddress` reads it back: an IPv6 host in brackets. */
export const relayAddress = ({ host, port }: { host: string; port: number }): string =>
  `${host.includes(":") ? `[${host}]` : host}:${port}`;
