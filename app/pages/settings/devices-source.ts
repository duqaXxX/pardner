/**
 * The Devices and Bots panes' one model over the host, held outside their components so that a page left
 * open lives through a change of pane, with what the link says of the connected bots. It listens as it is
 * imported, before the first render, as `source.ts` does.
 */
import type { Events } from "../../host-interface.ts";
import { createDevicesModel } from "./devices-model.ts";
import { host } from "./host.ts";
import { createStore } from "./store.ts";

export const model = createDevicesModel({
  inspect: (pairingString) => host.inspectDevice({ pairingString }),
  confirmAdd: (token) => host.confirmAdd({ token }),
  confirmRemoval: (request) => host.confirmRemoval(request),
  handoff: () => host.handoff(),
  qr: (text) => host.deviceQr({ text }),
});
host.onDevices(model.apply);

export const presence = createStore<{ present?: Events["link:present"] }>({});
host.onPresent((present) => presence.set({ present }));
