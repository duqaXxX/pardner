/**
 * The script of the phone's main context (`ios/build-contexts.ts`): the shell defines the global
 * `mainHost` before it evaluates it. At load it reads `mainHost.info`, listens to the page, reads the
 * drafts' file, calls `mainHost.forkLink`, posts the link's `init` through what it returns and
 * registers `mainHost.onReturn`, `mainHost.onLeave` and `mainHost.onReadable`.
 */
import type { MainHost } from "./host.ts";
import { startPhoneMain } from "./phone.ts";

declare const mainHost: MainHost;

export const main = startPhoneMain(mainHost);
