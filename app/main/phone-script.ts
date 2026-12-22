/**
 * The script of the phone's main context (`ios/build-contexts.ts`): the shell defines the global
 * `mainHost` before it evaluates it. At load it reads `mainHost.info`, calls `mainHost.forkLink`,
 * posts the link's `init` through what it returns and registers `mainHost.onReturn`.
 */
import type { MainHost } from "./host.ts";
import { type PhoneShell, startPhoneMain } from "./phone.ts";

declare const mainHost: MainHost;

// No view yet: the phone's window kind replaces this.
const noViews: PhoneShell = {
  open: async () => undefined,
  close: () => {},
  setupWindow: () => undefined,
  startWindow: () => undefined,
  composerOpen: () => false,
  closeComposer: () => {},
  phase: () => {},
};

export const main = startPhoneMain(mainHost, noViews);
