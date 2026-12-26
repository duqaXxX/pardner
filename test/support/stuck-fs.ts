import fsPromises from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import type { TestContext } from "node:test";

/** Makes `method` block on every call `matches` picks until the test ends; answers how often one did. */
export function stuck(
  t: TestContext,
  method: "lstat" | "stat",
  matches: (path: string, bigint: boolean) => boolean,
): () => number {
  const real = fsPromises[method] as (...args: unknown[]) => Promise<unknown>;
  const waiting: (() => void)[] = [];
  let looks = 0;
  const mocked = t.mock.method(fsPromises, method, (async (...args: unknown[]) => {
    const options = args[1] as { bigint?: boolean } | undefined;
    if (matches(String(args[0]), options?.bigint === true)) {
      looks += 1;
      await new Promise<void>((resolve) => waiting.push(resolve));
    }
    return real(...args);
  }) as never);
  syncBuiltinESMExports();
  t.after(() => {
    mocked.mock.restore();
    syncBuiltinESMExports();
    for (const wake of waiting.splice(0)) wake();
  });
  return () => looks;
}
