/**
 * A signal to a whole process group: the one a child spawned `detached` leads, so that what the child
 * started gets it too. It imports nothing and stands in `src/` because the bot's build takes `src/`
 * alone, and the release scripts use it as well.
 */
export function signalGroup(
  child: { readonly pid?: number | undefined },
  how: NodeJS.Signals,
): void {
  if (child.pid === undefined) return;
  try {
    process.kill(-child.pid, how);
  } catch {
    // The group has ended already.
  }
}
