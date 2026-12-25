/**
 * The phone's host as the shared components see it (iPhone app design M6). They assume a desktop in a
 * few places: each method they name that the phone's window kind does not list answers here as a page with
 * nothing to do it, or refuses as the main half does, and a form the main half opened is told to the page, which draws it
 * as a screen. Of the windows a page asks for, the phone's kind opens a set-up's alone. No main half keeps what an
 * agent's views left to delete (#617): each load of the page sweeps once what earlier loads left.
 */
import type { HostApi, HostOf, Unheld } from "../../host-interface.ts";
import { refusals } from "../shared/refusals.ts";

/** What the shared components name, the phone's window kind does not list and this page refuses. */
const REFUSED = [
  // A composer's: attachments, ticks, addresses, the update's words and the emoji panel.
  "openPanel",
  "removeFile",
  "tickDraft",
  "addressDraft",
  "closeUpdate",
  "showEmoji",
  "deleteChannel",
  // The pairing screens' of a Mac: the first device, a recovery and the recovery key's sheet.
  "setUp",
  "retypeSecret",
  "recover",
  "answerDevices",
  "answerNewKey",
  "anotherKey",
  "quitRecovery",
  "recoveryDone",
  "earlierKey",
  "giveUp",
  "recoveryKey",
  "sheetAnswer",
  "printWindow",
  "keyAnswer",
] as const satisfies readonly Unheld<"phone">[];

/** `host` with the phone's answers to what its window kind does not list; `opened` is told of a form the main half opened. */
export function phoneHost(
  host: HostOf<"phone">,
  opened: () => void,
): HostOf<"phone"> & Pick<HostApi, (typeof REFUSED)[number] | keyof typeof answered> {
  const loaded = Date.now();
  // Answered by this page. Each is one the kind does not hold, so that granting it fails `tsc`.
  const answered = {
    // What an agent's views do with the Mac.
    agentSweep: async () => ({ before: loaded }),
    agentSwept: async () => undefined,
    // No context menu on a phone.
    popMenu: async () => null,
    // No attachments on a phone (design 1): a pasted or dropped file is said so.
    attach: async () => ({ is: "refused", line: "Attachments are not available yet" }),
  } satisfies Partial<Pick<HostApi, Unheld<"phone">>>;
  return {
    ...host,
    ...answered,
    ...refusals("phone", "the phone's page", REFUSED),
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
