/**
 * The Devices and Bots panes' one model over the host, held outside their components so that a page left
 * open lives through a change of pane, with what the link says of the connected bots. It listens as it is
 * imported, before the first render, as `source.ts` does.
 */
import type { Events } from "../../host-interface.ts";
import { held } from "../shared/store.ts";
import { createDevicesModel } from "./devices-model.ts";
import { host } from "./host.ts";

export const model = createDevicesModel({
  confirmRemoval: (request) => host.confirmRemoval(request),
  qr: (text) => host.deviceQr({ text }),
  openEntry: () => host.openEntry(),
  addEntry: (code) => host.addEntry({ code }),
  leaveEntry: () => host.leaveEntry(),
});
host.onDevices(model.apply);
// For a reload alone, which drops the add page's text: the main process handles the window's end. Not waited for.
window.addEventListener("beforeunload", () => model.leave());

export const presence = held<{ present?: Events["link:present"] }>({});
host.onPresent((present) => presence.put({ present }));
