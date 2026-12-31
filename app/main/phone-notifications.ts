/**
 * The app's notifications on the iPhone's main side (iPhone push design 4, 9, 10 and 11): what iOS said of them, given to
 * every person's link, and iOS's request once a person is paired; where a tap leads; which one stays silent on screen; what
 * the page's stale rule reads and takes away; and those of a person who is gone. It opens no envelope: it holds no key, so it
 * reads whom one is for (`pushAddress`) and asks that person's link the rest.
 */
import { phoneGroup } from "../../src/notification/notes.ts";
import { toHex } from "../../src/protocol/bytes.ts";
import { pushAddress } from "../../src/protocol/push.ts";
import type { ArgOf, DetachedThread, Phase, Results } from "../host-interface.ts";
import { sameValue } from "../same-value.ts";
import { endsPairing } from "./composer-drafts.ts";
import type { AppNotifications, Delivered, MainHost } from "./host.ts";
import { pushDevice } from "./persons.ts";
import { gateOf, type MainHandlers, type Router, type Sender } from "./router.ts";

export type Registration = ArgOf<"push:register">;
/** Who asks a link what no page asked. */
export const MAIN: Sender = { id: 0, kind: "phone", binding: null };

/** A person's half as their notifications reach it. */
export interface Notified {
  readonly name: string;
  readonly folder: string;
  readonly router: Pick<Router, "latest" | "holds" | "deliverTo">;
  register(value: Registration): void;
  /** The envelopes opened by their link, once it is forked: the set keeps the order the links start in. */
  read(envelopes: Uint8Array[]): Promise<Results["push:read"]>;
}

/** The set of persons, as much as the notifications ask of it. */
export interface NotifiedPersons<H extends Notified> {
  current(): H;
  all(): Iterable<H>;
  staying(): readonly H[];
  get(person: string): H | undefined;
  list(): readonly { person: string; folder: string }[];
  switchTo(person: string): Promise<void>;
  chosen(): number;
  readonly whole: boolean;
}

/** A notification iOS shows, with the device its envelope is encrypted for. */
type Shown = Delivered & { readonly device: string };

/** What the links are told for what iOS says: nothing while the token is not known, which removes no registration. */
function registrationOf(told: AppNotifications): Registration | undefined {
  if (told.is === "refused") return { registration: undefined };
  if (told.is !== "allowed" || told.token === undefined) return undefined;
  const { token, environment, topic } = told;
  return { registration: { token, environment, topic } };
}

