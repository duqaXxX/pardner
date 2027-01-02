/** A wait that can be cancelled: the search field's 250 ms wait takes it as a parameter, so that a test fires them by hand. */
export interface Clock {
  /** Runs `run` after `ms`; the returned function cancels it. */
  after(ms: number, run: () => void): () => void;
}

export const realClock: Clock = {
  after(ms, run) {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  },
};
