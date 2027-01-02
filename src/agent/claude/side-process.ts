/**
 * The life of a process the back end starts for itself, a report's or a probe's: one time limit
 * covers its start and the work, and it is closed whatever the outcome, one whose start never
 * answered and one that comes after the run ended included.
 */
import type { Clock } from "../../clock.ts";
import type { ClaudeSession } from "./session.ts";

interface Run {
  readonly what: string;
  /** Aborted by `close`. */
  readonly closed: AbortController;
  /** The run's process, once there is one. */
  session?: ClaudeSession;
}

export interface RunOptions {
  /** Names the run in its errors. */
  readonly what: string;
  /** Milliseconds the run may take, start included. */
  readonly timeout: number;
  /** The caller gives the run up. */
  readonly signal?: AbortSignal | undefined;
}

export class SideProcesses {
  readonly #clock: Clock;
  readonly #runs = new Set<Run>();
  #stopped = false;

  constructor(clock: Clock) {
    this.#clock = clock;
  }

  /**
   * What `work` gives on the process `open` makes, once it answered its start; `open` does not
   * wait for that answer. Rejects when the time runs out (a `TimeoutError`), when `signal` aborts
   * (with its reason), and on `close` or `stop`. The signal `work` gets aborts when the run ends.
   */
  async run<T>(
    { what, timeout, signal }: RunOptions,
    open: () => ClaudeSession | Promise<ClaudeSession>,
    work: (session: ClaudeSession, ended: AbortSignal) => Promise<T>,
  ): Promise<T> {
    if (this.#stopped) throw new Error(`${what} is stopped`);
    signal?.throwIfAborted();
    const run: Run = { what, closed: new AbortController() };
    const done = new AbortController();
    const ended = AbortSignal.any([done.signal, run.closed.signal, ...(signal ? [signal] : [])]);
    // Rejects when the time runs out or the run is ended from outside; the race holds it from the
    // start.
    const expiry = new Promise<never>((_, reject) => {
      this.#clock.sleep(timeout / 1000, ended).then(
        () => reject(new DOMException(`${what} had no answer in time`, "TimeoutError")),
        (error: unknown) => reject(error),
      );
    });
    const answer = async () => {
      const session = await open();
      // One that comes after the run ended is closed as it arrives.
      if (ended.aborted) {
        await session.close();
        throw ended.reason;
      }
      run.session = session;
      await session.ready();
      return work(session, ended);
    };
    this.#runs.add(run);
    try {
      return await Promise.race([answer(), expiry]);
    } finally {
      done.abort();
      this.#runs.delete(run);
      await run.session?.close();
    }
  }

  /** Every run in flight fails and its process is closed; a later run starts as before. */
  async close(why = "was closed"): Promise<void> {
    await Promise.all(
      [...this.#runs].map((run) => {
        run.closed.abort(new Error(`${run.what} ${why}`));
        return run.session?.close();
      }),
    );
  }

  /** The last close: as `close`, and no run starts another process. */
  async stop(): Promise<void> {
    this.#stopped = true;
    await this.close("is stopped");
  }
}
