/** The time as a view counts it: `Date.now()`, again each `interval` milliseconds while the view is mounted, and no timer after. */
import { useEffect, useState } from "react";

/** The time now, read again each `interval` milliseconds. */
export function useClock(interval: number): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), interval);
    return () => clearInterval(timer);
  }, [interval]);
  return now;
}
