/**
 * What the pairing controller's tests share: a link wired as the process wires it (`createLink`) over
 * stores in a folder of its own with a fake enclave, a hub whose messages the test reads, and a
 * connection that says what the test makes it say.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { decode, encode } from "../../../app/codec.ts";
import type { Device, Events, Phase } from "../../../app/host-interface.ts";
import type {
  Built,
  DeviceRequest,
  Queued,
  RecoveryReading,
  RelayConnection,
  RelayEvent,
  RelayOptions,
  Submitted,
} from "../../../app/link/connection.ts";
import type { LinkHost } from "../../../app/link/host.ts";
import { Hub } from "../../../app/link/hub.ts";
import type { LogWord } from "../../../app/link/log.ts";
import { createPairing, type LinkEnvironment } from "../../../app/link/pairing.ts";
import type { PairingStage, PairingState } from "../../../app/link/pairing-store.ts";
import { openStores } from "../../../app/link/stores.ts";
import { createLink } from "../../../app/link/table.ts";
import type { ToMain } from "../../../app/link-wire.ts";
import type { Addon } from "../../../desktop/link-node/enclave.ts";
import { createNodePlatform } from "../../../src/platform-node/platform.ts";
import { toHex } from "../../../src/protocol/bytes.ts";
import { encodeEntryText } from "../../../src/protocol/entry-text.ts";
import { encodeFrame } from "../../../src/protocol/frames.ts";
import {
  type PushRegistration,
  type PushState,
  RECEIVE,
  type SendError,
  SIGN,
  type View,
} from "../../../src/protocol/index.ts";
import { relayKeys } from "../../../src/relay/directory.ts";
import { fakeAddon } from "../../support/fake-enclave.ts";
import { testHost } from "../../support/link-host.ts";
import { tempDirSync } from "../../support/temp.ts";
import { fill, until } from "./driver-rig.ts";

/** The id of the rig's relay key, as a device is given it. */
export const RELAY_KEY = fill(5);
export const PERSON = fill(7);
export const relay = () => ({ host: "relay.example", port: 8443, key: RELAY_KEY });

/** A pairing file's state at `stage`, with what that stage holds. */
export function stored(stage: PairingStage, more: Partial<PairingState> = {}): PairingState {
  return {
    stage,
    relay: relay(),
    labels: {},
    seen: {},
    bots: {},
    ...(stage !== "keys-made" && { person: PERSON }),
    ...(stage === "keys-made" && { intent: "enrol" }),
    ...(stage === "enrolling" && {
      genesis: { signed: fill(1, 120), sig: fill(1, 64), id: PERSON },
    }),
    ...(stage === "joining" && {
      name: "this Mac",
      entry: {
        token: fill(2),
        box: fill(3, 100),
        code: fill(4, 13),
        pasted: false,
        shown: false,
        asking: false,
      },
    }),
    ...more,
  };
}

/** The stand-in for a connection: it records what it is asked and says what the test says. */
export class FakeConnection {
  readonly options: RelayOptions;
  started = false;
  stopped = false;
  networkUps = 0;
  copySaves = 0;
  /** `leaveCopy` was called: nothing more of the copy is written. */
  copyLeft = false;
  /** The token hashes `invite` was given, `undefined` for a stop. */
  readonly invites: (Uint8Array | undefined)[] = [];
  readonly retyped: { secret: Uint8Array; signed: Uint8Array }[] = [];
  takesEnrol = true;
  /** Told from inside `enrol`, as the driver tells a dial that its call starts. */
  atEnrol: RelayEvent[] = [];
  /** The recovery keys given to open with, and whether the next is taken. */
  readonly held: { id: Uint8Array; receiving: string }[] = [];
  takesRecovery = true;
  reading: RecoveryReading = { epochs: [], recoveries: [], current: undefined, renewOwed: false };
  /** A `recoveryReading` answers once this does. */
  readingGate: Promise<void> | undefined;
  submitted = 0;
  submitAnswer: Submitted = 0;
  /** Answers of the next submits, before `submitAnswer`. */
  submitAnswers: Submitted[] = [];
  readonly sent: { kind: number; signed: Uint8Array; sig: Uint8Array }[] = [];
  /** Runs inside each `submit`, before its answer. */
  onSubmit: (() => void) | undefined;
  /** What the next `add`s and `remove`s are answered; with none left, `busy`. */
  built: Built[] = [];
  readonly builds: DeviceRequest[] = [];
  /** A `build` answers once this does. */
  buildGate: Promise<void> | undefined;
  /** `stop` resolves once this does. */
  stopGate: Promise<void> | undefined;
  /** What `pushState` gives: none while the link is not at rest. */
  push: PushState | undefined;
  /** Every registration asked to be set, `undefined` for a removal. */
  readonly pushes: (PushRegistration | undefined)[] = [];
  pushAnswer: Queued<SendError> = { is: "queued", name: fill(1, 16) };
  /** Runs inside each `setPush`, before its answer. */
  onPush: (() => void) | undefined;
  withdrawals = 0;
  withdrawn = false;
  /** Told at `start`, as a store's put-back mark is. */
  readonly atStart: RelayEvent[];

