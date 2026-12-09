/**
 * Opens a place's composer in a window of its own (`openWindow(id: WindowID.composer, value:)` of the Swift app). The main process gives each
 * place one window: a second open raises it.
 */
import type { HostApi } from "../../../host-interface.ts";
import type { Place } from "../model/place.ts";
import { composerContent } from "../model/window.ts";

/** What the small composer's Control-G, its window button and the stub's `Show` call with the place. A refused open opens nothing. */
export const opensComposer =
  (host: Pick<HostApi, "openWindow">) =>
  (place: Place): void =>
    void host.openWindow({ content: composerContent(place) }).catch(() => {});
