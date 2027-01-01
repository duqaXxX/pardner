/**
 * A typed `/open <path>`: the file is read from the folder of the thread's own session, never the
 * channel's, and a thread that holds no session is answered as a top-level `/open` is. What the
 * rule lets through is read in `open-file.test.ts`; the last block is the order of two prompts
 * sent while a repository is being looked up.
 */
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import * as texts from "../../../src/core/texts.ts";
import { AsyncEvent } from "../../support/fake-clock.ts";
import { MessagesWorld, WithFolderTrust } from "./messages-world.ts";

/** Each file the chat was handed: the thread it was shared into and what it holds. */
function shared(world: MessagesWorld) {
  return world.chat.shared().map((file) => [file.ref, file.content]);
}

test("/open resolves in the folder of the thread's own session, not the channel's", async (t) => {
  // The channel was bound to another folder after the thread began.
  const world = await MessagesWorld.make(t, { files: true });
  const ref = await world.opened();
  const elsewhere = join(world.folder, "elsewhere");
  mkdirSync(elsewhere);
  writeFileSync(join(world.folder, "only_here.py"), "here");
  writeFileSync(join(elsewhere, "only_there.py"), "there");
  world.state.bind(world.channel, realpathSync(elsewhere));
  await world.says("/open only_here.py", ref.thread);
  await world.settle();
  assert.deepEqual(shared(world), [[ref, "here"]]);
  // The control: a thread begun after the bind is in the channel's new folder.
  const later = await world.opened("later");
  await world.says("/open only_there.py", later.thread);
  await world.settle();
  assert.deepEqual(shared(world).at(-1), [later, "there"]);
});

test("/open outside a session's thread is answered as the top level is, whatever its words", async (t) => {
  const world = await MessagesWorld.make(t, { files: true });
  writeFileSync(join(world.folder, "notes.md"), "the notes");
  await world.says("/open");
  const outside = world.chat.openThread(world.channel);
  await world.says("/open notes.md", outside.thread);
  // Both answers stand in the channel: a thread that holds no session has no place for one.
  assert.deepEqual(
    world.inChannel().filter((text) => text === texts.OPEN_TOP_LEVEL),
    [texts.OPEN_TOP_LEVEL, texts.OPEN_TOP_LEVEL],
  );
  assert.deepEqual(shared(world), []);
  // The control: the same words in a session's thread share the file.
  const ref = await world.opened();
  await world.says("/open notes.md", ref.thread);
  await world.settle();
  assert.deepEqual(shared(world), [[ref, "the notes"]]);
});

test("a file asked with `/open` is shared for the word's own message", async (t) => {
  const world = await MessagesWorld.make(t, { files: true });
  const ref = await world.opened();
  writeFileSync(join(world.folder, "notes.md"), "the notes");
  const sent = await world.says("/open notes.md", ref.thread);
  await world.settle();
  assert.equal(world.chat.shared().at(-1)?.prompt, sent.id);
});

test("two replies sent while a repository lookup is slow reach the agent in the order they were sent", async (t) => {
  // Nothing waits on a repository when a prompt arrives: a slow lookup (a cold cache, a slow git)
  // must not hold a prompt, or let a later one overtake it.
  const slow = new AsyncEvent();
  const agent = new WithFolderTrust();
  const real = agent.trustedRepository;
  let armed = false;
  let held = 0;
  agent.trustedRepository = async (folder) => {
    if (armed && held === 0) {
      held += 1;
      await slow.wait();
    }
    return real(folder);
  };
  const world = await MessagesWorld.make(t, { agent });
  // Armed after the opening turn, whose own turn-end message would otherwise use the slow lookup up.
  const ref = await world.opened("start");
  armed = true;
  const one = world.says("first", ref.thread);
  const two = world.says("second", ref.thread);
  await world.settle();
  slow.set();
  await Promise.all([one, two]);
  assert.deepEqual((await world.prompts()).slice(-2), ["first", "second"]);
  assert.equal(held, 1, "the control: a lookup was held while the replies arrived");
});