  constructor(options: RelayOptions, atStart: RelayEvent[] = []) {
    this.options = options;
    this.atStart = atStart;
  }
  start() {
    this.started = true;
    for (const event of this.atStart) this.emit(event);
  }
  /** As the driver: nothing is told once `stop` was called. */
  emit(...events: RelayEvent[]) {
    for (const event of events) if (!this.stopped) this.options.on(event);
  }
  async stop() {
    this.stopped = true;
    await this.stopGate;
    this.options.store.close();
    this.options.copy?.close();
  }
  networkUp() {
    this.networkUps++;
  }
  async saveCopy() {
    this.copySaves++;
  }
  leaveCopy() {
    this.copyLeft = true;
  }
  enrol(value: { secret: Uint8Array; signed: Uint8Array }) {
    this.retyped.push(value);
    this.emit(...this.atEnrol);
    return Promise.resolve(this.takesEnrol);
  }
  invite(hashed: Uint8Array | undefined) {
    this.invites.push(hashed);
  }
  async submit(
    kind: number,
    signed: Uint8Array,
    sig: Uint8Array,
    heard?: (answer: Submitted) => void,
  ) {
    this.submitted++;
    this.sent.push({ kind, signed, sig });
    this.onSubmit?.();
    const answer = this.submitAnswers.shift() ?? this.submitAnswer;
    await Promise.resolve(); // the relay's answer comes in a later turn
    heard?.(answer);
    return answer;
  }
  pushState() {
    return Promise.resolve(this.push);
  }
  setPush(push: PushRegistration | undefined) {
    this.pushes.push(push);
    this.onPush?.();
    return Promise.resolve(this.pushAnswer);
  }
  withdrawPush() {
    this.withdrawals++;
    return Promise.resolve(this.withdrawn);
  }
  holdRecovery(identity: { id: Uint8Array; receiving: string }) {
    if (this.takesRecovery) this.held.push(identity);
    return Promise.resolve(this.takesRecovery);
  }
  async recoveryReading(): Promise<RecoveryReading> {
    const now = this.reading;
    await this.readingGate;
    return now;
  }
  async build(request: DeviceRequest): Promise<Built> {
    this.builds.push(request);
    await this.buildGate;
    return this.built.shift() ?? { is: "refused", why: "busy" };
  }
}

/**
 * No test of the rig reaches a relay by its own dial: an entry's knock is refused there. The timers keep no
 * process alive, so a test may leave a page or a knock open.
 */
const QUIET: Partial<LinkHost> = {
  dial: () => ({ is: "failed" }),
  onNetworkUp: () => () => {},
  timer(ms, fire) {
    const timer = setTimeout(fire, ms).unref();
    return () => clearTimeout(timer);
  },
};

const platform = createNodePlatform();
/** The relay of `addingRelay`, whose key the knock checks. */
const knockedKey = relayKeys(fill(4));

/**
 * A relay for the knock of an entry: `text` is a new device's, scanned; `added` proves the key of that text on
 * the knock's connection and says the device is added.
 */
export function addingRelay() {
  let dialed: Parameters<LinkHost["dial"]>[1] | undefined;
  const host: Partial<LinkHost> = {
    dial(_, events) {
      dialed = events;
      return { is: "socket", socket: { send() {}, close() {} } };
    },
  };
  const tell = (frame: Parameters<typeof encodeFrame>[0]) =>
    dialed?.received(encodeFrame(frame, false));
  return {
    host,
    text: encodeEntryText(platform, {
      address: "relay.example:8443",
      relay: knockedKey.id,
      person: PERSON,
      secret: fill(8),
    }),
    added() {
      assert.ok(dialed, "nothing was dialled");
      dialed.opened(fill(1), fill(2));
      const nonce = fill(3);
      tell({ type: "hello", relayNonce: nonce, ...knockedKey.proof(nonce, fill(2)) });
      tell({ type: "knock-is", state: "added" });
    },
  };
}

export interface RigOptions {
  /** The two device keys are made before the launch. */
  keys?: boolean;
  state?: PairingState;
  /** The pairing file's text, written as it is. */
  raw?: string;
  addon?: Partial<Addon>;
  /** The data folder of an earlier rig: a second run of the app. */
  data?: string;
  /** The pairing with no controller beside it, for the hooks a test hangs itself. */
  alone?: boolean;
  /** The push folder of the app group, which the iPhone alone has: `Rig.pushFolder`. */
  push?: boolean;
  /** What the link runs on, a Mac by default. */
  device?: Device;
  /** Parts of the machine the test drives itself. */
  host?: Partial<LinkHost>;
  /** This machine's name, `mini` by default; `undefined` for none. */
  ownName?: string | undefined;
  /** The app's version, as `init` gives it. */
  version?: string;
}

function alone(env: LinkEnvironment): ReturnType<typeof createLink> {
  const pairing = createPairing(env);
  return { pairing, table: pairing.handlers as ReturnType<typeof createLink>["table"] };
}

