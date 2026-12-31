import assert from "node:assert/strict";
/** A bot for the tests: a party that reads the sequence in order and acts through its `BotReader`. */
import { BotReader, type Place } from "../../src/protocol/bot-reader.ts";
import { bytesEqual } from "../../src/protocol/bytes.ts";
import { buildAdd, buildGenesis, type SignedEntry } from "../../src/protocol/device-builders.ts";
import {
  checkDeviceEntry,
  generationOf,
  idKey,
  type LoggedEntry,
} from "../../src/protocol/device-log.ts";
import { secretsOf } from "../../src/protocol/generations.ts";
import type { Message, MessageFile } from "../../src/protocol/messages.ts";
import { dropStarts, Run, readBack } from "../../src/protocol/outbox.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import type { Result } from "../../src/protocol/result.ts";
import { makeProof } from "./proof.ts";
import { Seen } from "./seen.ts";
import { epochOf, keyOf, Party, type Sequence, SIGN } from "./sequence.ts";

export const hex = (b: Bytes) => Buffer.from(b).toString("hex");

let recoveries = 0;

/** The device log of a person whose devices are `app`, which signs the genesis, and `bot`, which it adds with the bot's proof. */
export function ownerLog(app: Party, bot: Party, ...others: Party[]): LoggedEntry[] {
  const made = (name: string, use: "sign" | "receive") => {
    const key = app.platform.makeKeyPair(name, use);
    assert.ok(key.ok);
    return key.value;
  };
  const n = recoveries++;
  const recovery = {
    signing: made(`recovery.${n}.sign`, "sign"),
    receiving: made(`recovery.${n}.receive`, "receive"),
  };
  const log: LoggedEntry[] = [];
  const push = (entry: Result<SignedEntry>) => {
    assert.ok(entry.ok);
    const verdict = checkDeviceEntry(app.platform, log, entry.value.signed, entry.value.sig);
    assert.ok(verdict.ok);
    log.push(verdict.value);
  };
  push(buildGenesis(app.platform, SIGN, { kind: "app", ...app.keys }, recovery));
  const person = (log[0] as LoggedEntry).id;
  const opener = { id: app.id, receiving: "device.receive" };
  for (const [kind, other] of [["bot", bot], ...others.map((o) => ["app", o] as const)] as const) {
    const device = { kind, ...other.keys };
    const current = generationOf(log);
    const secret = current && secretsOf(app.platform, log, [opener]).get(idKey(current.id));
    assert.ok(secret);
    const proof = makeProof(other.platform, SIGN, person, device);
    push(buildAdd(app.platform, SIGN, log, app.id, device, proof, secret));
  }
  return log;
}

const open: Place = {
  epoch: epochOf(1),
  member: true,
  key: keyOf(epochOf(1)),
  log: [],
  length: 0,
};

export class Bot extends Party {
  reader: BotReader;
  seen = new Seen();
  cursor = 0;
  place: Place = open;
  readonly ran: string[] = [];
  /** A crash right after the start is read back, before the answer: the run is lost with the process. */
  crashAfterStart = false;
  /** The ciphertexts of the blobs the relay holds, by id. */
  readonly blobs = new Map<string, Bytes>();
  fetch: (file: MessageFile) => Bytes | "gone" | "wait" = (file) =>
    this.blobs.get(hex(file.blob)) ?? "gone";
  incarnation: Bytes;
  /** `twin` is this bot again, its folder put back: the same keys, and so the same id. */
  constructor(incarnation: Bytes, decided = new Map(), twin?: Bot) {
    super(undefined, twin, "bot");
    this.incarnation = incarnation;
    this.reader = new BotReader(this.platform, this.id, incarnation, this.run, decided);
  }
  /** Reads `seq` from the cursor; a prompt that waits for a file stops the pass there. */
  read(seq: Sequence): void {
    while (this.cursor < seq.items.length) {
      const m = seq.items[this.cursor] as Message;
      if (this.seen.check(m.header) === "again") {
        this.cursor++;
        continue;
      }
      if (bytesEqual(m.header.sender, this.id))
        this.outbox = readBack(this.outbox, this.id, m.header);
      const step = this.reader.read(m, this.place, this.fetch);
      if (step.wait) return;
      this.seen.add(m.header);
      for (const notice of step.notices) this.say({ ...notice, content: "{}" });
      if (step.run) {
        if (this.crashAfterStart) {
          this.restart();
          return;
        }
        this.ran.push(step.run.body.content);
        this.say({ kind: 5, re: step.run.ref, thread: step.run.thread, content: "answer" });
        this.reader.answered(step.run.ref);
      }
      this.cursor++;
    }
  }
  /** The owner's device log is the one of `app`: its prompts come from an active device. */
  owns(app: Party, ...others: Party[]): this {
    const log = ownerLog(app, this, ...others);
    this.place = { ...this.place, log, length: log.length };
    return this;
  }
  /** A restart: a new run, what was started cut, the starts of the outbox gone, the sequence read again. */
  restart(): void {
    this.run = new Run(this.platform);
    this.reader = new BotReader(
      this.platform,
      this.id,
      this.incarnation,
      this.run,
      this.reader.decided,
    );
    this.outbox = dropStarts(this.outbox);
    this.seen = new Seen();
    this.cursor = 0;
  }
}
