/** When the tables are measured (`table-measure.ts`): the passes scheduled for what asks, with no DOM, so that Node tests it. */

/** Runs a pass later: as a microtask, or on the next frame. */
type Later = (pass: () => void) => void;

/**
 * Gathers what asks and runs it in one pass at the time it asked for, one pass scheduled for each time: a pass that
 * waits for a frame does not hold back one asked as a microtask, which what is drawn now needs before its first paint.
 * The first pass to run takes all that asked.
 */
export function passes<T>(run: (asked: T[]) => void) {
  const asked = new Set<T>();
  const due = new Set<Later>();
  return {
    ask(item: T, later: Later): void {
      asked.add(item);
      if (due.has(later)) return;
      due.add(later);
      later(() => {
        due.delete(later);
        const all = [...asked];
        asked.clear();
        if (all.length > 0) run(all);
      });
    },
    drop(item: T): void {
      asked.delete(item);
    },
  };
}
