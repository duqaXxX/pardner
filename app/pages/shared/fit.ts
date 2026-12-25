/** The window that takes its page's height. */
import { type RefObject, useLayoutEffect, useRef } from "react";
import { FIT, type HostApi } from "../../host-interface.ts";

/**
 * Asks `host` for the sum of the heights of `parts`, those drawn at the first layout, within `FIT` and `most()`, at each change of
 * their size. A height is never sent twice: the observer hears a change of width too, and the same height sent again would undo the
 * one a person gave the window. Nothing is observed for a frame with no `fitWindow`, as a screen of the phone.
 */
export function useWindowFit(
  host: Partial<Pick<HostApi, "fitWindow">>,
  parts: readonly RefObject<Element | null>[],
  { most }: { most?: (() => number) | undefined } = {},
): void {
  // `parts` and `most` are new at each render of their caller, and the last height must outlive the effect.
  const latest = useRef({ parts, most });
  useLayoutEffect(() => {
    latest.current = { parts, most };
  });
  const sent = useRef<number>(undefined);
  useLayoutEffect(() => {
    const fit = host.fitWindow;
    if (fit === undefined) return;
    const drawn = latest.current.parts.flatMap(({ current }) => current ?? []);
    const observer = new ResizeObserver(() => {
      const whole = Math.ceil(
        drawn.reduce((sum, part) => sum + part.getBoundingClientRect().height, 0),
      );
      const height = Math.max(
        FIT.least,
        Math.min(FIT.most, latest.current.most?.() ?? FIT.most, whole),
      );
      if (height === sent.current) return;
      sent.current = height;
      // A window the system no longer has takes no size.
      void fit({ height }).catch(() => {});
    });
    for (const part of drawn) observer.observe(part);
    return () => observer.disconnect();
  }, [host]);
}
