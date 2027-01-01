/**
 * The page's thread as the oracle's JSON: ids as hex, times as
 * milliseconds, a map as an object keyed by the hex of its reference, a set as a sorted list, an absent value left out. What the record holds
 * the page's must, field for field.
 */

import { holdsOnlyPanelMessages } from "../../../../app/pages/panels/exchange/panels-channel.ts";
import type { Channel, OpenRequest } from "../../../../app/pages/shared/reading/channel.ts";
import {
  apiBots,
  channelNames,
  sessions,
  waiting,
  windows,
} from "../../../../app/pages/shared/reading/derived.ts";
import { type Ref, refKey, refOfKey, toHex } from "../../../../app/pages/shared/reading/ids.ts";
import type { Message } from "../../../../app/pages/shared/reading/message.ts";
import {
  personIcon,
  personName,
  type ReadingState,
} from "../../../../app/pages/shared/reading/reading.ts";
import {
  answersOf,
  awaitsBot,
  entries,
  type Item,
  isSession,
  isWord,
  lineState,
  openLines,
  promptOf,
  queued,
  shownOf,
  showsSummary,
  type Thread,
  textOf,
  threadState,
  unsettledNote,
} from "../../../../app/pages/shared/reading/thread.ts";

type Json = Record<string, unknown>;

const object = <V, O>(map: ReadonlyMap<string, V>, value: (v: V) => O): Record<string, O> =>
  Object.fromEntries([...map].map(([key, v]) => [key, value(v)]));

/** A message as the oracle writes it: what the page holds beyond the record (`item`, the channel a panel's request names) left out. */
export function messageJson(m: Message): Json {
  const { item: _item, panelChannel: _panelChannel, ...rest } = m;
  return rest;
}

function itemJson(thread: Thread, item: Item): Json {
  switch (item.item) {
    case "message":
      return { item: "message", message: messageJson(item) };
    case "answer": {
      const { item: _, ...rest } = item;
      return {
        item: "answer",
        ...rest,
        shown: shownOf(item),
        text: textOf(thread, item),
        promptOf: promptOf(thread, item),
      };
    }
    case "line": {
      const { item: _, ...rest } = item;
      return { item: "line", ...rest, state: lineState(thread, item) };
    }
  }
}

/** The thread as the oracle writes it. */
export function threadJson(thread: Thread): Json {
  const { root, items } = thread;
  return {
    key: thread.key,
    root: root && messageJson(root),
    bot: thread.bot,
    items: items.map((item) => itemJson(thread, item)),
    entries: entries(thread).map((e) =>
      e.is === "item"
        ? { item: e.item.position }
        : { unreadable: e.count, first: refKey({ device: e.first.sender, name: e.first.name }) },
    ),
    prompts: object(thread.prompts, (s) => s),
    started: object(thread.started, (s) => s),
    // A turn's `from` is the reading's own: where what it writes can stand.
    turns: object(thread.turns, ({ from: _, ...turn }) => turn),
    requests: object(thread.requests, (s) => s),
    settlement: thread.settlement,
    replied: object(thread.replied, (r) => r),
    answers: object(answersOf(thread), (json) => json),
    lastReply: thread.lastReply,
    sessionTitle: thread.sessionTitle,
    session: thread.session,
    settings: thread.settings,
    costUsage: thread.costUsage,
    hint: thread.hint,
    images: object(thread.images, (files) => files),
    owners: [...thread.owners].sort(),
    segments: object(thread.segments, (s) => s),
    lineIndex: object(thread.lineIndex, (i) => i),
    state: threadState(thread),
    queued: [...queued(thread)].sort(),
    openLines: openLines(thread).map((l) => refKey(l.ref)),
    isWord: isWord(thread),
    isSession: isSession(thread),
    awaitsBot: Object.fromEntries(
      [...thread.prompts.keys()].map((key) => [key, awaitsBot(thread, refOfThreadKey(key))]),
    ),
    unsettledNote: Object.fromEntries(
      [...thread.prompts.keys()].flatMap((key) => {
        const note = unsettledNote(thread, refOfThreadKey(key));
        return note === undefined ? [] : [[key, note]];
      }),
    ),
    // Under an opening message that is a prompt, and under one that is not.
    showsSummary: {
      prompt: showsSummary(thread, { row: "prompt" } as Message),
      text: showsSummary(thread, { row: "text" } as Message),
    },
  };
}

/** The reference a key of the thread names: every key of a thread is one, so a key that is none fails the run. */
function refOfThreadKey(key: string): Ref {
  const ref = refOfKey(key);
  if (ref === undefined) throw new Error(`a thread key that names no reference: ${key}`);
  return ref;
}

const hexes = (values: Iterable<string>): string[] => [...values].sort();

function openJson(request: OpenRequest): Json {
  return {
    control: request.control.key,
    answer: request.answer,
    replies: request.replies.map(refKey),
  };
}

/** A channel as the oracle writes it: what the model holds of it, the hidden fields a later fold reads back included. */
export function channelJson(channel: Channel): Json {
  return {
    messages: channel.messages.map((m) => ({ position: m.position, key: m.key })),
    timeline: channel.timeline,
    threads: object(channel.threads, threadJson),
    sessions: sessions(channel).map((t) => t.key),
    waiting: waiting(channel),
    threadOf: object(channel.threadOf, (key) => key),
    replies: object(channel.replies, (r) => r),
    controls: object(channel.controls, (c) => c),
    turns: object(channel.turns, (key) => key),
    answers: object(channel.answers, (m) => m.key),
    opens: object(channel.opens, openJson),
    panels: object(channel.panels, openJson),
    bound: object(channel.bound, (b) => b),
    defaults: object(channel.defaults, (d) => d),
    github: object(channel.github, (g) => g),
    holdsOnlyPanelMessages: holdsOnlyPanelMessages(channel, new Set()),
  };
}

const bytes = (value: Uint8Array | undefined) => value && toHex(value);

/** The model of a case after a step. */
export function modelJson(state: ReadingState): Json {
  const { names, profileShown } = state;
  // The Swift model held no `askBeside` (#682).
  const { askBeside: _, ...arrangement } = state.arrangement;
  return {
    channels: object(state.channels, channelJson),
    erased: hexes(state.erased),
    names: {
      channels: object(names.channels, (n) => n),
      persons: object(names.persons, (n) => n),
      personIcons: object(names.personIcons, toHex),
      devices: object(names.devices, (n) => n),
    },
    arrangement,
    profileShown: { ...profileShown, icon: bytes(profileShown.icon) },
    profiles: object(state.profiles, ({ icon, ...profile }) => ({ ...profile, icon: bytes(icon) })),
    usages: object(state.usages, (u) => u),
    botNames: object(state.botNames, (n) => n),
    botAvatars: object(state.botAvatars, toHex),
    channelNames: object(channelNames(state), (n) => n),
    personName: personName(names),
    personIcon: bytes(personIcon(names)),
    windows: hexes(windows(state.usages).keys()),
    apiBots: hexes(apiBots(state.usages)),
    ownApps: hexes(state.ownApps),
  };
}
