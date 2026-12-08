// What a page of the sidebar contract's window case offers the test: a source behind the probe list, driven by the contract's changes. The test
// calls `holdMany` to hold 1,000 channels and 64 sections, then `deliver` for deliveries that change no count and `setWaiting` for one that
// does, and reads `renders`, the number of times a row's function ran since `forget`. Each resolves once the source has taken its changes, before
// React may have drawn them: the test waits for what it reads.
import type {
  SidebarSnapshot,
  SidebarSource,
} from "../../../../desktop/pages/shared/reading/sidebar-types.ts";
import { fill, type Harness, LARGE } from "../../reading/sidebar-changes.ts";
import { mountProbe, rendered } from "./sidebar-probe.tsx";

declare global {
  var holdMany: () => Promise<void>;
  var deliver: (times: number) => Promise<void>;
  var setWaiting: (channel: string, waiting: number) => Promise<void>;
  var renders: () => { total: number; rows: number };
  var forget: () => void;
}

// The source is a class, as one may be: its methods read `this`, so a probe that detaches them fails the page.
class ClassSource implements SidebarSource {
  readonly inner: SidebarSource;
  constructor(inner: SidebarSource) {
    this.inner = inner;
  }
  get(): SidebarSnapshot {
    return this.inner.get();
  }
  subscribe(listener: () => void): () => void {
    return this.inner.subscribe(listener);
  }
}

/** Draws the probe list of the harness's source and offers the test its changes. */
export function drive(harness: Harness): void {
  mountProbe(new ClassSource(harness.source), document.getElementById("root") as HTMLElement);
  globalThis.holdMany = async () => {
    for (const change of fill(LARGE.channels, LARGE.sections)) await harness.apply(change);
  };
  globalThis.deliver = async (times) => {
    for (let i = 0; i < times; i++) await harness.apply({ is: "nothing" });
  };
  globalThis.setWaiting = async (channel, waiting) => {
    await harness.apply({ is: "waiting", channel, count: waiting });
  };
  globalThis.renders = () => ({
    total: [...rendered.values()].reduce((sum, n) => sum + n, 0),
    rows: document.querySelectorAll("li").length,
  });
  globalThis.forget = () => rendered.clear();
  document.documentElement.dataset.ready = "true";
}
