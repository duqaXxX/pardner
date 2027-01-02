/**
 * The main half as every app wires it (iPhone app design, M1): the router's two tables, the
 * composer's drafts, set-ups and starts, and the link's client with what follows its phases and
 * wraps its requests. An app gives what differs: its windows, then, once it has them,
 * its link's process, its clock and its own wrappers, and at a removal what else ends. Its handlers
 * are its own: it adds them to `main`.
 */

import type { Device, Phase, PlaceRef } from "../host-interface.ts";
import {
  createDrafts,
  followingPhases,
  forgettingRemovals,
  type HeldUpdate,
} from "./composer-drafts.ts";
import { createSetups } from "./composer-setup.ts";
import { createStarts } from "./composer-start.ts";
import type { ComposerWindows } from "./composer-windows.ts";
import { createLinkClient } from "./link-client.ts";
import { createRouter, type LinkInterface, type Router, unbuilt } from "./router.ts";

/** What an app's windows answer of the composer and its forms, and hear of the phase. */
export interface MainWindows extends ComposerWindows {
  composerOpen(place: PlaceRef): boolean;
  closeComposer(place: PlaceRef): void;
  phase(phase: Phase): void;
}

/** What an app gives the link's client, its wrappers and what follows its phases. */
export type LinkWiring = Omit<Parameters<typeof createLinkClient>[0], "router"> & {
  versions?: {
    clear(): void;
    banner(bot: string): HeldUpdate | undefined;
    onTold(listener: () => void): void;
  };
  /** Told each phase the link tells, once the router, the drafts and the windows have it; none once a removal has begun. */
  told?(phase: Phase): void;
  /** The app's own wrappers of the link's requests, over the client's. */
  wrapped?(link: LinkInterface): Partial<LinkInterface>;
};

/**
 * `windowsOf` makes the app's windows over the router; `draftsChanged` follows the drafts (the phone's file, M10); `device` is what a
 * failed send's line names, the Mac where none.
 */
export function createMainHalf<W extends MainWindows>(
  windowsOf: (router: Router) => W,
  draftsChanged?: () => void,
  device?: Device,
) {
  const main = unbuilt("main");
  // Filled by the link's client, which delivers through the router.
  const link = unbuilt("link");
  const router = createRouter({ main, link });
  const windows = windowsOf(router);
  // The versions of the link's wiring, which say a bot's update; the phone gives none.
  let updates: LinkWiring["versions"];
  let forked: ReturnType<typeof createLinkClient> | undefined;
  // Set for a removal: a phase of their link is heard no more. Their pages' `tell` is refused by the persons' menu.
  let removed = false;
  // The composer's drafts live here, in memory (P7 plan 5.5). Their send goes to the link as the page's own `channels:send` would.
  const drafts = createDrafts({
    router,
    send: async (from, message) => link.send(from, { message }),
    windowOpen: (place) => windows.composerOpen(place),
    closeWindow: (place) => windows.closeComposer(place),
    update: (bot) => updates?.banner(bot),
    ...(draftsChanged && {
      changed: draftsChanged,
      acknowledge: async (from, refused) => link.acknowledgeUndelivered(from, refused),
    }),
    ...(device && { device }),
  });
  const setups = createSetups({ windows, drafts });
  const starts = createStarts({ windows, drafts });
  let told = () => {};
  /** Resolves at the first phase the link tells that says something: any but `starting`. */
  const phased = new Promise<void>((resolve) => {
    told = resolve;
  });

  /** Forks the link and fills its table; call it once. */
  function forkLink({ versions, wrapped, told: heard, ...client }: LinkWiring) {
    updates = versions;
    // The update's words a place holds are judged again at each state of the versions.
    versions?.onTold(() => drafts.judgeUpdates());
    const follow = followingPhases(router, drafts, windows, versions);
    forked = createLinkClient({
      ...client,
      // The drafts and the windows follow the phase; a link process coming back is no pairing ending.
      router: {
        // What the link publishes to every page says what became of a message with files.
        deliver(event, payload) {
          router.deliver(event, payload);
          drafts.heard(event, payload);
        },
        deliverTo: router.deliverTo,
        publishPhase(phase, restart) {
          follow(phase, restart);
          if (!removed) heard?.(phase);
          if (phase.is !== "starting") told();
        },
      },
    });
    // A channel or a thread the link queued the removal of takes its drafts with it, and the app's wrappers come next.
    Object.assign(
      link,
      forked.link,
      forgettingRemovals(forked.link, drafts),
      wrapped?.(forked.link),
    );
    return forked;
  }

  /**
   * Ends the half for a removal (persons design, P8, step 2): `writers` ends what of the app writes for the person, each in
   * the call, and answers what says when it has; `dropped` ends what of theirs the app still shows; `exited` says when the
   * stopped link has ended.
   */
  async function end({
    writers,
    dropped,
    exited,
  }: {
    writers(): readonly unknown[];
    dropped?(): void;
    exited(link: typeof forked): Promise<unknown> | undefined;
  }): Promise<void> {
    removed = true;
    // First, so that nothing below starts a write of theirs.
    const written = Promise.all(writers());
    // As at the end of a pairing: a send the stop cuts puts no text back.
    drafts.phase({ is: "unpaired" });
    dropped?.();
    await written;
    await forked?.stop(true);
    await exited(forked);
  }

  return {
    main,
    link,
    router,
    windows,
    drafts,
    setups,
    starts,
    forkLink,
    /** Whether the link was forked: before, its table answers nothing. */
    forked: (): boolean => forked !== undefined,
    phased,
    end,
  };
}
