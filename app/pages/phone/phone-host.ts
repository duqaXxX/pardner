/**
 * The phone's host as the shared components see it (iPhone app design M6). They assume a desktop in a
 * few places: each method that the phone's window kind does not list answers here as a page with
 * nothing to do it, and a form the main half opened is told to the page, which draws it as a screen.
 * Of the windows a page asks for, the phone's kind opens a set-up's alone. No main half keeps what an
 * agent's views left to delete (#617): each load of the page sweeps once what earlier loads left.
 */
import type { HostApi } from "../../host-interface.ts";

/** `host` with the phone's answers to what its window kind does not list; `opened` is told of a form the main half opened. */
export function phoneHost(host: HostApi, opened: () => void): HostApi {
  const loaded = Date.now();
  return {
    ...host,
    agentSweep: async () => ({ before: loaded }),
    agentSwept: async () => undefined,
    // No context menu on a phone.
    popMenu: async () => null,
    // No attachments on a phone (design 1): a pasted or dropped file is said so.
    attach: async () => ({ is: "refused", line: "Attachments are not available yet" }),
    // No update banner on a phone.
    versionsBanner: async () => {},
    async askStart(asked) {
      const answer = await host.askStart(asked);
      if (answer?.is === "opened") opened();
      return answer;
    },
    async askSetup(asked) {
      const answer = await host.askSetup(asked);
      if (answer?.is === "opened") opened();
      return answer;
    },
    // `Change…` and `Set up…` of a channel's settings.
    async openWindow(asked) {
      const answer = await host.openWindow(asked);
      if (answer?.is === "opened") opened();
      return answer;
    },
  };
}
