/**
 * The pushes the relay sends to Apple for a bot's `ring` (push design 7): one request over HTTP/2
 * each, never sent again, authorized by an ES256 token signed with the environment's key. The relay
 * writes the whole payload, so a bot chooses no visible word of it, and keeps nothing of a phone.
 *
 * Apple's pages, read 2026-12-27: sending-notification-requests-to-apns,
 * establishing-a-token-based-connection-to-apns, handling-notification-responses-from-apns,
 * generating-a-remote-notification.
 */
import {
  type ClientHttp2Session,
  type ClientHttp2Stream,
  connect,
  constants,
  sensitiveHeaders,
} from "node:http2";
import { es256Jwt } from "../platform-node/es256.ts";
import { createNodePlatform } from "../platform-node/platform.ts";
import { jsonObject, toHex } from "../protocol/bytes.ts";
import { type Frame, RING_CODE } from "../protocol/frames.ts";
import type { PushEnvironment } from "../protocol/push.ts";
import { pushKeyFile, relaySigner } from "./directory.ts";
import { errorFields, type Log } from "./log.ts";
import { readPushKey, type StoredKey } from "./push-keys.ts";
import { KEEPALIVE_COUNT, KEEPALIVE_IDLE_MS, KEEPALIVE_INTERVAL_MS } from "./server.ts";

/** Apple's two services. */
export const APNS_ORIGINS: Readonly<Record<PushEnvironment, string>> = {
  sandbox: "https://api.sandbox.push.apple.com",
  production: "https://api.push.apple.com",
};
/** A call to Apple ends after this long, under the 30 s the bot's link waits for its answer. */
export const APNS_TIMEOUT_MS = 10_000;
// Apple takes a new token no more than once in 20 minutes and refuses one older than 60.
const TOKEN_MS = 40 * 60_000;
const TOKEN_UPDATE_MS = 20 * 60_000;
// Apple's error body is one short object.
const BODY_MAX = 1024;

type Ring = Extract<Frame, { type: "ring" }>;
/** The code of the `result` a ring is answered with: 0 when Apple took the push. */
export type RingCode = 0 | (typeof RING_CODE)[keyof typeof RING_CODE];

/** A connection to Apple, with the calls on it that have not ended. */
interface Connection {
  session: ClientHttp2Session;
  /** Resolves to nothing once the session has connected, or to why it ended without. */
  opened: Promise<string | undefined>;
  calls: number;
  /** No further ring goes on it: the end of its last call closes it. */
  retired: boolean;
}

/** One environment's stored key, with what signs with it and the connection and the provider token made for it. */
interface Loaded extends StoredKey {
  sign: (message: Uint8Array) => Uint8Array;
  connection?: Connection;
  token?: { value: string; at: number } | undefined;
}

/** How one call ended: Apple's status and body, or why there was no status. */
interface Answered {
  status?: number | undefined;
  body: string;
  failure: string;
}

export interface ApnsDeps {
  /** The relay's folder, which holds the keys. */
  dir: string;
  log: Log;
  now?: () => number;
  /** A test's stand-in for Apple's services. */
  origins?: Readonly<Record<PushEnvironment, string>>;
  timeoutMs?: number;
}

/** The alert the phone shows until its extension has opened the envelope, and the extension's own where it cannot. */
export const FALLBACK_ALERT = { title: "Pardner", body: "Something is waiting" };

const payload = (envelope: Uint8Array) =>
  JSON.stringify({
    aps: {
      alert: FALLBACK_ALERT,
      "mutable-content": 1,
      sound: "default",
    },
    envelope: Buffer.from(envelope).toString("base64"),
  });

/** Apple's `reason`, a single word, and no other byte of an answer in the log. */
function reasonOf(body: string): string {
  const reason = jsonObject(body)?.reason;
  return typeof reason === "string" && /^[A-Za-z]{1,64}$/.test(reason) ? reason : "unreadable";
}

