/**
 * What the pairing screens keep between two phases of the link (P9 design 4.2): the open page of the
 * first screen, the forms' text and their lines, and the acts. The link decides the phase and `screen.ts` draws it; no answer moves
 * a screen, it only sets a line. It lives as long as the screens do, so a Cancel or a refused value finds the form still filled.
 */

import { codePoints } from "../../../../src/protocol/shape.ts";
import type { Device, Entered, Events, HostApi, Phase, Results } from "../../../host-interface.ts";
import { FAILED } from "../../shared/sentences.ts";
import { held } from "../../shared/store.ts";
import { type FieldName, fitName, type Refused, unsendableRecover } from "./fields.ts";
import { isBlock, NOT_PASTED, readPublicPart } from "./recovery.ts";

export type PairingHost = Pick<
  HostApi,
  | "appInfo"
  | "enterText"
  | "confirmEntry"
  | "cancel"
  | "pairAgain"
  | "retry"
  | "recover"
  | "answerDevices"
  | "answerNewKey"
  | "anotherKey"
  | "quitRecovery"
  | "recoveryDone"
  | "earlierKey"
  | "giveUp"
> &
  // The iPhone's alone: its first screen scans a text's QR code.
  Partial<Pick<HostApi, "scanCode">>;

/** What the screens read of the link: `relay` is the last one it named. */
export interface PairingLink {
  readonly phase: Phase;
  readonly light: Events["link:light"];
  readonly reachable: boolean;
  readonly relay?: Readonly<NonNullable<Events["link:relay"]["relay"]>>;
}

interface LinkStore {
  get(): PairingLink;
  subscribe(listener: () => void): () => void;
}

export type CancelNote =
  { is: "wait-for-answer" | "confirm-unreachable" } | { is: "failed"; why: string };

export interface PairingState {
  readonly link: PairingLink;
  readonly page: "first" | "name" | "recover";
  readonly values: Readonly<Record<FieldName, string>>;
  /** A request of a form is on its way. */
  readonly working: boolean;
  readonly refused?: Refused | undefined;
  /** A line of a form that belongs to no field. */
  readonly problem?: string | undefined;
  readonly note?: CancelNote | undefined;
  readonly pairAgainFailed: boolean;
  /** The past last waited on an earlier recovery key: the key asked for next is one. */
  readonly earlier: boolean;
  /** The key whose `I no longer have this key` waits for its confirmation. */
  readonly givingUp?: string | undefined;
  /** The list `No` opens, by the ids ticked on it; `undefined` while the question shows. */
  readonly choosing?: readonly string[] | undefined;
  /** The iPhone can scan a QR code, as `app:info` says. */
  readonly scans?: true;
}

const STOPPED = "Setup was stopped before it finished. Nothing was kept; start again.";
const DECLINED = "Nothing was kept. Look at the list of devices on your other device.";
/** Why a scan read nothing. */
const NO_SCAN = {
  denied:
    "Pardner cannot use the camera. Allow it in the Settings app, under Pardner, or paste the text.",
  unavailable: "The camera cannot scan now. Paste the text.",
};

const EMPTY: Record<FieldName, string> = {
  entry: "",
  name: "",
  recoverPerson: "",
  recoverAddress: "",
  recoverKey: "",
};

/** A first device's setup or a join runs; a recovery's sheet is not one. */
export const settingUp = (phase: Phase) =>
  phase.is === "setting-up" || (phase.is === "sheet" && !phase.recovering);
const recovering = (phase: Phase) =>
  phase.is === "recovering" || (phase.is === "sheet" && phase.recovering === true);
/** The phases the recovery's page stays open through: the screens that offer it, and the recovery. */
const KEEPS_RECOVERY = new Set<Phase["is"]>([
  "unpaired",
  "removed",
  "keys-missing",
  "recovering",
  "sheet",
]);
/** The phases the recovery's form is drawn on. */
const FORM = new Set<Phase["is"]>(["unpaired", "removed", "keys-missing"]);

