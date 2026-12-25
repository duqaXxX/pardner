/**
 * What the pairing screens keep between two phases of the link (P9 design 4.2): the open page of the
 * first screen, the forms' text and their lines, and the acts. The link decides the phase and `screen.ts` draws it; no answer moves
 * a screen, it only sets a line. It lives as long as the screens do, so a Cancel or a refused value finds the form still filled.
 */

import type { Device, Entered, Events, HostApi, Phase, Results } from "../../../host-interface.ts";
import { FAILED } from "../../shared/sentences.ts";
import { held } from "../../shared/store.ts";
import {
  type FieldName,
  fitName,
  type Refused,
  sendableSecret,
  unsendableJoin,
  unsendableRecover,
  unsendableSetUp,
} from "./fields.ts";
import { isBlock, NOT_PASTED, readPublicPart } from "./recovery.ts";

export type PairingHost = Pick<
  HostApi,
  | "appInfo"
  | "setUp"
  | "join"
  | "retypeSecret"
  | "cancel"
  | "pairAgain"
  | "retry"
  | "writeClipboard"
  | "recover"
  | "answerDevices"
  | "answerNewKey"
  | "anotherKey"
  | "quitRecovery"
  | "recoveryDone"
  | "earlierKey"
  | "giveUp"
> &
  // The iPhone's alone: its join form scans a code, and its pairing string goes to the share sheet.
  Partial<Pick<HostApi, "shareText" | "scanCode" | "readJoinCode">>;

/** What the screens read of the link: `relay` is the last one it named. */
export interface PairingLink {
  readonly phase: Phase;
  readonly light: Events["link:light"];
  readonly reachable: boolean;
  readonly relay?: { readonly address: string; readonly key: string };
}

interface LinkStore {
  get(): PairingLink;
  subscribe(listener: () => void): () => void;
}

export type CancelNote =
  { is: "wait-for-answer" | "confirm-unreachable" } | { is: "failed"; why: string };

