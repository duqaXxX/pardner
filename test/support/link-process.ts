/** A process of the link played by hand: what is posted to it is kept, and a test says what it says and when it ends. */
import { EventEmitter } from "node:events";
import type { ToLink } from "../../app/link-wire.ts";

/** One process of the link: what was posted to it, and how often it was killed. */
export class FakeProcess extends EventEmitter {
  readonly posted: ToLink[] = [];
  kills = 0;
  /** Whether what is posted is kept: not where a test asks what the client itself holds. */
  keeps = true;
  postMessage(message: ToLink): void {
    if (this.keeps) this.posted.push(message);
  }
  kill(): boolean {
    this.kills++;
    return true;
  }
  say(message: unknown): void {
    this.emit("message", message);
  }
  exit(): void {
    this.emit("exit", 1);
  }
  calls() {
    return this.posted.filter((message) => message.is === "call");
  }
}
