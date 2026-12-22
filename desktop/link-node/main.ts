/**
 * The link's process (P1 design 2.1), forked by the main process as a utility process: the link of
 * `app/link/` over this Mac (`host.ts`). Its one channel is `process.parentPort`, which carries the
 * messages of `app/link-wire.ts` as objects, copied by Electron's structured clone.
 */
import type { LinkPort } from "../../app/link/host.ts";
import { serveLink } from "../../app/link/main.ts";
import { nodeServices } from "./host.ts";

/** What the link needs of Electron's `process.parentPort`, the one thing of Electron it has. */
export interface ParentPort {
  on(event: "message", listener: (event: { data: unknown }) => void): unknown;
  postMessage(message: unknown): void;
}

/** The parent's port as the link's: each message goes on as it is, nothing written again. */
export function nodeLinkPort(parent: ParentPort): LinkPort {
  return {
    listen(receive) {
      parent.on("message", ({ data }) => receive(data));
    },
    post: (message) => parent.postMessage(message),
  };
}

const parent = (process as { parentPort?: ParentPort }).parentPort;
if (parent) serveLink({ ...nodeServices(), port: nodeLinkPort(parent) });
