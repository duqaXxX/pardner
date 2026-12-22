/**
 * The link as a Mac's process makes it, with the real connection and a stand-in enclave: the other
 * device of a test that runs on a real relay.
 */
import { join } from "node:path";
import type { DevicesState, Events, Phase } from "../../app/host-interface.ts";
import { Hub } from "../../app/link/hub.ts";
import { openStores } from "../../app/link/stores.ts";
import { createLink } from "../../app/link/table.ts";
import type { ToMain } from "../../app/link-wire.ts";
import { until } from "../desktop/link/driver-rig.ts";
import { testHost } from "./link-host.ts";
import { tempDirSync } from "./temp.ts";

export function macLink(ownName: string) {
  const data = join(tempDirSync("pardner-test-mac-link-"), "data");
  const said: ToMain[] = [];
  const hub = new Hub((message) => said.push(message));
  const { pairing, table } = createLink({
    host: testHost(),
    data,
    set: "dev",
    ownName,
    hub,
    openStores: () => openStores(data, testHost()),
  });
  const list = (): DevicesState => {
    const told = said.flatMap((m) =>
      m.is === "event" && m.event === "link:devices" ? [m.payload as Events["link:devices"]] : [],
    );
    return told.at(-1) as DevicesState;
  };
  const wait = (matches: () => boolean, what: string) =>
    until(matches, 60, () => `${what}: ${JSON.stringify(pairing.core.phase())}`);
  const phase = (is: Phase["is"]) => wait(() => pairing.core.phase().is === is, `not ${is}`);
  return { pairing, table, list, wait, phase };
}