/** What the phase says of the keys the past waits on: whether an earlier one is, and whether the confirmation stands. */
function waits({ earlier, givingUp }: PairingState, phase: Phase) {
  if (phase.is === "sheet") return { earlier, givingUp };
  const step = phase.is === "recovering" ? phase.step : undefined;
  const asked = step?.is === "opening" ? step.waiting.filter((missing) => !missing.isCurrent) : [];
  // While a key is typed and read, what the last list said stands.
  const between = step?.is === "type-key" || step?.is === "starting" || step?.is === "placed";
  return {
    earlier: between ? earlier : asked.length > 0,
    givingUp: asked.some((missing) => missing.key === givingUp) ? givingUp : undefined,
  };
}

/** What a change from `before` to the link's new phase does to what is kept. */
function moved(state: PairingState, before: Phase, { phase }: PairingLink): Partial<PairingState> {
  let { page, values } = state;
  if (phase.is === "unpaired") {
    // A setup that ended unpaired (a declined sheet, a failure) stays on its form, where its line is drawn. A note says the link
    // started again over an unfinished one: the first screen draws it.
    const stays =
      before.is === "unpaired" || ((settingUp(before) || recovering(before)) && !phase.note);
    if (!stays) page = "first";
  }
  // The recovery's form and what was typed in it do not outlive the recovery.
  if (!KEEPS_RECOVERY.has(phase.is)) {
    if (page === "recover") page = "first";
    values = { ...values, recoverPerson: "", recoverAddress: "", recoverKey: "" };
  }
  const keepsLines = settingUp(phase) || (phase.is === "unpaired" && page === state.page);
  // Back from a setup, the answer says whether the text was taken.
  const back = settingUp(before) && phase.is === "unpaired";
  return {
    ...waits(state, phase),
    page,
    // The text holds a secret: it does not outlive the screen it was typed on.
    values: before.is === phase.is || settingUp(phase) || back ? values : { ...values, entry: "" },
    note: undefined,
    pairAgainFailed: false,
    choosing: undefined, // a list belongs to the question it opened from
    ...(!keepsLines && { refused: undefined, problem: undefined }),
  };
}

