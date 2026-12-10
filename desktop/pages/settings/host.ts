/** The Settings window's host (design 3.5), as its preload puts it on `window`. */
import type { HostApi } from "../../host-interface.ts";

declare const window: { host: HostApi };

export const { host } = window;
