/**
 * A stand-in for Apple's push service and the keys of a test (push design 7): an HTTP/2 server on a
 * local port, without TLS, that records what it was sent and answers as a test says. Every key is
 * made here; no test reads a real one and none connects outside this machine.
 */
import assert from "node:assert/strict";
import { generateKeyPairSync, type KeyObject, randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import {
  createServer,
  type IncomingHttpHeaders,
  type ServerHttp2Session,
  type ServerHttp2Stream,
} from "node:http2";
import {
  type AddressInfo,
  connect as dial,
  type Socket,
  createServer as tcpServer,
} from "node:net";
import { join } from "node:path";
import { after } from "node:test";
import type { Frame } from "../../src/protocol/frames.ts";
import type { PushEnvironment } from "../../src/protocol/push.ts";
import { storePushKey } from "../../src/relay/push-keys.ts";
import { tempDirSync } from "../support/temp.ts";
import { tick } from "../support/tick.ts";

export const TOPIC = "com.example.app";
export const TEAM_ID = "TEAM123456";
export const KEY_ID = "KEY1234567";

export type Ring = Extract<Frame, { type: "ring" }>;

export interface Asked {
  headers: IncomingHttpHeaders;
  body: string;
  /** Which connection it came on, from 1. */
  connection: number;
}

/** What the server does with a request: answer, with Apple's `reason` when it refuses, or say nothing. */
export type Answer = { status: number; reason?: string; body?: string } | "hold";

export async function fakeApns(options: { maxStreams?: number } = {}) {
  const asked: Asked[] = [];
  /** The path of every request whose headers came, finished or not. */
  const arrived: unknown[] = [];
  const connections: ServerHttp2Session[] = [];
  const sockets = new Set<Socket>();
  let closed = 0;
  let ended = 0;
  let answer: (request: Asked) => Answer = () => ({ status: 200 });
  const server = createServer(
    options.maxStreams === undefined
      ? {}
      : { settings: { maxConcurrentStreams: options.maxStreams } },
  );
  server.on("connection", (socket: Socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  server.on("session", (session) => {
    connections.push(session);
    session.on("error", () => {});
    session.once("close", () => closed++);
  });
  server.on("stream", (stream: ServerHttp2Stream, headers) => {
    stream.on("error", () => {});
    stream.once("close", () => ended++);
    arrived.push(headers[":path"]);
    const connection = connections.indexOf(stream.session as ServerHttp2Session) + 1;
    let body = "";
    stream.setEncoding("utf8");
    stream.on("data", (chunk) => (body += chunk));
    stream.on("end", () => {
      const request = { headers, body, connection };
      asked.push(request);
      const given = answer(request);
      if (given === "hold") return;
      stream.respond({ ":status": given.status });
      stream.end(
        given.body ?? (given.reason ? JSON.stringify({ reason: given.reason }) : undefined),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const stop = () => {
    for (const socket of sockets) socket.destroy();
    server.close();
  };
  after(stop);
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    asked,
    arrived,
    connections,
    /** The connections that have ended. */
    closed: () => closed,
    /** The streams the service has dropped. */
    ended: () => ended,
    answers: (next: (request: Asked) => Answer) => {
      answer = next;
    },
    stop,
  };
}

// HTTP/2's frame: 9 bytes of header, then as many as the first three say; the type is the fourth.
const FRAME_HEADER = 9;
const RST_STREAM = 3;
const PREFACE = 24;

/**
 * A front for `service` that passes on what follows a reset only once the service has dropped that
 * stream. A Node server that reads a reset and the next request together still counts the reset stream
 * and refuses the request (`Http2Session::CanAddStream`), where HTTP/2 has the reset close it at once.
 */
export async function resetsReadApart(service: { origin: string; ended: () => number }) {
  const sockets: Socket[] = [];
  const front = tcpServer((client) => {
    const server = dial(Number(new URL(service.origin).port), "127.0.0.1");
    sockets.push(client, server);
    server.on("error", () => {}).pipe(client);
    let read = Buffer.alloc(0);
    let preface = PREFACE;
    let written = Promise.resolve();
    client
      .on("error", () => {})
      .on("end", () => void written.then(() => server.end()))
      .on("data", (chunk: Buffer) => {
        read = Buffer.concat([read, chunk]);
        for (;;) {
          const length =
            preface || (read.length < FRAME_HEADER ? 0 : FRAME_HEADER + read.readUIntBE(0, 3));
          if (length === 0 || read.length < length) return;
          const piece = read.subarray(0, length);
          read = read.subarray(length);
          const reset = !preface && piece[3] === RST_STREAM;
          preface = 0;
          written = written.then(async () => {
            const before = service.ended();
            server.write(piece);
            while (reset && service.ended() === before && !server.destroyed) await tick();
          });
        }
      });
  });
  await new Promise<void>((resolve) => front.listen(0, "127.0.0.1", resolve));
  after(() => {
    for (const socket of sockets) socket.destroy();
    front.close();
  });
  return `http://127.0.0.1:${(front.address() as AddressInfo).port}`;
}

/** An APNs key of the test's own, in a file of `folder`, and its public half. */
export function keyFile(folder: string, name = "apns-key.pem") {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const path = join(folder, name);
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }) as string;
  writeFileSync(path, pem, { mode: 0o600 });
  return { path, pem, publicKey };
}

/** Stores a fresh key for `environment` in the relay folder `dir`; returns its public half and PEM. */
export function addKey(
  dir: string,
  environment: PushEnvironment,
  given: { keyId?: string; topic?: string } = {},
): { publicKey: KeyObject; pem: string } {
  const key = keyFile(tempDirSync("pardner-test-relay-"));
  storePushKey(dir, {
    environment,
    keyFile: key.path,
    keyId: given.keyId ?? KEY_ID,
    teamId: TEAM_ID,
    topic: given.topic ?? TOPIC,
  });
  return key;
}

export function ringFrame(over: Partial<Ring> = {}): Ring {
  return {
    type: "ring",
    request: 1,
    token: randomBytes(32),
    environment: "sandbox",
    topic: TOPIC,
    collapse: randomBytes(32),
    expiry: 1_800_000_000_123,
    envelope: randomBytes(600),
    ...over,
  };
}

/** A provider token's parts. */
export function decoded(authorization: unknown) {
  const [scheme, token = ""] = String(authorization).split(" ");
  assert.equal(scheme, "bearer");
  const [header = "", claims = "", signature = ""] = token.split(".");
  const json = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
  return {
    token,
    header: json(header),
    claims: json(claims),
    signed: Buffer.from(`${header}.${claims}`),
    signature: Buffer.from(signature, "base64url"),
  };
}