export class Apns {
  #d: ApnsDeps;
  #loaded = new Map<PushEnvironment, Loaded>();
  /** Holds each environment's key under its file's name. */
  #platform = createNodePlatform();
  /**
   * Every connection not yet ended, the ones no ring takes any more included, with what ends the
   * wait of the calls for it to open.
   */
  #sessions = new Map<ClientHttp2Session, (why: string) => void>();
  #closed = false;

  constructor(deps: ApnsDeps) {
    this.#d = deps;
  }

  /** Sends the push of `ring` and logs its outcome; resolves to the code of the ring's `result`, and never rejects. */
  async send(ring: Ring): Promise<RingCode> {
    const { environment } = ring;
    const said = (code: RingCode, outcome: string) => {
      this.#d.log.info(`push ${environment}: ${outcome}`);
      return code;
    };
    if (this.#closed) return said(RING_CODE.failed, "failed (the relay is stopping)");
    let loaded: Loaded | undefined;
    try {
      loaded = this.#load(environment);
    } catch (error) {
      this.#d.log.warning(
        `push ${environment}: failed (the key file cannot be used, ${errorFields(error)})`,
      );
      return RING_CODE.failed;
    }
    if (!loaded) return said(RING_CODE.off, "off (no key)");
    if (loaded.key.topic !== ring.topic)
      return said(RING_CODE.failed, "failed (a topic with no key)");
    const { status, body, failure } = await this.#post(loaded, ring);
    if (status === 200) return said(0, "ok");
    if (status === undefined) return said(RING_CODE.failed, `failed (${failure})`);
    const reason = reasonOf(body);
    // Apple: a new token is due. One made within the last 20 minutes is already that one.
    const { token } = loaded;
    if (status === 403 && reason === "ExpiredProviderToken" && token)
      if (Math.abs(this.#now() - token.at) >= TOKEN_UPDATE_MS) loaded.token = undefined;
    // 410 alone says the token is no longer active for the topic.
    const [code, word] = status === 410 ? [RING_CODE.dead, "dead"] : [RING_CODE.failed, "failed"];
    return said(code, `${word} (${status} ${reason})`);
  }

  /** Ends every connection, the calls in flight with it; nothing is sent after. */
  close(): void {
    this.#closed = true;
    for (const [session, giveUp] of this.#sessions) {
      session.destroy();
      // One still connecting says `close` only once its socket has connected.
      giveUp("no answer");
    }
  }

  #now(): number {
    return (this.#d.now ?? Date.now)();
  }

  /** The environment's key as the file holds it now. A token of one key is refused on another's connection, so a new key drops both. */
  #load(environment: PushEnvironment): Loaded | undefined {
    const held = this.#loaded.get(environment);
    const stored = readPushKey(this.#d.dir, environment, held);
    if (held && stored === held) return held;
    const name = pushKeyFile(environment);
    if (held?.connection) this.#retire(held.connection);
    this.#loaded.delete(environment);
    this.#platform.deleteKey(name);
    if (!stored) return undefined;
    const loaded = { ...stored, sign: relaySigner(this.#platform, stored.key.pem, name) };
    this.#loaded.set(environment, loaded);
    return loaded;
  }

  #token(loaded: Loaded): string {
    const now = this.#now();
    // Either way round: a clock set back would keep a token dated in the future.
    if (!loaded.token || Math.abs(now - loaded.token.at) > TOKEN_MS) {
      const { keyId, teamId } = loaded.key;
      const claims = { iss: teamId, iat: Math.floor(now / 1000) };
      loaded.token = {
        value: es256Jwt({ alg: "ES256", kid: keyId }, claims, loaded.sign),
        at: now,
      };
    }
    return loaded.token.value;
  }

  /** The connection the next ring goes on, kept from one to the next as Apple asks. */
  #connection(loaded: Loaded, environment: PushEnvironment): Connection {
    const held = loaded.connection;
    if (held && !held.retired && !held.session.closed && !held.session.destroyed) return held;
    // One stream until the service says more: Apple takes one before the first valid token.
    const session = connect((this.#d.origins ?? APNS_ORIGINS)[environment], {
      peerMaxConcurrentStreams: 1,
    });
    const opened = new Promise<string | undefined>((resolve) => {
      // One that failed or was told to go away is `closed` or `destroyed`, and the next ring opens
      // another; a call that waits for it hears why here, one on it from its stream.
      session.on("error", (error) => resolve(errorFields(error)));
      session.on("close", () => {
        this.#sessions.delete(session);
        resolve("no answer");
      });
      this.#sessions.set(session, resolve);
      // A connection dropped on the way, with no word, is found by TCP and not by a ring that is lost on it.
      // The socket of the event: `session.socket` refuses to be touched.
      session.once("connect", (_session, socket) => {
        socket.setKeepAlive(true, KEEPALIVE_IDLE_MS, KEEPALIVE_INTERVAL_MS, KEEPALIVE_COUNT);
        resolve(undefined);
      });
    });
    loaded.connection = { session, opened, calls: 0, retired: false };
    return loaded.connection;
  }

  /**
   * Gives `connection` to no further ring and closes it once its last call has ended: a close before
   * that fails the calls not yet sent, which still have their time.
   */
  #retire(connection: Connection): void {
    connection.retired = true;
    if (connection.calls > 0) return;
    const { session } = connection;
    // A close waits for the peer, which one that never opened may not be there to give.
    if (session.connecting) session.destroy();
    else session.close();
  }

  #post(loaded: Loaded, ring: Ring): Promise<Answered> {
    return new Promise((resolve) => {
      let status: number | undefined;
      let body = "";
      let timer: NodeJS.Timeout | undefined;
      let connection: Connection | undefined;
      let ended = false;
      // The first of the answer, the error, the close and the time limit is the call's end.
      const end = (failure: string) => {
        if (ended) return;
        ended = true;
        clearTimeout(timer);
        resolve({ status, body, failure });
        if (!connection) return;
        connection.calls--;
        if (connection.retired) this.#retire(connection);
      };
      try {
        // Made now, with the key this ring was checked against: one stored meanwhile takes its name.
        const headers = {
          ":method": "POST",
          ":path": `/3/device/${toHex(ring.token)}`,
          authorization: `bearer ${this.#token(loaded)}`,
          "apns-push-type": "alert",
          "apns-topic": ring.topic,
          "apns-priority": "10",
          "apns-expiration": String(Math.floor(ring.expiry / 1000)),
          "apns-collapse-id": toHex(ring.collapse),
          // Apple asks that these two stay out of the header table.
          [sensitiveHeaders]: [":path", "authorization"],
        };
        const taken = this.#connection(loaded, ring.environment);
        connection = taken;
        connection.calls++;
        let stream: ClientHttp2Stream | undefined;
        timer = setTimeout(() => {
          // A connection that did not answer in time is not trusted with the next ring.
          taken.retired = true;
          stream?.close(constants.NGHTTP2_CANCEL);
          end("timeout");
        }, this.#d.timeoutMs ?? APNS_TIMEOUT_MS);
        // Asked of a session still connecting, a request goes out when it opens, even one closed
        // meanwhile: so it is asked once connected, and never for a call that has ended.
        const ask = (failure?: string) => {
          if (ended) return;
          if (failure !== undefined) return end(failure);
          stream = taken.session.request(headers);
          stream.on("response", (answered) => {
            status = Number(answered[":status"]);
          });
          stream.setEncoding("utf8");
          stream.on("data", (chunk: string) => {
            if (body.length < BODY_MAX) body += chunk;
          });
          // A failed connection reaches its stream as a cancel: the cause says what failed.
          stream.on("error", (error) => end(errorFields(error.cause ?? error)));
          stream.on("close", () => end("no answer"));
          stream.end(payload(ring.envelope));
        };
        if (!taken.session.connecting) ask();
        else taken.opened.then(ask).catch((error) => end(errorFields(error)));
      } catch (error) {
        end(errorFields(error));
      }
    });
  }
}