export interface PairingState {
  readonly link: PairingLink;
  readonly page: "first" | "first-device" | "join" | "recover";
  readonly values: Readonly<Record<FieldName, string>>;
  /** A request of a form or of the retyped secret is on its way. */
  readonly working: boolean;
  readonly refused?: Refused | undefined;
  /** A line of a form that belongs to no field. */
  readonly problem?: string | undefined;
  readonly retypeProblem?: string | undefined;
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

type Form = "setUp" | "join";
const CANNOT_START = { setUp: "Setup cannot start now.", join: "Joining cannot start now." };
const STOPPED = {
  setUp: "Setup was stopped before it finished. Nothing was kept; start again.",
  join: "Joining was stopped before it finished. Nothing was kept; start again.",
};
const NOT_A_SECRET = "The enrolment secret is 64 hexadecimal characters.";
/** Why a scan filled nothing. */
const NO_SCAN = {
  denied:
    "Pardner cannot use the camera. Allow it in the Settings app, under Pardner, or paste the three values.",
  unavailable: "The camera cannot scan now. Paste the three values.",
  "not-a-code":
    "That code does not hold the three values. Scan the code your other device shows under Add a device, or paste them.",
};

const EMPTY: Record<FieldName, string> = {
  address: "",
  relayKey: "",
  secret: "",
  name: "",
  joinAddress: "",
  joinKey: "",
  person: "",
  joinName: "",
  recoverPerson: "",
  recoverAddress: "",
  recoverKey: "",
  retyped: "",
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
function moved(
  state: PairingState,
  before: Phase,
  { phase, relay }: PairingLink,
): Partial<PairingState> {
  let { page, values } = state;
  if (phase.is === "unpaired") {
    // A setup that ended unpaired (a declined sheet, a failure) stays on its form, where its line is drawn. A note says the link
    // started again over an unfinished one: the first screen draws it.
    const stays =
      before.is === "unpaired" || ((settingUp(before) || recovering(before)) && !phase.note);
    if (!stays) page = "first";
    // A setup cancelled from its wait reopens the form with that relay, to type it again.
    if (before.is === "enrolling" && relay) {
      page = "first-device";
      values = { ...values, address: relay.address, relayKey: relay.key };
    }
  }
  // The recovery's form and what was typed in it do not outlive the recovery.
  if (!KEEPS_RECOVERY.has(phase.is)) {
    if (page === "recover") page = "first";
    values = { ...values, recoverPerson: "", recoverAddress: "", recoverKey: "" };
  }
  const enrolling = phase.is === "enrolling";
  const keepsLines = settingUp(phase) || (phase.is === "unpaired" && page === state.page);
  return {
    ...waits(state, phase),
    page,
    values: enrolling ? values : { ...values, retyped: "" },
    note: undefined,
    pairAgainFailed: false,
    choosing: undefined, // a list belongs to the question it opened from
    ...(!enrolling && { retypeProblem: undefined }),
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

  /** What `pairing:set-up` or `pairing:join` answered; `undefined`, the request itself failed. */
  function answered(form: Form, answer: Entered | undefined) {
    const { phase } = state.get().link;
    // The secret is dropped once the link has had it, or when it is what was refused. A link not ready once the phase is no longer
    // `unpaired` had it: its process ended under the setup.
    const keeps =
      answer?.refused !== undefined &&
      answer.refused !== "enrolmentSecret" &&
      (answer.refused !== "notReady" || phase.is === "unpaired");
    const values = form === "setUp" && !keeps ? set("secret", "") : state.get().values;
    // Elsewhere the phase's own sentence says what happened and what to do next.
    if (phase.is !== "unpaired" && !settingUp(phase)) return put({ working: false, values });
    let problem: string | undefined;
    if (!answer) problem = FAILED;
    else if (answer.refused) {
      if (answer.refused === "notReady") problem = CANNOT_START[form];
    } else problem = answer.failed ?? (phase.is === "unpaired" ? STOPPED[form] : undefined);
    put({ working: false, values, refused: answer?.refused, problem });
  }

  function retyped(answer: Results["pairing:retype-secret"] | undefined) {
    if (state.get().link.phase.is !== "enrolling") return put({ working: false });
    if (answer?.retyped) return put({ working: false, values: set("retyped", "") });
    let retypeProblem: string;
    if (!answer) retypeProblem = FAILED;
    else if (answer.refused === "notReady")
      retypeProblem = "Pardner is not waiting for the secret now.";
    else if (answer.refused) retypeProblem = NOT_A_SECRET;
    else retypeProblem = answer.failed ?? "The connection could not take it just now. Try again.";
    put({ working: false, retypeProblem });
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
  /** The share sheet is open: it is asked for once. */
  let sharing = false;

  /** Fills an empty name with the one the machine gives, unless the person typed one meanwhile. */
  function prefill(field: "name" | "joinName", of: "userName" | "computerName") {
    if (state.get().values[field]) return;
    void host
      .appInfo()
      .then((info) => {
        if (!state.get().values[field]) put({ values: set(field, fitName(info[of])) });
      })
      .catch(() => {});
  }

  /** What a scan ends in: the three fields filled, a line that says why not, or nothing for a scanner closed. */
  async function scanned(): Promise<Partial<PairingState>> {
    const outcome = await host.scanCode?.();
    if (!outcome || outcome.is === "cancelled") return {};
    if (outcome.is !== "scanned") return { problem: NO_SCAN[outcome.is] };
    const read = await host.readJoinCode?.({ text: outcome.text });
    if (!read) return { problem: NO_SCAN["not-a-code"] };
    const { address, relayKey, person } = read;
    return {
      values: { ...state.get().values, joinAddress: address, joinKey: relayKey, person },
    };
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
    openFirst() {
      put({ page: "first-device" });
      prefill("name", "userName");
    },
    openJoin() {
      put({ page: "join" });
      prefill("joinName", "computerName");
    },
    openRecover: () => put({ page: "recover" }),
    /** `Scan QR code`: one scan at a time, its outcome kept only while the join form is still the screen. */
    scan() {
      if (state.get().working) return;
      put({ working: true, refused: undefined, problem: undefined });
      const onJoin = () => state.get().page === "join" && state.get().link.phase.is === "unpaired";
      const settled = (change: Partial<PairingState>) =>
        put({ ...(onJoin() && change), working: false });
      void scanned().then(settled, () => settled({ problem: FAILED }));
    },
    /** `Share…`: the pairing string in the system's share sheet. */
    share() {
      const { phase } = state.get().link;
      if (phase.is !== "joining" || sharing) return;
      sharing = true;
      const closed = () => {
        sharing = false;
      };
      void host.shareText?.({ text: phase.pairingString }).then(closed, closed);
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
      put({ page: "first", values: set("secret", ""), refused: undefined, problem: undefined }),
    /** Typing in a field takes back its form's lines; emptying a secret keeps the line that says why it was refused. */
    edit(field: FieldName, value: string) {
      const values = set(field, value);
      if (field === "retyped") return put({ values, ...(value && { retypeProblem: undefined }) });
      if (field === "secret" && !value) return put({ values });
      put({ values, refused: undefined, problem: undefined });
    },
    setUp() {
      if (state.get().working) return;
      const { address, relayKey, secret } = state.get().values;
      const name = state.get().values.name.trim();
      const refused = unsendableSetUp({ address, relayKey, secret, name });
      if (refused) {
        const values = refused === "enrolmentSecret" ? set("secret", "") : state.get().values;
        return put({ values, refused, problem: undefined });
      }
      put({ working: true, refused: undefined, problem: undefined });
      void host.setUp({ address, relayKey, secret, ...(name && { name }) }).then(
        (answer) => answered("setUp", answer),
        () => answered("setUp", undefined),
      );
    },
    join() {
      if (state.get().working) return;
      const {
        joinAddress: address,
        joinKey: relayKey,
        person,
        joinName: name,
      } = state.get().values;
      const refused = unsendableJoin({ address, relayKey, person, name });
      if (refused) return put({ refused, problem: undefined });
      put({ working: true, refused: undefined, problem: undefined });
      void host.join({ address, relayKey, person, name }).then(
        (answer) => answered("join", answer),
        () => answered("join", undefined),
      );
    },
    retype() {
      if (state.get().working) return;
      const text = state.get().values.retyped;
      if (!sendableSecret(text)) return put({ retypeProblem: NOT_A_SECRET });
      put({ working: true, retypeProblem: undefined });
      void host.retypeSecret({ text }).then(retyped, () => retyped(undefined));
    },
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
    /** Copies the pairing string of the joining screen. */
    copy() {
      const { phase } = state.get().link;
      if (phase.is === "joining")
        void host.writeClipboard({ text: phase.pairingString }).catch(() => {});
    },
  };
}

export type Pairing = ReturnType<typeof createPairing>;