export function rig(o: RigOptions = {}) {
  const data = o.data ?? join(tempDirSync("pardner-test-pairing-"), "data");
  const addon: Addon = { ...fakeAddon(), ...o.addon };
  if (o.keys || o.state || o.raw !== undefined) {
    mkdirSync(data, { recursive: true });
    const stores = openStores(data, testHost());
    if (o.keys) {
      stores.keys.make(SIGN, "sign");
      stores.keys.make(RECEIVE, "receive");
    }
    if (o.state) stores.pairing.write(o.state);
    stores.close();
    if (o.raw !== undefined) writeFileSync(join(data, "pairing", "pairing.json"), o.raw);
  }
  const said: ToMain[] = [];
  const links: FakeConnection[] = [];
  /** Told by every later connection at its start. */
  const atStart: RelayEvent[] = [];
  const failing: { connect?: Error } = {};
  const hub = new Hub((message) => said.push(message));
  const words: LogWord[] = [];
  const log = (word: LogWord) => void words.push(word);
  const host = { ...testHost(addon), log, ...QUIET, ...o.host };
  const pushFolder = join(dirname(data), "group", "io.example.app", "push");
  const env: LinkEnvironment = {
    host,
    data,
    ...(o.push && { pushFolder, codec: { encode, decode } }),
    set: "dev",
    device: o.device ?? "Mac",
    ownName: "ownName" in o ? o.ownName : "mini",
    ...(o.version !== undefined && { version: o.version }),
    hub,
    openStores: () => openStores(data, host),
    connect: (options) => {
      if (failing.connect) throw failing.connect;
      const link = new FakeConnection(options, [...atStart]);
      links.push(link);
      return link as unknown as RelayConnection;
    },
  };
  // A lone pairing answers its own requests only.
  const { pairing, table } = o.alone ? alone(env) : createLink(env);
  const { core } = pairing;

  /** Every payload of `event` told so far. */
  const told = <E extends keyof Events>(event: E): Events[E][] =>
    said.flatMap((m) => (m.is === "event" && m.event === event ? [m.payload as Events[E]] : []));
  const last = <E extends keyof Events>(event: E) => told(event).at(-1);

  return {
    data,
    pushFolder,
    pairing,
    table,
    core,
    said,
    links,
    atStart,
    failing,
    /** What the link logged. */
    words,
    told,
    last,
    phase: () => core.phase(),
    /** The newest connection. */
    link(): FakeConnection {
      const link = links.at(-1);
      assert.ok(link, "no connection was made");
      return link;
    },
    /** Waits for a phase that `matches`, with the one it stayed at in the failure. */
    async wait(matches: (phase: Phase) => boolean) {
      await until(
        () => matches(core.phase()),
        5,
        () => `the phase stayed ${JSON.stringify(core.phase())}`,
      );
      return core.phase();
    },
    /** Everything the connection told so far was handled. */
    async handled() {
      for (let i = 0; i < 3; i++) await new Promise((resolve) => setImmediate(resolve));
    },
    has: (name: string) => core.stores().keys.has(name),
    load: () => core.stores().pairing.load(),
    pairingFile: () => existsSync(join(data, "pairing", "pairing.json")),
    stop: () => pairing.stop(),
  };
}
export type Rig = ReturnType<typeof rig>;

/** A rig launched. */
export async function launched(o: RigOptions = {}): Promise<Rig> {
  const r = rig(o);
  await r.pairing.launch();
  return r;
}

export const delivered = (...views: object[]): RelayEvent => ({
  do: "delivered",
  views: views as View[],
});
export const rest = () => delivered({ do: "rest", first: false });
export const refused = (reason: number) => delivered({ do: "refused", reason });
export const present = (...bots: number[]) =>
  delivered({ do: "present", bots: bots.map((n) => fill(n)) });
/** The version the relay reported, as the link delivers it. */
export const about = (version: string) => delivered({ do: "about", version });
/** The oldest app the relay said it works with, as the link delivers it. */
export const minApp = (version: string) => delivered({ do: "min-app", version });
/** The mark of a relay that did not answer `about`, set or cleared. */
export const silent = (mark: boolean): RelayEvent => ({ do: "silent", silent: mark });
export const hexOf = (n: number) => toHex(fill(n));
export const dialing: RelayEvent = { do: "dialing", purpose: "active" };
export const reached: RelayEvent = { do: "reached" };
export const unreached = (otherKey = false): RelayEvent => ({ do: "unreached", otherKey });
/** The device log the link reads, with this Mac's device in it unless `self` is not listed. */
export const devices = (self = fill(9), listed = true, person = PERSON): RelayEvent => ({
  do: "devices",
  person,
  length: 1,
  last: person,
  entries: [person],
  self,
  devices: listed
    ? [
        {
          id: self,
          kind: "app",
          active: true,
          position: 0,
          short: "0909-0909-0909-0909",
        } as never,
      ]
    : [],
});
