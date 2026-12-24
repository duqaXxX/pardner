/**
 * `/pardner` and the update of pardner from the chat: the word that shows the
 * version that runs and the latest, `update` that offers the latest and `restart`; the click that
 * installs it, from the offer in a channel or from the chat's own page; and the line the owner is
 * told once per version, under his first message after the daemon learned of it.
 *
 * The click installs first and drains after (plan 2026-10-17): while npm replaces the copy no
 * agent process starts (`SessionManager.blockStarts`), sessions already connected go on, and only
 * once the new version is in place does the daemon ask for the stop it makes on a SIGTERM, so a
 * failed install has no drain to cancel. A click that finds a reason to refuse changes nothing.
 */
import type {
  InboundMessage,
  ListPick,
  MessageId,
  RestartChoice,
  ThreadRef,
  UpdatesPanel,
  UpdatesWork,
} from "../../chat/seam.ts";
import { isNewer, isVersion } from "../../semver.ts";
import { errorName } from "../../values.ts";
import { parseCommand } from "../commands.ts";
import type {
  InstallOutcome,
  ListedJobs,
  NotUpdatable,
  RestartFailure,
  UpdateLockHeld,
} from "../port/updates.ts";
import type { RestartNotice } from "../state.ts";
import * as texts from "../texts.ts";
import { fill, named } from "../texts.ts";
import { npmReason, type Outside, repairOf, type Updates, updateNeeded } from "../updates.ts";
import type { PardnerFlow, UpdateDecision, UpdateRefusal } from "./contract.ts";
import type { RestartQuestion } from "./restart-question.ts";
import { type FlowDeps, isCancelled, logger, type Talk } from "./talk.ts";

