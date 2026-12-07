import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { app } from "electron";

/**
 * Stays up until a second instance starts: the one holding the single instance lock. A file in the
 * data folder tells the test the listener is attached, since an event before it would be lost.
 */
export default async function () {
  return new Promise((resolve) => {
    app.once("second-instance", () => resolve({ secondInstance: true }));
    writeFileSync(join(app.getPath("userData"), "hold-ready"), "");
    setTimeout(() => resolve({ secondInstance: false }), 25_000);
  });
}
