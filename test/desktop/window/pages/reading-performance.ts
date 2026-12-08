// The 10,000 messages of one channel, newest first in 40 older pages, folded in a real page of the app (reading plan, 4). The bench calls
// `rebuilds` and reads the milliseconds of each page after the first, once for each of `runs` runs.
import { emptyReading, takeViews } from "../../../../desktop/pages/shared/reading/reading.ts";
import { olderPages } from "../../reading/performance-corpus.ts";

declare global {
  var rebuilds: (runs: number) => { times: number[][]; messages: number };
}

globalThis.rebuilds = (runs) => {
  const pages = olderPages();
  let messages = 0;
  const times = Array.from({ length: runs }, () => {
    let state = emptyReading();
    const taken = pages.map((page) => {
      const start = performance.now();
      state = takeViews(state, page);
      return performance.now() - start;
    });
    messages = [...state.channels.values()][0]?.messages.length ?? 0;
    return taken.slice(1);
  });
  return { times, messages };
};
document.documentElement.dataset.ready = "true";
