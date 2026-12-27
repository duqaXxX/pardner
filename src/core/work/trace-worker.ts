/**
 * The reader of the threads' sockets, on a thread of its own: git writes its events with a blocking
 * write and no time limit, so a reader that is alive and does not read stops git (code host design
 * of 2026-12-24, 5.1). Nothing here waits for the main thread, and nothing of an event is kept but
 * what `ProcessStream` tells.
 */
import { rmSync } from "node:fs";
import { connect, createServer, type Server } from "node:net";
import { parentPort } from "node:worker_threads";
import { errorName } from "../../values.ts";
import { type FromWorker, ProcessStream, type ToWorker } from "./trace-events.ts";

/** The first line of a connection of the reader's own, which marks what came before it as read. */
const MARKER = "pardner-sync ";

const post = (message: FromWorker): void => parentPort?.postMessage(message);
const servers = new Map<string, { readonly server: Server; readonly path: string }>();
/** The marks still to arrive, by their line. */
const awaited = new Map<string, () => void>();

function listen(id: string, path: string): void {
  servers.get(id)?.server.close();
  servers.delete(id);
  const server = createServer((socket) => {
    const stream = new ProcessStream();
    let first = true;
    const tell = (process: ReturnType<ProcessStream["read"]>) => {
      if (process !== null) post({ type: "process", id, process });
    };
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      if (first && chunk.startsWith(MARKER)) {
        // The line comes from a socket: only a function kept for that very line is called.
        const done = awaited.get(chunk.trimEnd());
        if (typeof done === "function") done();
        return;
      }
      first = false;
      tell(stream.read(chunk));
    });
    socket.on("close", () => tell(stream.closed(Date.now())));
    socket.on("error", () => {});
  });
  const failed = (error: unknown) => post({ type: "failed", id, code: errorName(error) });
  server.on("error", failed);
  try {
    // A file left by a reader that failed, or put where a socket was.
    rmSync(path, { force: true });
  } catch (error) {
    // A folder stands there: this thread alone goes unmarked.
    failed(error);
    return;
  }
  server.listen(path, () => {
    servers.set(id, { server, path });
    post({ type: "listening", id });
  });
}

/** Resolves once every socket has accepted what was connected to it before this call. */
async function sync(token: string): Promise<void> {
  await Promise.all(
    [...servers.values()].map(
      ({ path }, at) =>
        new Promise<void>((resolve) => {
          const line = `${MARKER}${token} ${at}`;
          const client = connect(path);
          const done = () => {
            awaited.delete(line);
            client.destroy();
            resolve();
          };
          awaited.set(line, done);
          client.on("error", done);
          client.end(`${line}\n`);
        }),
    ),
  );
  // What those connections hold is read in the turns that follow.
  for (let turn = 0; turn < 2; turn += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  post({ type: "synced", token });
}

parentPort?.on("message", (message: ToWorker) => {
  if (message.type === "listen") listen(message.id, message.path);
  else void sync(message.token);
});