/** The pairing screens' model over `host` and the link's store. Call `follow` while the screens are drawn. */
export function createPairing(host: PairingHost, link: LinkStore, device?: Device) {
  const state = held<PairingState>({
    link: link.get(),
    page: "first",
    values: EMPTY,
    working: false,
    pairAgainFailed: false,
    earlier: false,
  });
  // The last phase that was not `starting`: a link that starts again changes nothing of the form.
  let before = state.get().link.phase;
  const { put } = state;
  const set = (name: FieldName, value: string) => ({ ...state.get().values, [name]: value });
  // What the iPhone can do is asked once. Of the Mac nothing is read before a form opens.
  if (device === "iPhone")
    void host
      .appInfo()
      .then((info) => {
        if (info.scans) put({ scans: true });
      })
      .catch(() => {});
  const inPhase = () => {
    const asked = JSON.stringify(state.get().link.phase);
    return () => JSON.stringify(state.get().link.phase) === asked;
  };

  function heard() {
    const next = link.get();
    const { phase } = next;
    if (phase.is === "starting" || JSON.stringify(phase) === JSON.stringify(before))
      return put({ link: next });
    const change = moved(state.get(), before, next);
    before = phase;
    put({ link: next, ...change });
  }

  /** What `pairing:enter` answered: a first device's setup answers once the sheet did. */
  function entered(answer: Results["pairing:enter"] | undefined) {
    const { link, page, values } = state.get();
    const { phase } = link;
    if (answer?.asksName) {
      put({ working: false, page: "name" });
      return prefill();
    }
    // The text holds a secret: dropped once the link took it, kept to try again.
    const taken = answer && !answer.refused && !answer.failed && answer.retyped !== false;
    const kept = taken ? { ...values, entry: "" } : values;
    // Elsewhere the phase's own screen says what happened.
    if (phase.is !== "unpaired" && phase.is !== "enrolling" && !settingUp(phase))
      return put({ working: false, values: kept });
    let problem: string | undefined;
    if (!answer) problem = FAILED;
    else if (answer.failed !== undefined) problem = answer.failed;
    else if (answer.retyped === false)
      problem = "The connection could not take it just now. Try again.";
    else if (!answer.refused && phase.is === "unpaired") problem = STOPPED;
    const next = answer?.refused === "name" ? page : "first";
    put({ working: false, values: kept, page: next, refused: answer?.refused, problem });
  }

  /** `pairing:enter`: a text just pasted or scanned; `name` is the person's, for the first device's. */
  function enter(text: string, pasted: boolean, name?: string) {
    if (state.get().working) return;
    put({ working: true, refused: undefined, problem: undefined });
    const asked = { text, pasted, ...(name !== undefined && { name }) };
    void host.enterText(asked).then(entered, () => entered(undefined));
  }

  /** Whether the recovery's form is the screen, where its lines are drawn. */
  const onForm = () => state.get().page === "recover" && FORM.has(state.get().link.phase.is);

  /** What `pairing:recover` answered; it answers once the key is typed. */
  function recovered(answer: Entered | undefined) {
    // Elsewhere the step's or the fault's own screen says what happened.
    if (!onForm()) return put({ working: false });
    let problem: string | undefined;
    if (!answer) problem = FAILED;
    else if (answer.refused) {
      if (answer.refused === "notReady") problem = "The recovery cannot start now.";
    } else if (answer.failed !== undefined) problem = answer.failed;
    else if (state.get().link.phase.is === "unpaired")
      problem = "The recovery was stopped before it finished. Nothing was kept; start again.";
    put({ working: false, refused: answer?.refused, problem });
  }

  /** What `pairing:answer-new-key` answered. A second answer of the question finds it answered, and says nothing. */
  function newKeyAnswered(answer: Entered | undefined) {
    const { phase } = state.get().link;
    const asked = phase.is === "recovering" && phase.step.is === "ask-new-key";
    if (!asked && !onForm()) return;
    if (!answer) put({ problem: FAILED });
    else if (answer.failed !== undefined) put({ problem: answer.failed });
  }

  /** A request whose answer the next phase tells. */
  const ask = (request: Promise<unknown>) => void request.catch(() => {});
  /** The devices question, while it is the step. */
  const asking = () => {
    const { phase } = state.get().link;
    return phase.is === "recovering" && phase.step.is === "ask-devices" ? phase.step : undefined;
  };
  const earlierKey = () => ask(host.earlierKey());

  /** Fills an empty name with the user's, unless the person typed one meanwhile. */
  function prefill() {
    if (state.get().values.name) return;
    void host
      .appInfo()
      .then((info) => {
        if (!state.get().values.name) put({ values: set("name", fitName(info.userName)) });
      })
      .catch(() => {});
  }

  /** What a scan ends in, kept only while the first screen is still the screen. */
  function scanned(outcome: Awaited<ReturnType<HostApi["scanCode"]>> | undefined) {
    const { page, link } = state.get();
    put({ working: false });
    if (page !== "first" || link.phase.is !== "unpaired") return;
    if (outcome?.is === "scanned") enter(outcome.text, false);
    else if (!outcome) put({ problem: FAILED });
    else if (outcome.is !== "cancelled") put({ problem: NO_SCAN[outcome.is] });
  }

  return {
    get: state.get,
    subscribe: state.subscribe,
    /** Hears the link until the returned call. */
    follow() {
      const stop = link.subscribe(heard);
      heard();
      return stop;
    },
    openRecover: () => put({ page: "recover", refused: undefined, problem: undefined }),
    /** `Scan QR code`: one scan at a time. */
    scan() {
      if (state.get().working) return;
      put({ working: true, refused: undefined, problem: undefined });
      void host.scanCode?.().then(scanned, () => scanned(undefined));
    },
    /** `Continue`: the text of the field, on the name page with the name. */
    enter() {
      const { page, values } = state.get();
      if (page !== "name") return enter(values.entry, true);
      const name = values.name.trim();
      if (!name || !codePoints(64).is(name)) return put({ refused: "name", problem: undefined });
      enter(values.entry, true, name);
    },
    confirmEntry: () => ask(host.confirmEntry()),
    /** `No`: the keys and the text are erased, and the first screen says where to look. */
    decline() {
      void host.cancel({ confirmedUnreachable: false }).then(
        (answer) => answer.is === "erased" && put({ problem: DECLINED }),
        () => {},
      );
    },
    /**
     * Text pasted into a field of the recovery's form. True when it is a block of lines, which fills the three fields or says why
     * not, and the field is not to take it.
     */
    paste(text: string): boolean {
      if (!isBlock(text)) return false;
      const part = readPublicPart(text);
      if (!part) put({ problem: NOT_PASTED });
      else
        put({ values: { ...state.get().values, ...part }, refused: undefined, problem: undefined });
      return true;
    },
    recover() {
      if (state.get().working) return;
      const {
        recoverPerson: person,
        recoverAddress: address,
        recoverKey: relayKey,
      } = state.get().values;
      const refused = unsendableRecover({ address, relayKey, person });
      if (refused) return put({ refused, problem: undefined });
      put({ working: true, refused: undefined, problem: undefined });
      void host.recover({ person, address, relayKey }).then(recovered, () => recovered(undefined));
    },
    /** `Yes`: this device alone. */
    removeDevices: () => ask(host.answerDevices({ kept: [] })),
    /** `No`: the list, every row ticked but this Mac's earlier keys. */
    keepDevices() {
      const step = asking();
      if (step) put({ choosing: step.devices.filter((d) => !d.earlier).map((d) => d.id) });
    },
    tick(id: string) {
      const { choosing } = state.get();
      if (!asking() || !choosing || state.get().working) return;
      put({
        choosing: choosing.includes(id) ? choosing.filter((x) => x !== id) : [...choosing, id],
      });
    },
    backToQuestion() {
      if (!state.get().working) put({ choosing: undefined });
    },
    /** `Continue`: the rows ticked, in the list's order. The list is off until the answer comes: a second press sends nothing. */
    keepChosen() {
      const step = asking();
      const { choosing } = state.get();
      if (!step || !choosing || state.get().working) return;
      const kept = step.devices.filter((d) => choosing.includes(d.id)).map((d) => d.id);
      put({ working: true });
      const settled = () => put({ working: false });
      void host.answerDevices({ kept }).then(settled, settled);
    },
    answerNewKey(make: boolean) {
      void host.answerNewKey({ make }).then(newKeyAnswered, () => newKeyAnswered(undefined));
    },
    anotherKey: () => ask(host.anotherKey()),
    quitRecovery: () => ask(host.quitRecovery()),
    finishRecovery: () => ask(host.recoveryDone()),
    earlierKey,
    /** `I no longer have this key` asks first; the current key is never offered it. */
    askToGiveUp(key: string) {
      const { phase } = state.get().link;
      const waiting =
        phase.is === "recovering" && phase.step.is === "opening" ? phase.step.waiting : [];
      if (waiting.some((missing) => missing.key === key && !missing.isCurrent))
        put({ givingUp: key });
    },
    /** The confirmation's `Type the key`: it closes the confirmation and opens the field. */
    typeInstead() {
      put({ givingUp: undefined });
      earlierKey();
    },
    giveUp() {
      const key = state.get().givingUp;
      if (key === undefined) return;
      put({ givingUp: undefined });
      ask(host.giveUp({ key }));
    },
    /** The first screen again, with no secret kept. */
    back: () =>
      put({ page: "first", values: set("entry", ""), refused: undefined, problem: undefined }),
    /** Typing in a field takes back its form's lines. */
    edit: (field: FieldName, value: string) =>
      put({ values: set(field, value), refused: undefined, problem: undefined }),
    /** The answer's note is said only while the phase is the one the cancel was asked in. */
    cancel(confirmedUnreachable = false) {
      const still = inPhase();
      const noted = (note: CancelNote | undefined) => {
        if (still()) put({ note });
      };
      void host.cancel({ confirmedUnreachable }).then(
        (answer) => {
          if (answer.is === "failed") noted({ is: "failed", why: answer.why });
          else if (answer.is === "wait-for-answer" || answer.is === "confirm-unreachable")
            noted({ is: answer.is });
          else noted(undefined);
        },
        () => noted({ is: "failed", why: FAILED }),
      );
    },
    keepWaiting: () => put({ note: undefined }),
    pairAgain() {
      const still = inPhase();
      const failed = () => {
        if (still()) put({ pairAgainFailed: true });
      };
      put({ pairAgainFailed: false });
      void host.pairAgain().then((done) => {
        if (!done) failed();
      }, failed);
    },
    retry() {
      void host.retry().catch(() => {});
    },
  };
}

export type Pairing = ReturnType<typeof createPairing>;
