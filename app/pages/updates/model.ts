/**
 * The versions the main window reads from its bots and tells the main process (versions and updates design, unit 2). It asks each
 * bot's `updates` panel through the exchange, as the other panels are asked, and keeps for each bot the last state read; one of a
 * bot that has not checked yet keeps the newer version known of the same installed version. A bot whose
 * profile does not name `updates` is never asked. An ask goes out when the bot turns online, when its profile comes with another
 * version, while an update is followed (about every 60 seconds, up to about 35 minutes, until the bot reports `failed` or runs the
 * version asked for) and when the owner presses Update. That press reads the bot again first: with work running the owner is asked
 * what to do with it (#632), and `update`, which carries the newer version the owner was shown, goes with the answer.
 */
import type { BotVersion, DevicesState, Events, Versions } from "../../host-interface.ts";
import { BOT_WORDS, type Exchange, isWaiting, type Panel } from "../panels/exchange/exchange.ts";
import { activeBots, botLight } from "../shared/presence.ts";
import type { Hex } from "../shared/reading/ids.ts";
import type { ReadingStore } from "../shared/reading/store.ts";
import { listenerSet } from "../shared/store.ts";
import {
  MOST_SENTENCE,
  readUpdate,
  readUpdates,
  type UpdateState,
  type UpdatesPhase,
  type UpdatesState,
  type Work,
} from "./answer.ts";
import { verdictOf, wordsOf } from "./compat.ts";
import { startable } from "./view.ts";

export const FOLLOW_EVERY_MS = 60_000;
/** Install, the drain's 29 minutes, the restart and the first profile. */
export const FOLLOW_MS = 35 * 60_000;

/** Said when the bot installed nothing because its newest version is no longer the one shown. */
export const STALE_SENTENCE =
  "The version shown is out of date, so nothing was installed. Look at About again: if a newer version is listed, press Update again.";

/** What the model reads of the link: the connection light, the bots the relay says are connected, the device list and the relay's version. */
export interface UpdatesLink {
  get(): {
    readonly light: Events["link:light"];
    readonly present?: Events["link:present"] | undefined;
    readonly devices?: DevicesState | undefined;
    /** The relay the link names: its `version` is what the relay reported, absent while it is not known or the relay reports none. */
    readonly relay?: Events["link:relay"]["relay"] | undefined;
  };
  subscribe(listener: () => void): () => void;
}

export interface UpdatesDeps {
  readonly exchange: Pick<Exchange, "panel">;
  readonly reading: Pick<ReadingStore, "subscribe" | "snapshot">;
  readonly link: UpdatesLink;
  /** Each new state, told to the main process. */
  readonly publish: (state: Versions) => void;
  readonly timers?: { set(run: () => void, ms: number): unknown; clear(handle: unknown): void };
  readonly now?: () => number;
}

export interface UpdatesModel {
  get(): Versions;
  subscribe(listener: () => void): () => void;
  /** The app's own version and, for a development app, its commit, which the main process reads from its manifest. */
  setApp(version: string | undefined, build?: string): void;
  /**
   * The owner's Update of a bot: asked only for the newer version the last answer showed. With `restart`, the answer to the
   * question it found running work to ask about; `cancel` asks nothing.
   */
  update(bot: Hex, restart?: "now" | "wait" | "cancel"): void;
  stop(): void;
}

interface Following {
  /** The version the install is going to, when it is known. */
  target: string | undefined;
  readonly until: number;
  timer: unknown;
}

interface Track {
  readonly bot: Hex;
  readonly read: Panel<UpdatesState>;
  readonly act: Panel<UpdateState>;
  answer: UpdatesState | undefined;
  /** What each panel's last value was, so that one is taken once. */
  readSeen: unknown;
  actSeen: unknown;
  /** The snapshot of the `update` panel whose failure was taken, so that it is taken once. */
  failedSeen: unknown;
  refusal: string | undefined;
  /** The version the owner was shown when it pressed Update. */
  expect: string | undefined;
  /** That version while the read made for the press is on its way. */
  pressed: string | undefined;
  /** The question about the running work, with the version the press was for. */
  question: { readonly expect: string; readonly work: Work } | undefined;
  online: boolean;
  /** Whether the last `updates` ask was queued on the relay: its end after that is not "nothing was sent". */
  queued: boolean;
  /** The profile's version at the last look; `undefined` is a value too, so `looked` says there was one. */
  version: string | undefined;
  looked: boolean;
  following: Following | undefined;
}

