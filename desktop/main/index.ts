// The app's entry. A development run starts it as TypeScript (Node 24's type stripping); the pack compiles it with `tsc`.
import { app } from "electron";
import { start } from "./app.ts";

// A start that fails leaves no window and holds the single-instance lock: exit, so that a relaunch can run.
start().catch((error: unknown) => {
  console.error(
    `pardner: the app did not start: ${error instanceof Error ? error.message : error}`,
  );
  app.exit(1);
});
