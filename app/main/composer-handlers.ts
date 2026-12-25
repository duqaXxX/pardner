/** The requests the main process answers from the composer's own stores and flows, on every app. */
import type { Drafts } from "./composer-drafts.ts";
import type { Setups } from "./composer-setup.ts";
import type { Starts } from "./composer-start.ts";
import type { MainHandlers } from "./router.ts";

export const composerHandlers = (drafts: Drafts, setups: Setups, starts: Starts) =>
  ({
    draft: (from, argument) => drafts.draft(from, argument),
    setDraft: (from, argument) => drafts.set(from, argument),
    attach: (from, argument) => drafts.attach(from, argument),
    removeFile: (from, argument) => drafts.remove(from, argument),
    sendDraft: (from, argument) => drafts.send(from, argument),
    dismiss: (from, argument) => drafts.dismiss(from, argument),
    settled: (from, argument) => drafts.settled(from, argument),
    closeUpdate: (from, argument) => drafts.closeUpdate(from, argument),
    moveDraft: (from, argument) => drafts.move(from, argument),
    tickDraft: (from, argument) => drafts.tick(from, argument),
    addressDraft: (from, argument) => drafts.address(from, argument),
    askSetup: (from, argument) => setups.ask(from, argument),
    askStart: (from, argument) => starts.ask(from, argument),
    sendStart: (from, argument) => starts.send(from, argument),
  }) satisfies Partial<MainHandlers>;
