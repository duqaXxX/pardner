// The sandboxed preload (design 3.2, 4.1 layer 4): built to CommonJS by `npm run build:preload`. It exposes the `window.host`
// of the kind its document's origin serves (`app/window-host.ts`), one method per message of that kind's lists and no generic
// call, and nothing to an origin of no kind. No `ipcRenderer` (and no event) is in the page's reach (checklist item 20).
import { contextBridge, ipcRenderer } from "electron";
import { kindOf } from "../../app/host-interface.ts";
import { windowHost } from "../../app/window-host.ts";

// This file is typed without the DOM's names, as the main process's are.
declare const location: { origin: string };

const kind = kindOf(location.origin);
if (kind !== undefined)
  contextBridge.exposeInMainWorld(
    "host",
    windowHost(kind, {
      request: (channel, args) => ipcRenderer.invoke(channel, ...args),
      listen: (event, heard) => {
        // The payload alone, never the event that names its frame.
        const own = (_event: unknown, payload: unknown) => heard(payload);
        ipcRenderer.on(event, own);
        return () => void ipcRenderer.off(event, own);
      },
    }),
  );
