/**
 * Whether a text is an IPv6 literal, for shared code that has no `node:net`: the forms of RFC 4291
 * section 2.2, with an IPv4 address as the last two groups, and a zone id after `%` of the
 * characters Node's `isIPv6` takes there.
 */

const GROUP = /^[0-9a-fA-F]{1,4}$/;
const OCTET = "(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])";
const IPV4 = new RegExp(`^(?:${OCTET}\\.){3}${OCTET}$`);
const ZONE = /^[0-9a-zA-Z.:-]+$/;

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
