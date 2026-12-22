import { useSyncExternalStore } from "react";

// A page hears no change of the day or of the time zone: both are read each minute and when the window is seen again.
const today = () =>
  `${new Date().toDateString()} ${new Intl.DateTimeFormat().resolvedOptions().timeZone}`;

function watchToday(read: () => void) {
  const timer = setInterval(read, 60_000);
  document.addEventListener("visibilitychange", read);
  window.addEventListener("focus", read);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", read);
    window.removeEventListener("focus", read);
  };
}

/** The day and the time zone as one string, which changes when either does. */
export const useToday = (): string => useSyncExternalStore(watchToday, today);
