/**
 * What the pairing controller's tests share: a link wired as the process wires it (`createLink`) over
 * stores in a folder of its own with a fake enclave, a hub whose messages the test reads, and a
 * connection that says what the test makes it say.
 */
import assert from "node:assert/strict";
import { createECDH } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { decode, encode } from "../../../app/codec.ts";
import type { Events, Phase } from "../../../app/host-interface.ts";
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
import { Hub } from "../../../app/link/hub.ts";
import { createPairing, type LinkEnvironment } from "../../../app/link/pairing.ts";
import type { PairingStage, PairingState } from "../../../app/link/pairing-store.ts";
import { openStores } from "../../../app/link/stores.ts";
import { createLink } from "../../../app/link/table.ts";
import type { ToMain } from "../../../app/link-wire.ts";
import type { Addon } from "../../../desktop/link-node/enclave.ts";
import { toHex } from "../../../src/protocol/bytes.ts";
import {
  type PushRegistration,
  type PushState,
  RECEIVE,
  type SendError,
  SIGN,
  type View,
} from "../../../src/protocol/index.ts";
import { fakeAddon } from "../../support/fake-enclave.ts";
import { testHost } from "../../support/link-host.ts";
import { tempDirSync } from "../../support/temp.ts";
import { fill, until } from "./driver-rig.ts";

const point = () => {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return new Uint8Array(ecdh.getPublicKey());
};

export const RELAY_KEY = point();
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
    ...(stage === "joining" && { proof: fill(3, 64), name: "this Mac" }),
    ...more,
  };
}

/** The stand-in for a connection: it records what it is asked and says what the test says. */
export class FakeConnection {
  readonly options: RelayOptions;
  started = false;
  stopped = false;
  networkUps = 0;
  readonly retyped: { secret: Uint8Array; signed: Uint8Array }[] = [];
  takesEnrol = true;
  /** Told from inside `enrol`, as the driver tells a dial that its call starts. */
  atEnrol: RelayEvent[] = [];
  /** The recovery keys given to open with, and whether the next is taken. */
  readonly held: { id: Uint8Array; receiving: string }[] = [];
  takesRecovery = true;
  reading: RecoveryReading = { epochs: [], recoveries: [], current: undefined };
  /** A `recoveryReading` answers once this does. */
  readingGate: Promise<void> | undefined;
  submitted = 0;
  submitAnswer: Submitted = 0;
  /** Answers of the next submits, before `submitAnswer`. */
  submitAnswers: Submitted[] = [];
  readonly sent: { kind: number; signed: Uint8Array; sig: Uint8Array }[] = [];
  /** Runs inside each `submit`, before its answer. */
  onSubmit: (() => void) | undefined;
  /** What a `check` is answered, and the next `add`s and `remove`s; with none left, `busy`. */
  checked: Built = { is: "checked" };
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
  }
  networkUp() {
    this.networkUps++;
  }
  enrol(value: { secret: Uint8Array; signed: Uint8Array }) {
    this.retyped.push(value);
    this.emit(...this.atEnrol);
    return Promise.resolve(this.takesEnrol);
  }
  submit(kind: number, signed: Uint8Array, sig: Uint8Array) {
    this.submitted++;
    this.sent.push({ kind, signed, sig });
    this.onSubmit?.();
    return Promise.resolve(this.submitAnswers.shift() ?? this.submitAnswer);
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
    if (request.act === "check") return this.checked;
    return this.built.shift() ?? { is: "refused", why: "busy" };
  }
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
  const host = testHost(addon);
  const pushFolder = join(dirname(data), "group", "io.example.app", "push");
  const env: LinkEnvironment = {
    host,
    data,
    ...(o.push && { pushFolder, codec: { encode, decode } }),
    set: "dev",
    ownName: "mini",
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
          onlyHolder: [],
        } as never,
      ]
    : [],
});
