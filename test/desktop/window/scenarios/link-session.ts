/**
 * The link's process as the running app holds it: a page's calls answered, a message sent through
 * it, the process killed and forked again, the machine woken, and the stop at the app's quit. What
 * the main process forks the second process with is read off the fork itself, wrapped here, and a
 * probe forked with those same options says what such a process has.
 */
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { app, powerMonitor, type UtilityProcess, utilityProcess } from "electron";
import type { Running } from "../../../../desktop/main/app.ts";
import { waitFor } from "../wait.ts";

interface Fork {
  path: string;
  options: unknown;
  posted: unknown[];
  child: UtilityProcess;
}

export default async function (running: Running, params: { marker: string; stopped: string }) {
  let stdout = "";
  let stderr = "";
  const collect = (child: UtilityProcess) => {
    child.stdout?.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr?.on("data", (chunk) => {
      stderr += chunk;
    });
  };
  const first = running.linkProcess();
  if (!first) throw new Error("the app forked no link");
  collect(first);

  const forks: Fork[] = [];
  const fork = utilityProcess.fork.bind(utilityProcess);
  utilityProcess.fork = (path, args, options) => {
    const child = fork(path, args, options);
    const posted: unknown[] = [];
    const post = child.postMessage.bind(child);
    child.postMessage = (message: unknown) => {
      posted.push(message);
      post(message);
    };
    collect(child);
    forks.push({ path, options, posted, child });
    return child;
  };

  const page = <T>(script: string) =>
    running.window.webContents.executeJavaScript(script) as Promise<T>;
  await page(`
    window.heard = [];
    host.onReading((event) => heard.push("reading " + event.is));
    host.onChannels(() => heard.push("channels"));
    host.onPhase((phase) => heard.push("phase " + phase.is + " " + (phase.advice ?? "")));
    0`);
  const sync = () => page<string>(`host.sync().then(() => "synced", (error) => String(error))`);
  const send = () =>
    page<string>(`(() => {
      const marker = ${JSON.stringify(params.marker)};
      const files = [{ bytes: new TextEncoder().encode(marker), type: "image/png", name: "a.png" }];
      const message = { is: "text", channel: "ab".repeat(32), text: marker, files };
      return host.send({ message }).then(JSON.stringify, (error) => String(error));
    })()`);

  // A variable of the main process that the link must not get, whatever started the test.
  process.env.PARDNER_MAIN_ONLY = "1";
  const before = { sync: await sync(), send: await send() };
  const names = app.getAppMetrics().map((metric) => metric.name ?? "");
  const stores = ["keys", "pairing"].map((name) => existsSync(join(app.getPath("userData"), name)));
  process.kill(first.pid as number, "SIGKILL");
  await waitFor("a second link", () => forks.length === 1);
  const after = { sync: await sync(), send: await send() };
  // A prompt as a page sends it, with the question before writing beside another thread left on and then turned off.
  const prompt = () =>
    page<string>(`(() => {
      const message = { is: "prompt", channel: "ab".repeat(32), bot: "cd".repeat(32), text: "go", files: [] };
      return host.send({ message }).then(JSON.stringify, (error) => String(error));
    })()`);
  await prompt();
  await page(`host.setPrefs({ askBeside: false }).then(() => 0)`);
  await prompt();
  // The composer's own send, which the main process makes: a draft of a channel nothing was written in.
  await page(`(() => {
    const channel = "ef".repeat(32);
    const message = { is: "prompt", channel, bot: "cd".repeat(32), text: "go" };
    const place = { channel };
    return host.draft({ place }).then(({ generation }) => host.sendDraft({ place, generation, message, files: [] })).then(() => 0);
  })()`);
  powerMonitor.emit("resume");
  const heard = await page<string[]>("heard");

  const second = forks[0] as Fork;
  const probe = fork(
    join(import.meta.dirname, "..", "env-probe.ts"),
    [],
    second.options as Electron.ForkOptions,
  );
  const probed = await new Promise((resolve) => {
    probe.once("message", resolve);
    probe.once("exit", (code) => resolve({ exited: code }));
    probe.postMessage(0);
  });
  probe.kill();
  second.child.on("message", (message: { is?: string }) => {
    // The link's own answer to the stop the quit asks of it.
    if (message.is === "stopped")
      writeFileSync(params.stopped, JSON.stringify({ posted: second.posted.at(-1), stdout }));
  });
  return {
    before,
    after,
    names,
    stores,
    heard,
    fork: { path: second.path, options: second.options, posted: second.posted },
    probed,
    mainVariables: Object.keys(process.env),
    stdout,
    stderr,
  };
}
