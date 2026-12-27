/**
 * The one queue of tasks that run one after another. It imports nothing and stands in `src/`
 * because the bot's build takes `src/` alone, so the bot, the link and the app can all import it.
 * A holder that keeps its place across a block, or a wait a signal can end, takes the core's `Mutex`.
 */

/**
 * Runs tasks one at a time, in the order asked; each promise is its own task's outcome, and a task that fails stops none after it.
 * A task that asks its own queue and waits for the answer never ends. A caller that drops the
 * promise hears nothing of its failure.
 */
export function serial(): <T>(task: () => Promise<T>) => Promise<T> {
  let turns: Promise<void> = Promise.resolve();
  return (task) => {
    const turn = turns.then(() => task());
    // It keeps no result: neither the next task nor the memory of an idle queue holds one.
    turns = turn.then(
      () => {},
      () => {},
    );
    return turn;
  };
}

/** Keeps `work` in `under` while it runs, so that a wait can reach it; answers it, failure included. */
export function tracked(under: Set<Promise<void>>, work: Promise<void>): Promise<void> {
  const running: Promise<void> = work.finally(() => under.delete(running));
  under.add(running);
  return running;
}