/** The work as the host contract takes it, in lists of its own. */
const copyOf = (work: Work): NonNullable<BotVersion["question"]> => ({
  ...work,
  rows: work.rows.map((row) => ({ ...row })),
});

const phaseOf = (phase: UpdatesPhase): BotVersion["phase"] =>
  phase.kind === "restarting"
    ? { kind: "restarting", version: phase.version, ...(phase.note && { note: phase.note }) }
    : phase;

/**
 * What a new answer makes known. A bot that has not checked yet says nothing of a newer version (#708): for the same installed
 * version, what was known of it stands, with what that version declares and the block that only a check tells (`outside`).
 */
function known(said: UpdatesState, before: UpdatesState | undefined): UpdatesState {
  if (!said.unchecked || !before?.newer || before.installed !== said.installed) return said;
  const { newer, declaration, blocked } = before;
  return {
    ...said,
    newer,
    ...(declaration && { declaration }),
    ...(blocked?.kind === "outside" && { blocked }),
  };
}

/** Starts the model of a pairing: it listens to the reading and the link until `stop`. */
export function createUpdates(deps: UpdatesDeps): UpdatesModel {
  const { exchange, reading, link, publish } = deps;
  const timers = deps.timers ?? {
    set: (run, ms) => setTimeout(run, ms),
    clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  };
  const now = deps.now ?? Date.now;
  const tracks = new Map<Hex, Track>();
  const { subscribe, tell: round } = listenerSet();
  const offs: (() => void)[] = [];
  let app: string | undefined;
  let appBuild: string | undefined;
  let stopped = false;
  let told = "";
  let current: Versions = { bots: [] };

  const profileOf = (bot: Hex) => reading.snapshot().reading.profiles.get(bot);
  const lightOf = (bot: Hex) => botLight(bot, link.get());
  const botIds = (): Hex[] => activeBots(link.get().devices).map((row) => row.id);

  /** The dev pack's commit the bot runs, from its last answer or else its profile; none for a release. */
  const buildOf = (bot: Hex, answer = tracks.get(bot)?.answer) => {
    const profile = profileOf(bot);
    return answer ? (answer.build ?? profile?.build) : profile?.build;
  };

  /**
   * What the check of the update `answer` offers says against the versions known now. The relay's version is the one it reported to
   * the app; a relay that reports none, or has not yet, is unknown: every minimum asked of it is a warning.
   */
  const compatOf = (answer: UpdatesState) =>
    answer.newer
      ? wordsOf(
          "bot",
          answer.newer,
          verdictOf("bot", answer.newer, answer.declaration, {
            app: app ?? null,
            bot: answer.installed,
            relay: link.get().relay?.version ?? null,
          }),
        )
      : undefined;

  function compute(): Versions {
    const bots = botIds().map((bot): BotVersion => {
      const profile = profileOf(bot);
      const track = tracks.get(bot);
      const answer = track?.answer;
      const version = answer?.installed ?? profile?.version;
      const build = buildOf(bot);
      const compat = answer && compatOf(answer);
      return {
        bot,
        served: serves(bot),
        ...(profile === undefined && { unread: true }),
        ...(version !== undefined && { version }),
        ...(build != null && { build }),
        ...(answer?.newer && { newer: answer.newer }),
        ...(answer?.checkFailure && { checkFailure: answer.checkFailure }),
        phase: answer ? phaseOf(answer.phase) : { kind: "idle" },
        ...(answer?.blocked && { blocked: answer.blocked.text, blockedKind: answer.blocked.kind }),
        ...(compat && { compat }),
        relays: answer ? answer.relays.map((relay) => ({ ...relay })) : [],
        old: answer !== undefined && lightOf(bot) !== "online",
        ...(track?.refusal !== undefined && { refusal: track.refusal }),
        asking:
          track !== undefined && (track.pressed !== undefined || isWaiting(track.act.snapshot())),
        ...(track?.question && { question: copyOf(track.question.work) }),
      };
    });
    return {
      ...(app !== undefined && { app }),
      ...(appBuild !== undefined && { appBuild }),
      bots,
    };
  }

  function tell(): void {
    if (stopped) return;
    const next = compute();
    const key = JSON.stringify(next);
    if (key === told) return;
    told = key;
    current = next;
    publish(next);
    round();
  }

  // MARK: asking

  const ask = (track: Track) => {
    track.queued = false;
    track.read.refresh();
  };

  function stopFollowing(track: Track): void {
    if (track.following) timers.clear(track.following.timer);
    track.following = undefined;
  }

  function tick(track: Track): void {
    const { following } = track;
    if (!following || stopped) return;
    if (now() > following.until) {
      stopFollowing(track);
      return;
    }
    // Asked whatever the light says: the bot restarts, and a request waits for it.
    ask(track);
    following.timer = timers.set(() => tick(track), FOLLOW_EVERY_MS);
  }

  function follow(track: Track, target: string | undefined): void {
    if (track.following) {
      track.following.target ??= target;
      return;
    }
    track.following = { target, until: now() + FOLLOW_MS, timer: undefined };
    track.following.timer = timers.set(() => tick(track), FOLLOW_EVERY_MS);
  }

  /** Whether the bot's profile names the panel that takes an update. */
  const serves = (bot: Hex): boolean => profileOf(bot)?.panels?.includes("updates") === true;

  /** An update to the newer version `state` names can be asked: nothing keeps it off and none is under way. */
  const askable = (bot: Hex, state: UpdatesState) =>
    startable({
      served: serves(bot),
      ...(state.newer && { newer: state.newer }),
      blocked: state.blocked?.text,
      build: buildOf(bot, state),
      compat: compatOf(state),
      phase: phaseOf(state.phase),
    });

  /** The question about `expect` still stands for `state`. */
  const standing = (track: Track, state: UpdatesState, expect: string) =>
    state.newer === expect && askable(track.bot, state);

  /** A state the bot gave, from either panel: kept and returned as it is known, and the follow judged by its phase. */
  function take(track: Track, said: UpdatesState): UpdatesState {
    const state = known(said, track.answer);
    track.answer = state;
    const { phase } = state;
    const { following } = track;
    // A question about an update that can no longer be asked goes.
    if (track.question && !standing(track, state, track.question.expect))
      track.question = undefined;
    if (phase.kind === "failed") stopFollowing(track);
    else if (phase.kind !== "idle") {
      track.refusal = undefined;
      follow(track, phase.version);
    } else if (
      following &&
      (following.target === undefined || following.target === state.installed)
    )
      stopFollowing(track);
    return state;
  }

  function send(track: Track, expect: string, restart?: "now" | "wait"): void {
    track.expect = expect;
    track.act.refresh({ expect, ...(restart !== undefined && { restart }) });
  }

  /**
   * The read made for a press came back. A newer version since goes as it was pressed, and the bot says it is stale. What now keeps
   * the update off is shown, and nothing is sent. With work running the owner is asked; else `update` goes.
   */
  function pressed(track: Track, state: UpdatesState, expect: string): void {
    track.pressed = undefined;
    if (state.newer !== expect) send(track, expect);
    else if (!askable(track.bot, state)) return;
    else if (state.work) track.question = { expect, work: state.work };
    else send(track, expect);
  }

  function heard(track: Track): void {
    if (track.read.snapshot().step === "waiting") track.queued = true;
    const read = track.read.snapshot().value;
    if (read && read !== track.readSeen) {
      track.readSeen = read;
      const state = take(track, read);
      if (track.pressed !== undefined) pressed(track, state, track.pressed);
    }
    const unread = track.read.snapshot();
    if (track.pressed !== undefined && unread.step === "failed") {
      track.pressed = undefined;
      track.refusal = unread.sentence?.slice(0, MOST_SENTENCE);
    }
    const act = track.act.snapshot().value;
    if (act && act !== track.actSeen) {
      track.actSeen = act;
      take(track, act);
      const { outcome } = act;
      if (outcome.kind === "started") follow(track, track.expect);
      else track.refusal = outcome.kind === "stale" ? STALE_SENTENCE : outcome.text;
    }
    // A failed ask is taken once, the bot's own refusal included: read again at each later state it would bring back a sentence
    // that `take` cleared.
    const failed = track.act.snapshot();
    if (failed.step === "failed" && failed !== track.failedSeen) {
      track.failedSeen = failed;
      track.refusal = failed.sentence?.slice(0, MOST_SENTENCE);
    }
    tell();
  }

  function make(bot: Hex): Track {
    // The request is about the bot, never a channel: `WORDS.about` is false for both words, so the place's channel is not sent.
    const place = { channel: bot, bot };
    const read = exchange.panel({ word: "updates", words: BOT_WORDS, read: readUpdates });
    const act = exchange.panel({ word: "update", words: BOT_WORDS, read: readUpdate });
    read.use(place);
    act.use(place);
    const track: Track = {
      bot,
      read,
      act,
      answer: undefined,
      readSeen: undefined,
      actSeen: undefined,
      failedSeen: undefined,
      refusal: undefined,
      expect: undefined,
      pressed: undefined,
      question: undefined,
      online: false,
      queued: false,
      version: undefined,
      looked: false,
      following: undefined,
    };
    offs.push(
      read.subscribe(() => heard(track)),
      act.subscribe(() => heard(track)),
    );
    return track;
  }

  /** The reading or the link changed: a bot turned online or came with another version is asked, and the state is told again. */
  function look(): void {
    if (stopped) return;
    for (const bot of botIds()) {
      if (!serves(bot)) continue;
      const track = tracks.get(bot) ?? make(bot);
      tracks.set(bot, track);
      const online = lightOf(bot) === "online";
      const version = profileOf(bot)?.version;
      const changed = track.looked && version !== track.version;
      const turned = online && !track.online;
      track.online = online;
      track.version = version;
      track.looked = true;
      // An ask that came to nothing because nothing was queued (the channels or this device were not read yet) is made again as the
      // reading changes. Once it was queued, whatever ends it (the bot's refusal, an answer that does not read, the relay's own
      // refusal, which says the same sentence as an ask that never left) is the follow's or the owner's to ask again, or the next turn
      // of the light's: asked again at each, they would never end.
      const unanswered =
        online &&
        track.answer === undefined &&
        !track.queued &&
        track.read.snapshot().step === "failed";
      if (turned || changed || unanswered) ask(track);
    }
    tell();
  }

  offs.push(reading.subscribe(look), link.subscribe(look));
  look();
  tell();

  return {
    get: () => current,
    subscribe,
    setApp(version, build) {
      app = version;
      appBuild = build;
      tell();
    },
    update(bot, restart) {
      const track = tracks.get(bot);
      if (restart !== undefined) {
        const question = track?.question;
        if (stopped || !track || !question) return;
        track.question = undefined;
        // Judged again: the app's or the relay's version may have changed since the question.
        const now = track.answer;
        if (restart !== "cancel" && now && standing(track, now, question.expect))
          send(track, question.expect, restart);
        tell();
        return;
      }
      const state = track?.answer;
      // The pages draw no button, or an off one, for what is not askable: a press that reached here (a page drawn before the
      // app's version came) asks nothing. Nor is a bot that no longer serves the panel, so its press does not wait for a read.
      if (stopped || !track || !state?.newer || !askable(bot, state)) return;
      if (track.pressed !== undefined || track.question || isWaiting(track.act.snapshot())) return;
      track.refusal = undefined;
      // Read again: the work asked about is what runs now, not what ran at the last read.
      ask(track);
      track.pressed = state.newer;
      heard(track);
    },
    stop() {
      stopped = true;
      for (const off of offs) off();
      for (const track of tracks.values()) {
        stopFollowing(track);
        track.read.cancel();
        track.act.cancel();
      }
    },
  };
}