/** Wall-clock seconds as `HH:MM` on the daemon's clock, for "checked 14:05". */
export function clockTime(seconds: number): string {
  const at = new Date(seconds * 1000);
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/** The offer a click came from: where its text is rewritten. */
interface Offer {
  readonly channel: string;
  readonly list: string;
}

/**
 * What `decide` came to: a refusal, with where a click writes its sentence (`on`: the offer
 * itself, or aside for the owner alone, leaving the offer as it is), or the install that
 * follows, which ends what the decision took (the lock, the block on starts, the claim).
 */
type Decided =
  | {
      readonly outcome: Extract<UpdateDecision, { kind: "refused" }>;
      readonly on: "offer" | "aside";
    }
  | {
      readonly outcome: Extract<UpdateDecision, { kind: "started" }>;
      /** Installs, restarts and ends the update; with an `offer` its words are written there. */
      readonly install: (offer: Offer | null) => Promise<void>;
    };

const refused = (
  why: UpdateRefusal,
  text: string,
  on: "offer" | "aside",
): Extract<Decided, { outcome: { kind: "refused" } }> => ({
  outcome: { kind: "refused", why, text },
  on,
});

export function updating(
  deps: FlowDeps,
  updates: Updates,
  talk: Talk,
  question: RestartQuestion,
): PardnerFlow {
  const { chat, sessions, state, names } = deps;
  const { host } = updates;

  /** Why the copy updates outside the chat, as a sentence, for a markup. */
  const outside = (refusal: Outside, markup: "notice" | "reference"): string => {
    const reason =
      refusal.kind === "not-global"
        ? fill(texts.UPDATE_REASON_NOT_GLOBAL, { path: chat.escape(refusal.folder, markup) })
        : refusal.kind === "link"
          ? texts.UPDATE_REASON_LINK
          : fill(texts.UPDATE_REASON_UNPUBLISHED, { version: refusal.version });
    return fill(named(texts.UPDATE_OUTSIDE, names), { reason });
  };

  const notAService = (): string => named(texts.UPDATE_NOT_A_SERVICE, names);

  /**
   * The sentence of an install that left the version it was asked for, or did not end well;
   * `held` is what the copy held before it.
   */
  const notInstalled = (
    outcome: Exclude<InstallOutcome, { kind: "installed" }>,
    version: string,
    held: string | null,
  ): string => {
    const installed = updates.installed;
    if (outcome.kind === "mismatch") {
      const { version: repair, puts } = repairOf(held, installed);
      return outcome.found === null
        ? fill(texts.UPDATE_UNREADABLE, { installed, repair })
        : fill(texts.UPDATE_MISMATCH, {
            found: outcome.found,
            latest: version,
            installed,
            repair,
            puts,
          });
    }
    const { failure } = outcome;
    const reason = npmReason(
      failure.kind === "permission" && failure.path !== null
        ? { ...failure, path: chat.escape(failure.path, "notice") }
        : failure,
      "installing",
    );
    if (failure.kind === "network") {
      return fill(texts.UPDATE_FAILED_NETWORK, { reason, installed });
    }
    const log = chat.escape(host.logFile, "notice");
    return fill(texts.UPDATE_FAILED, { reason, installed, log });
  };

  /** The sentences of the instances an install's restart did not reach, one a line; null when none. */
  const notRestarted = (failures: readonly RestartFailure[]): string | null => {
    if (failures.length === 0) return null;
    return failures
      .map(({ instance, status }) => {
        const reason =
          status === null
            ? texts.UPDATE_OTHER_NO_MANAGER
            : fill(texts.UPDATE_OTHER_STATUS, { status });
        return instance === null
          ? fill(texts.UPDATE_OTHER_FAILED_DEFAULT, { reason })
          : fill(texts.UPDATE_OTHER_FAILED, { name: instance, reason });
      })
      .join("\n");
  };

  /**
   * Why a service beside the daemon keeps this copy from updating from the app or the chat: a
   * relay serves several people and is updated by hand (`pardner update` in a terminal). A listing
   * that failed is refused on the safe side. Null when the copy runs none, or the machine has no
   * service manager.
   */
  const byHand = (
    listed: ListedJobs = host.jobs(),
  ): { kind: "by-hand" | "by-hand-unlisted"; text: string } | null => {
    const { byHand: sentences } = host;
    if (sentences === null) return null;
    if ("failure" in listed) return { kind: "by-hand-unlisted", text: sentences.unlisted };
    return listed.length > 0 ? { kind: "by-hand", text: sentences.held } : null;
  };

  /** An install of this daemon's own is running, or waits for the restart. */
  const underWay = (): boolean =>
    updates.phase.kind === "installing" || updates.phase.kind === "restarting";

  /** What `NotUpdatable` says to the owner when a click could not prove the copy. */
  const unproven = (refusal: NotUpdatable): { text: string; failed: boolean } =>
    refusal.kind === "npm"
      ? {
          text: fill(texts.UPDATE_UNKNOWN, { reason: npmReason(refusal.failure, "reading") }),
          failed: true,
        }
      : { text: outside(refusal, "notice"), failed: false };

  /** The offer rewritten into `text`; a chat that refuses is logged, the update goes on. */
  const rewrite = async (channel: string, list: string, text: string): Promise<void> => {
    if (talk.stopped) return;
    try {
      await chat.channel(channel).rewrite(list, text);
    } catch (error) {
      if (isCancelled(error)) throw error;
      logger.warning(`could not rewrite the update offer in ${channel}: ${errorName(error)}`);
    }
  };

  /**
   * Records the message the next start rewrites, before the stop that ends this process is asked
   * (a missing note is no reason to keep the daemon from restarting).
   */
  const remember = (notice: RestartNotice): void => {
    try {
      state.setRestartNotice(notice);
    } catch (error) {
      logger.warning(`could not record the restart notice: ${errorName(error)}`);
    }
  };

  /** A restart was asked of the daemon from the chat, which its drain follows. */
  let stopAsked = false;
  const stopping = (): boolean => sessions.draining || stopAsked;

  /** `install` that never throws: a host that fails to run npm at all is an install that failed. */
  const install = async (copy: string, version: string): Promise<InstallOutcome> => {
    try {
      return await host.install(copy, version, updates.installing);
    } catch (error) {
      logger.error(`the install could not run: ${errorName(error)}`);
      return { kind: "failed", failure: { kind: "other", status: null } };
    }
  };

  /**
   * The decision of an update to `version`: the checks of a click, in their order, up to the
   * install. Everything up to the first await runs before this returns a promise, so a second call
   * finds the claim. A refusal has changed nothing but the claim's end (the page keeps the
   * sentence of a failure); the lock and the block on starts are taken here and let go by the
   * install, or here when the decision is a refusal or throws.
   */
  async function decide(version: string, restart: RestartChoice = "wait"): Promise<Decided> {
    const running = updates.phase;
    if (running.kind === "installing" || running.kind === "restarting") {
      return refused(
        "under-way",
        fill(texts.UPDATE_UNDER_WAY, { version: running.version }),
        "aside",
      );
    }
    if (sessions.draining) return refused("draining", texts.UPDATE_DRAINING, "aside");
    // (sync) Claimed with the checks above, before the first await: a second call finds it. A
    // stop that already cancelled the install refuses the claim.
    if (!updates.begin(version)) return refused("draining", texts.UPDATE_DRAINING, "aside");
    let settled = false;
    let lock: UpdateLockHeld | null = null;
    let unblock: (() => void) | null = null;
    let restarting = false;
    /** What the update took, let go: the claim unless it ended, the block unless it stays, the lock. */
    const end = async (): Promise<void> => {
      if (!settled) updates.abandon();
      if (!restarting) unblock?.();
      await lock?.release();
    };
    /** The update ended with nothing installed: the claim is let go, the page keeping `text` when it `failed`. */
    const stopped = (
      why: UpdateRefusal,
      text: string,
      on: "offer" | "aside",
      failed: boolean,
    ): Decided => {
      settled = true;
      if (failed) updates.fail(version, text);
      else updates.abandon();
      return refused(why, text, on);
    };
    let handedOn = false;
    try {
      lock = await host.lock();
      if (lock === null) return stopped("elsewhere", texts.UPDATE_ELSEWHERE, "aside", false);
      if (sessions.draining) return stopped("draining", texts.UPDATE_DRAINING, "aside", false);
      const installed = updates.installed;
      if (!updateNeeded(version, installed)) {
        const text = fill(texts.UPDATE_ALREADY_RUNS, { latest: installed });
        return stopped("already-runs", text, "offer", false);
      }
      const found = await updates.validate();
      // A stop came while npm was asked (a drain, or one with none that cancelled the install):
      // nothing is installed, and no sentence about npm is made of its answer to the stop.
      if (found === null || updates.installing.aborted) {
        return stopped("draining", texts.UPDATE_DRAINING, "aside", false);
      }
      if ("swapping" in found) {
        // Another process (a terminal's `npm install -g`) is replacing the copy this very moment.
        return stopped("elsewhere", texts.UPDATE_ELSEWHERE, "aside", false);
      }
      if ("refusal" in found) {
        const { text, failed } = unproven(found.refusal);
        return stopped(failed ? "unknown" : "outside", text, "offer", failed);
      }
      if (!host.supervised()) return stopped("not-a-service", notAService(), "offer", true);
      // Read from the machine, never from the listing the pages keep: a service loaded since
      // their last read would be installed over.
      const hand = byHand(host.jobs(true));
      if (hand !== null) return stopped(hand.kind, hand.text, "offer", false);
      // The copy may hold this version or a newer one, installed since the offer: the sentence
      // names what a restart starts. A version that cannot be read is needed (`updateNeeded`).
      const held = host.copyVersion(found.copy);
      if (!updateNeeded(version, held)) {
        const text = fill(texts.UPDATE_COPY_HOLDS, { latest: held as string, installed });
        return stopped("copy-holds", text, "offer", true);
      }
      unblock = sessions.blockStarts();
      const newer = updates.newer;
      const text =
        newer !== null && isNewer(newer, version)
          ? fill(texts.UPDATE_NEWER_SINCE, { latest: version, newer })
          : fill(texts.UPDATE_INSTALLING, { latest: version });
      handedOn = true;
      return {
        outcome: { kind: "started", version, text },
        install: async (offer) => {
          try {
            if (offer !== null) await rewrite(offer.channel, offer.list, text);
            const outcome = await install(found.copy, version);
            if (outcome.kind !== "installed") {
              const failure = notInstalled(outcome, version, held);
              settled = true;
              updates.fail(version, failure);
              if (offer !== null) await rewrite(offer.channel, offer.list, failure);
              return;
            }
            let failures: readonly RestartFailure[] = [];
            try {
              failures = await host.restartOthers(found.copy);
            } catch (error) {
              logger.error(`could not restart the other instances: ${errorName(error)}`);
            }
            // The block stays up until the process ends: no agent starts between the swap and the exit.
            restarting = true;
            settled = true;
            const note = notRestarted(failures);
            updates.restarting(version, note);
            if (offer !== null) {
              const installedText = fill(texts.UPDATE_INSTALLED, { latest: version });
              await rewrite(
                offer.channel,
                offer.list,
                note === null ? installedText : `${installedText}\n${note}`,
              );
              // An offer that names an instance still to restart by hand keeps that line: the next
              // start's rewrite would replace it with `Updated to…`.
              if (note === null) remember({ channel: offer.channel, message: offer.list, version });
            }
            if (restart === "now") host.restartNow();
            else host.restart();
          } finally {
            await end();
          }
        },
      };
    } finally {
      if (!handedOn) await end();
    }
  }

  async function click(pick: Extract<ListPick, { type: "update" }>): Promise<void> {
    const { channel, list, version } = pick;
    // The value of a control the chat drew from a version; anything else is not ours to install.
    if (!isVersion(version)) {
      logger.warning("ignored an update click that carries no version");
      return;
    }
    const offer = channel !== null && list !== null ? { channel, list } : null;
    const decided = await decide(version);
    if ("install" in decided) {
      await decided.install(offer);
      return;
    }
    // A click on the chat's own page has no message to answer on; that page shows the state.
    if (offer === null) return;
    // On the offer, or for the owner alone leaving the offer as it is: another click is already at work on it.
    if (decided.on === "offer") await rewrite(offer.channel, offer.list, decided.outcome.text);
    else if (!talk.stopped) await chat.channel(offer.channel).tell(decided.outcome.text);
  }

  /** The Updates panel's state: no npm, the service manager only for its cached answers, the agent only for the titles of work running. */
  const panelState = (): UpdatesPanel => {
    const failure = updates.checkFailure;
    const outsideChat = updates.refusal;
    const listed = host.jobs();
    // While this bot's own install swaps the copy the listing cannot be read, and "nothing was
    // installed" would be false: a block is shown only while nothing is under way.
    const hand = underWay() ? null : byHand(listed);
    const declaration = updates.declaration;
    return {
      installed: updates.installed,
      newer: updates.newer,
      checkedAt: updates.checkedAt,
      checkFailure: failure === null ? null : npmReason(failure, "reading"),
      phase: updates.phase,
      // The copy first: a copy that updates outside the chat is no better for a service.
      blocked:
        outsideChat !== null
          ? { kind: "outside", text: outside(outsideChat, "reference") }
          : !host.supervised()
            ? { kind: "not-a-service", text: notAService() }
            : hand,
      build: updates.build,
      // Absent while none is read for `newer`.
      ...(declaration !== null && { declaration }),
      // The relays are shown for their version only: the app never restarts one.
      jobs:
        "failure" in listed
          ? []
          : listed.map(({ title, version }) => ({
              name: title,
              version: version ?? updates.installed,
            })),
    };
  };

  /** The update to `version` with no offer to write on: the decision as soon as it is made, the install after it, tracked as a click is. */
  const start = (version: string, restart?: RestartChoice): Promise<UpdateDecision> =>
    new Promise((resolve, reject) => {
      void updates
        .track(async () => {
          const decided = await decide(version, restart);
          resolve(decided.outcome);
          if ("install" in decided) await decided.install(null);
        })
        .catch((error: unknown) => {
          logger.error(`an update asked for by the app failed: ${errorName(error)}`);
          reject(error);
        });
    });

  /** Work a restart would wait for or cut. */
  const working = (): boolean => sessions.restartHolds().length > 0;

  /**
   * A restart asked from the chat: typed (`choice` null), or the card's answer. With work running
   * the typed word asks first (#632), and the answer comes back here, where everything that
   * refuses a restart is checked again: it may have waited for hours.
   */
  async function restart(
    ref: ThreadRef,
    answers: MessageId | undefined,
    choice: RestartChoice | null,
  ): Promise<void> {
    const { channel } = ref;
    const say = (text: string): Promise<void> => talk.inChannel(channel, text, answers);
    const ask = (): Promise<boolean> =>
      question.ask(
        ref,
        () => stopAsked,
        (chosen) => restart(ref, undefined, chosen),
      );
    // `Restart now` once the stop is asked: all that is left is to cut its wait.
    const cuts = choice === "now" && stopping();
    const running = updates.phase;
    // Once installed, the wait for the running work is a wait like any other; while npm replaces
    // the copy, nothing restarts.
    const waiting = running.kind === "restarting" && sessions.draining && (cuts || working());
    if (running.kind !== "idle" && running.kind !== "failed" && !waiting) {
      await say(fill(texts.UPDATE_UNDER_WAY, { version: running.version }));
      return;
    }
    if (cuts) {
      if (await host.updateHeld()) await say(texts.UPDATE_ELSEWHERE);
      else host.restartNow();
      return;
    }
    if (stopping()) {
      if (choice === null && host.supervised() && working() && (await ask())) return;
      await say(texts.RESTARTING);
      return;
    }
    if (await host.updateHeld()) {
      // Another process is replacing the copy: a restart now would start from half of it.
      await say(texts.UPDATE_ELSEWHERE);
    } else if (!host.supervised()) {
      await say(notAService());
    } else if (stopping()) {
      // Another word or an answer asked it during the look above.
      await restart(ref, answers, choice);
    } else if (choice === null && working()) {
      if (!(await ask())) await say(texts.RESTARTING);
    } else {
      // (sync) Claimed with the check above, before anything is awaited: a second word finds it,
      // so the stop is asked and recorded once.
      stopAsked = true;
      let asked = false;
      try {
        const line = choice === "now" ? texts.RESTART_NOW_LINE : texts.UPDATE_RESTART;
        const message = await talk.postInChannel(channel, line, answers);
        if (message !== null) remember({ channel, message, version: null });
        if (choice === "now") host.restartNow();
        else host.restart();
        asked = true;
      } finally {
        // A line the chat would not take leaves the next restart free.
        if (!asked) stopAsked = false;
      }
    }
  }

  /** The work running, for the panel to ask about; none once a stop waits, which refuses an update. */
  const panelWork = async (): Promise<UpdatesWork | undefined> => {
    if (sessions.draining || !working()) return undefined;
    const { rows } = await talk.restartWork(null);
    if (rows.length === 0) return undefined;
    const unsent = sessions.unsentCount();
    return { rows, ...(unsent > 0 && { unsent }) };
  };

  return {
    async show() {
      await updates.current();
      const installed = updates.installed;
      const time = clockTime(updates.checkedAt ?? deps.now());
      const failure = updates.checkFailure;
      const newer = updates.newer;
      const lines = [
        failure !== null
          ? fill(texts.UPDATE_STATUS_UNKNOWN, {
              installed,
              reason: npmReason(failure, "reading"),
              time,
            })
          : newer !== null
            ? fill(
                chat.capabilities.channelLists
                  ? texts.UPDATE_STATUS_NEWER
                  : texts.UPDATE_STATUS_NEWER_NO_LIST,
                {
                  installed,
                  latest: newer,
                  time,
                },
              )
            : fill(texts.UPDATE_STATUS_CURRENT, { installed, time }),
      ];
      const refusal = updates.refusal;
      if (refusal !== null) lines.push(outside(refusal, "reference"));
      else if (updates.canUpdate && chat.capabilities.channelLists) {
        // Without lists the update is not made from the chat: the line would promise it.
        const blocked = !host.supervised()
          ? notAService()
          : underWay()
            ? null
            : (byHand()?.text ?? null);
        if (blocked !== null) lines.push(blocked);
      }
      return lines.join("\n");
    },

    async update(channel, answers) {
      const running = updates.phase;
      if (running.kind === "installing" || running.kind === "restarting") {
        await talk.inChannel(
          channel,
          fill(texts.UPDATE_UNDER_WAY, { version: running.version }),
          answers,
        );
        return;
      }
      if (sessions.draining) {
        await talk.inChannel(channel, texts.UPDATE_DRAINING, answers);
        return;
      }
      await updates.check();
      const refusal = updates.refusal;
      const failure = updates.checkFailure;
      const copy = updates.copy;
      const newer = updates.newer;
      const picker = chat.channel(channel);
      const lists = chat.capabilities.channelLists && picker.offer !== undefined;
      if (refusal !== null) {
        await talk.inChannel(channel, outside(refusal, "notice"), answers);
      } else if (failure !== null) {
        await talk.inChannel(
          channel,
          fill(texts.UPDATE_UNKNOWN, { reason: npmReason(failure, "reading") }),
          answers,
        );
      } else if (newer !== null && copy === null) {
        // A newer version, and no answer yet about the copy: it is being replaced right now.
        await talk.inChannel(channel, texts.UPDATE_ELSEWHERE, answers);
      } else if (newer === null || copy === null) {
        await talk.inChannel(
          channel,
          fill(texts.UPDATE_LATEST, { installed: updates.installed }),
          answers,
        );
      } else if (!lists) {
        // Before the service check: a chat with no lists tells the command whatever the copy.
        await talk.inChannel(
          channel,
          fill(texts.UPDATE_NO_LIST, { installed: updates.installed, latest: newer }),
          answers,
        );
      } else if (!host.supervised()) {
        await talk.inChannel(channel, notAService(), answers);
      } else {
        // A copy a click would only refuse gets the reason, not a button.
        const hand = byHand();
        if (hand !== null) {
          await talk.inChannel(channel, hand.text, answers);
        } else {
          await picker.offer?.(
            {
              type: "update",
              from: updates.installed,
              to: newer,
              changelog: host.changelog(newer),
              sharing: host.sharing(copy),
            },
            fill(texts.UPDATE_OFFER, { installed: updates.installed, latest: newer }),
          );
        }
      }
    },

    restart: (ref, answers) => restart(ref, answers, null),

    // The drain waits for a click, and a stop with no drain ends its install (`Updates.track`).
    picked: (pick) => updates.track(() => click(pick)),

    async panelUpdates() {
      const work = await panelWork();
      return { ...panelState(), ...(work !== undefined && { work }) };
    },

    async panelUpdate(expect, restart) {
      // Only the newer version this bot knows, and only the one the owner was shown: a prompt that
      // waited while the bot was down, or a `latest` that moved, installs nothing. No request
      // names a version to install.
      const newer = updates.newer;
      if (expect === null || newer === null || expect !== newer) {
        return { ...panelState(), outcome: { kind: "stale" } };
      }
      const decision = await start(newer, restart);
      const outcome =
        decision.kind === "started"
          ? ({ kind: "started" } as const)
          : ({ kind: "refused", why: decision.why, text: decision.text } as const);
      return { ...panelState(), outcome };
    },

    start,

    async notice(message: InboundMessage) {
      // (sync) Decided and recorded before anything is awaited: the caller starts the message's
      // own handling right after, and it must take its place in line first (`messages.ts`).
      const version = updates.noticeDue(state.updateNotice);
      if (version === null) return;
      try {
        state.setUpdateNotice(version);
      } catch (error) {
        logger.warning(`could not record the update told of: ${errorName(error)}`);
        return;
      }
      // Asking about pardner is being told; the line would repeat the answer.
      const typed = message.literal
        ? null
        : (parseCommand(message.text, message.bare) ?? parseCommand(message.plain, message.bare));
      if (typed?.kind === "pardner") return;
      const text = fill(
        chat.capabilities.channelLists ? texts.UPDATE_NOTICE : texts.UPDATE_NOTICE_NO_LIST,
        { latest: version, installed: updates.installed },
      );
      // A message of the channel opens a thread that has no reply yet, and a chat may show a
      // line for the owner alone in a thread only once it is active: the line goes to the
      // channel. A chat that refuses the line does not hold the message back.
      try {
        if (message.topLevel) await chat.channel(message.ref.channel).tell(text);
        else await talk.tell(message.ref, text);
      } catch (error) {
        logger.warning(`could not tell the owner of ${version}: ${errorName(error)}`);
      }
    },
  };
}
