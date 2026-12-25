import type { Running } from "../../../../desktop/main/app.ts";
import { createWindows } from "../../../../desktop/main/windows.ts";
import { newWindows, watchStub } from "../app-windows.ts";
import { CONTENT } from "../contents.ts";
import { pageOf } from "../thread-views.ts";

/**
 * The order in which the end of a pairing tells each window's end, with a thread's window opened between two others: windows of their
 * own, whose `ended` is recorded, named by what each shows.
 */
export default async function ({ router }: Running) {
  const names = new Map<number, string>();
  const ended: string[] = [];
  const windows = createWindows({
    hidden: true,
    router,
    secureInput: () => {},
    watch: watchStub((id) => void ended.push(names.get(id) ?? "another")),
  });
  windows.phase({ is: "paired" });
  for (const kind of ["reply", "thread", "table"] as const) {
    const since = newWindows();
    await windows.open(CONTENT[kind] as (typeof CONTENT)[string]);
    const [made] = since();
    if (made === undefined) return { error: `no ${kind} window` };
    names.set(pageOf(made).id, kind);
  }
  const before = [...ended];
  windows.phase({ is: "removed" });
  return { before, ended: [...ended] };
}