/** The main side of every person's notifications, one for the app: `persons` is asked at each use, since it is made after. */
export function phoneNotifications<H extends Notified>(
  host: Pick<MainHost, "system" | "disk" | "info">,
  persons: () => NotifiedPersons<H>,
) {
  const { system, disk, info } = host;
  let told: AppNotifications | undefined;
  let given: Registration | undefined;
  const ask = () => {
    const paired = () =>
      persons()
        .staying()
        .some(({ router }) => router.latest("link:phase")?.is === "paired");
    if (told?.is === "not-asked" && paired()) system.askNotifications();
  };

  /** What the drawn page said last of the thread on its screen: it is paired, and hears what it is told. */
  let page: { half: H; view: number; thread: DetachedThread | undefined } | undefined;
  /** The page of `half` that said it is drawn, while its view is there. */
  const drawn = (half: H) =>
    page?.half === half && half.router.holds(page.view) ? page : undefined;
  /** How many taps came: the last one alone is followed. */
  let taps = 0;
  /** The tap that waits for its page to be drawn, and the persons chosen when it was made. */
  let kept: { half: H; open: DetachedThread; chosen: number } | undefined;
  /**
   * The name of each notification opened, by iOS's identifier of it: a judgement opens the new ones alone, and takes away by
   * name. A request's identifier is made from its name (push design 5). A `Work done` is named by its place in one read, so
   * two read apart may share a name; none is ever taken away by name.
   */
  const named = new Map<string, string>();

  const deviceOf = (half: H): string | undefined => pushDevice(disk, half.folder)?.device;

  /** What iOS shows that says whom it is for. */
  const shown = () =>
    new Promise<Shown[]>((resolve) =>
      system.delivered((all) =>
        resolve(
          all.flatMap((one) => {
            const address = pushAddress(one.envelope);
            return address.ok ? [{ ...one, device: toHex(address.value.phone) }] : [];
          }),
        ),
      ),
    );

  function remove(all: readonly Shown[]): void {
    if (all.length > 0) system.removeDelivered(all.map((one) => one.identifier));
  }

  /**
   * Takes away what is no person's (design 11.2): at the start and at each end of a pairing, whose device id is then
   * gone with `push.json`. Nothing goes while the persons or one of their files cannot be read.
   */
  async function sweep(): Promise<void> {
    // Without the app group this app was sent nothing.
    if (info.pushFolder === undefined || !persons().whole) return;
    const all = await shown();
    const devices = new Set<string>();
    for (const { folder } of persons().all()) {
      const marked = pushDevice(disk, folder);
      if (marked === undefined) return;
      if (marked.device !== undefined) devices.add(marked.device);
    }
    remove(all.filter((one) => !devices.has(one.device)));
  }

  /** Takes away the notifications of the device `push.json` of `folder` names: no key is needed for it. */
  async function removeOf(folder: string): Promise<void> {
    const device = info.pushFolder === undefined ? undefined : pushDevice(disk, folder)?.device;
    if (device !== undefined) remove((await shown()).filter((one) => one.device === device));
  }

  /**
   * A tap (design 9): the envelope is opened by its person's link, so that a relay cannot steer the screen, and the app
   * goes to them and their page is told the thread, at once when it is drawn and else when it first says it is.
   */
  async function tapped(envelope: Uint8Array): Promise<void> {
    const tap = ++taps;
    kept = undefined;
    const chosen = persons().chosen();
    const address = pushAddress(envelope);
    if (!address.ok) return;
    const device = toHex(address.value.phone);
    const half = persons()
      .staying()
      .find((one) => deviceOf(one) === device);
    if (!half) return;
    const [found] = await half.read([envelope]);
    // A later tap, or a person chosen by hand meanwhile, goes over this one.
    if (!found || tap !== taps || persons().chosen() !== chosen) return;
    const switched = persons().switchTo(half.name);
    const mine = persons().chosen();
    await switched;
    // A switch refused leaves the person who was in use.
    if (tap !== taps || persons().chosen() !== mine || persons().current() !== half) return;
    const open = { channel: found.channel, thread: found.thread };
    const live = drawn(half);
    if (live) half.router.deliverTo(live.view, "notify:open", open);
    kept = live ? undefined : { half, open, chosen: mine };
  }

  return {
    told(now: AppNotifications): void {
      told = now;
      // At each tell, not at a change alone: a request made while the app was not active showed nothing.
      ask();
      const next = registrationOf(now);
      if (sameValue(next, given)) return;
      given = next;
      if (next) for (const half of persons().staying()) half.register(next);
    },
    /** Each phase the link of `half` tells. */
    phase(half: H, phase: Phase): void {
      if (phase.is === "paired") ask();
      // Another screen stands in the page's: its thread is not on it, and it hears no `notify:open` until it speaks again.
      else if (gateOf(phase) === "not-ready" && page?.half === half) page = undefined;
      if (!endsPairing(phase)) return;
      // What a tap waited to open was that pairing's.
      if (kept?.half === half) kept = undefined;
      void sweep();
      // Removed by another of the person's devices: `push.json` still names this one.
      if (phase.is === "removed") void removeOf(half.folder);
    },
    forked(person: string): void {
      if (given) persons().get(person)?.register(given);
    },
    tapped,
    /** Whether the notification under `thread`, iOS's thread identifier, is of the thread on screen (design 10). */
    presented(thread: string): boolean {
      const half = persons().current();
      const live = drawn(half);
      const device = live?.thread && deviceOf(half);
      return !!live?.thread && !!device && thread === phoneGroup(device, live.thread);
    },
    sweep,
    /** For a removal (design 11.1, step 3): `person` is still listed, their folder not yet erased. */
    async unnotify(person: string): Promise<void> {
      const found = persons()
        .list()
        .find((one) => one.person === person);
      if (found) await removeOf(found.folder);
    },
    /** The requests of the page of `half` (design 10): the thread it shows, and the two of its stale rule. */
    handlers(half: () => H) {
      return {
        showingThread: (from, { thread }) => {
          const of = half();
          // Sent before the page heard of the screen that now stands in its place, and received after it.
          if (of.router.latest("link:gate") === "not-ready") return;
          page = { half: of, view: from.id, thread };
          if (kept?.half !== of) return;
          const { open, chosen } = kept;
          kept = undefined;
          if (persons().chosen() === chosen) of.router.deliverTo(from.id, "notify:open", open);
        },
        deliveredNotifications: async () => {
          const of = half();
          const device = deviceOf(of);
          const theirs = (await shown()).filter((one) => one.device === device);
          const unopened = theirs.filter((one) => !named.has(one.identifier));
          if (unopened.length > 0) {
            const read = await of.read(unopened.map((one) => one.envelope));
            unopened.forEach((one, at) => {
              const found = read[at];
              if (found) named.set(one.identifier, found.id);
            });
          }
          return theirs.flatMap((one) => named.get(one.identifier) ?? []);
        },
        removeNotifications: (_, { ids }) => {
          const identifiers = [...named].flatMap(([identifier, id]) =>
            ids.includes(id) ? [identifier] : [],
          );
          if (identifiers.length > 0) system.removeDelivered(identifiers);
        },
      } satisfies Partial<MainHandlers>;
    },
  };
}
