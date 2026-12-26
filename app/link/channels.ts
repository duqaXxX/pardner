/**
 * Channels, messages, the profile, the sections, files, history and search (P1 design 2.6, 2.7).
 * Each request is a call of the running connection, its drafts made
 * by `writers.ts` and its values by `host-values.ts`, and the connection's channel effects become
 * `link:channels` (`channels-state.ts`). A handler waits for nothing before its call, so the
 * connection takes the calls in the order they were asked.
 */
import { toHex } from "../../src/protocol/bytes.ts";
import { KIND_CHANNEL_NAME, KIND_DEVICE_NAME } from "../../src/protocol/kinds.ts";
import { checkPersonName } from "../../src/protocol/profile.ts";
import type { Results, Sent } from "../host-interface.ts";
import { ChannelsBoard, type ChannelsEffect } from "./channels-state.ts";
import type { Queued, RelayConnection } from "./connection.ts";
import {
  arrangeAct,
  bytesOf,
  hostCandidate,
  profilePatch,
  referenceOf,
  searchFilters,
  searchScope,
} from "./host-values.ts";
import type { PairingCore } from "./pairing.ts";
import type { Handlers } from "./table.ts";
import { writeDraft, writeNote, writeState } from "./writers.ts";

export type ChannelsChannel =
  | "channels:create"
  | "channels:alone"
  | "channels:own-alone-named"
  | "channels:set-name"
  | "channels:person-name-fits"
  | "channels:send"
  | "channels:delete-messages"
  | "channels:delete"
  | "channels:acknowledge"
  | "profile:set"
  | "sections:arrange"
  | "files:fetch"
  | "history:page"
  | "history:floor"
  | "history:drop"
  | "search:candidates"
  | "search:open"
  | "search:stop";

export interface Channels {
  readonly handlers: Handlers<ChannelsChannel>;
}

const ENDED = { is: "ended" } as const;

export function createChannels(core: PairingCore): Channels {
  let board = new ChannelsBoard();
  // A quiet creation is the app's own (the Panels channel), and its channel is known only by the
  // answer, which comes after its effects: while one is open, every creation's and refusal's effect
  // waits, then goes to the board that knows which channels are quiet.
  let quietCalls = 0;
  let held: ChannelsEffect[] = [];
  const publish = () => core.env.hub.publish("link:channels", board.state);
  const take = (effect: ChannelsEffect) => {
    board.take(effect);
    publish();
  };
  core.use({
    heard(event) {
      switch (event.do) {
        case "creating":
        case "channel-refused":
          if (quietCalls > 0) held.push(event);
          else take(event);
          break;
        case "outbox":
        case "channel-fault":
        case "channel-fault-dropped":
          take(event);
          break;
        case "channels-unreadable": {
          const before = board.state.unreadable;
          take(event);
          if (board.state.unreadable.some((c) => !before.includes(c)))
            core.env.host.log("channel-unreadable");
        }
      }
    },
    stopped() {
      held = [];
      board.stopped();
      publish();
    },
    // The next pairing may be another person's: the refusals not taken go too.
    erasing() {
      board = new ChannelsBoard();
      publish();
    },
  });

  /** One change of the connection's outbox, its item's name as a page reads it. */
  async function post(call: (c: RelayConnection) => Promise<Queued<string>>): Promise<Sent> {
    const connection = core.connection();
    if (!connection) return ENDED;
    const answer = await call(connection);
    return answer.is === "queued" ? { is: "queued", name: toHex(answer.name) } : answer;
  }

  async function create(name: string, quiet?: boolean): Promise<Results["channels:create"]> {
    const connection = core.connection();
    if (!connection) return ENDED;
    if (quiet) quietCalls++;
    const made = await connection.createChannel(name); // a call of the connection never rejects
    if (quiet) {
      // One the store did not keep has told its effects all the same: they are quiet too.
      if ("channel" in made) board.quiet(made.channel);
      if (--quietCalls === 0) for (const effect of held.splice(0)) take(effect);
    }
    return "channel" in made ? { is: made.is, channel: toHex(made.channel) } : made;
  }

  return {
    handlers: {
      "channels:create": ({ name, quiet }) => create(name, quiet),
      "channels:alone": ({ channel }) => core.connection()?.aloneIn(bytesOf(channel)) ?? false,
      "channels:own-alone-named": async ({ name }) =>
        (await core.connection()?.ownAloneNamed(name))?.map((channel) => toHex(channel)) ?? [],
      "channels:set-name": ({ what, target, text }) =>
        post((c) =>
          c.setName(
            what === "channel" ? KIND_CHANNEL_NAME : KIND_DEVICE_NAME,
            target ? bytesOf(target) : undefined,
            text,
          ),
        ),
      "channels:person-name-fits": ({ name }) => checkPersonName(core.platform(), name),
      "channels:send": ({ message }) =>
        post(async (c) => {
          // The bot asks before a prompt is written beside a thread at work, unless the person's arrangement says not to (#682).
          const written =
            message.is === "note"
              ? writeNote(core.platform(), c.self, message)
              : message.is === "state"
                ? writeState(core.platform(), c.self, message)
                : writeDraft(core.platform(), message, !c.askBeside);
          return written.is === "draft" ? c.send(written.channel, written.draft) : written;
        }),
      "channels:delete-messages": ({ channel, targets }) =>
        post((c) => c.deleteMessages(bytesOf(channel), targets.map(referenceOf))),
      "channels:delete": ({ channel }) => post((c) => c.deleteChannel(bytesOf(channel))),
      "channels:acknowledge": ({ channel, names }) => {
        board.acknowledge(channel, names);
        publish();
        return undefined;
      },
      "profile:set": (patch) => post((c) => c.setProfile(profilePatch(patch))),
      "sections:arrange": ({ act }) => post((c) => c.arrange(arrangeAct(act))),
      "files:fetch": ({ channel, blob }) =>
        core.connection()?.fetch(bytesOf(channel), bytesOf(blob)) ?? ENDED,
      // The three of the history give the connection's own promise, so that they are answered in the
      // order they reach it: one more `then` on one of them would let a later answer pass it.
      "history:page": ({ channel, root, open }) =>
        core.connection()?.page(bytesOf(channel), root && referenceOf(root), open) ?? ENDED,
      "history:floor": ({ channel, root, open }) =>
        core.connection()?.floor(bytesOf(channel), root && referenceOf(root), open) ?? null,
      "history:drop": ({ channel, upTo, keep }) =>
        core.connection()?.drop(bytesOf(channel), upTo, keep.map(referenceOf)) as
          | Promise<undefined>
          | undefined,
      "search:candidates": async ({ scope, from, since }) => {
        const connection = core.connection();
        if (!connection) return ENDED;
        const found = await connection.searchCandidates(
          searchScope(scope),
          searchFilters(from, since),
        );
        return found.is === "candidates"
          ? {
              is: found.is,
              list: found.list.map(hostCandidate),
              ...(found.unreadable !== undefined && { unreadable: found.unreadable }),
            }
          : found;
      },
      "search:open": ({ run, positions }) => core.connection()?.searchOpen(run, positions) ?? ENDED,
      "search:stop": ({ run }) =>
        core.connection()?.searchStop(run) as Promise<undefined> | undefined,
    },
  };
}
