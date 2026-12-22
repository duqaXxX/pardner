/**
 * The network's changes (P1 design 2.7, O4): Electron has no event for one, so the set of the
 * machine's addresses is read every 5 s, without the loopback and link-local ones, which `awdl0`,
 * `llw0` and `utun*` drop and add with no change of network. A connection a Wi-Fi switch killed is then found in about
 * 35 s, the patience of 30 s included, instead of at the next probe at rest.
 */
import { networkInterfaces } from "node:os";

const EVERY = 5000;
/** IPv6 `fe80::/10`, as the system writes it. */
const LINK_LOCAL = /^fe[89ab][0-9a-f]:/i;

/**
 * Calls `changed` when the set of counted addresses differs from the one before, until the returned stop;
 * `unread` when the system gives no set, which changes nothing. Tests give `interfaces`.
 */
export function watchNetwork(
  changed: () => void,
  unread: () => void,
  interfaces: typeof networkInterfaces = networkInterfaces,
): () => void {
  const read = (): string | undefined => {
    try {
      const addresses = Object.values(interfaces()).flatMap((list) =>
        (list ?? [])
          .filter((entry) => !entry.internal && !LINK_LOCAL.test(entry.address))
          .map((entry) => entry.address),
      );
      return addresses.sort().join(" ");
    } catch {
      unread();
      return undefined;
    }
  };
  let last = read();
  const timer = setInterval(() => {
    const now = read();
    if (now === undefined) return;
    const differs = last !== undefined && now !== last;
    last = now;
    if (differs) changed();
  }, EVERY);
  return () => clearInterval(timer);
}
