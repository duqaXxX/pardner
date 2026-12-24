/** Every sentence the owner can read in the chat. English only; one place to review the wording. */
import type { AgentBackend } from "../agent/seam.ts";
import { ChatError, type ChatProvider } from "../chat/seam.ts";
import { errorName } from "../values.ts";
import { SETUP_SECTIONS, setupGuide } from "../version.ts";

/**
 * Fills a template's `{name}` fields: every template below keeps its `{name}` fields as written,
 * and a caller fills one with this. A field without a value throws.
 */
export function fill(template: string, values: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{([a-z_]+)\}/g, (_field, name: string) => {
    const value = values[name];
    if (value === undefined) throw new Error(`no value for the field {${name}}`);
    return String(value);
  });
}

/** The names a text takes from the agent and the chat the daemon runs with. */
export interface Names {
  /** The agent's name (`AgentBackend.name`). */
  readonly agent: string;
  /** Who writes the agent's replies (`AgentWords.author`). */
  readonly author: string;
  /** The command that opens the agent on the host (`AgentWords.command`). */
  readonly cli: string;
  /** The chat's name (`ChatProvider.name`). */
  readonly chat: string;
  /** Two of the agent's commands as the owner types them (`AgentWords.examples`). */
  readonly examples: string;
  /** The agent's commands that start a new session (`AgentWords.newSession`). */
  readonly newSession: readonly string[];
  /** The agent's command that logs in on the host (`AgentWords.login`); null when none. */
  readonly login: string | null;
  /** The agent's command that logs out on the host (`AgentWords.logout`); null when none. */
  readonly logout: string | null;
}

/**
 * A template that names the agent or the chat, with the fields `{agent}`, `{author}`, `{cli}`,
 * `{chat}`, `{examples}`, `{login}` and `{logout}`. It is no string, and it throws where one is
 * made of it: nothing can show it before `named` filled the names in.
 */
export class Named {
  readonly template: string;

  constructor(template: string) {
    this.template = template;
    Object.freeze(this);
  }

  toString(): never {
    throw new Error("a text that names the agent or the chat was shown before `named` filled it");
  }
}

function naming(template: string): Named {
  return new Named(template);
}

/**
 * `text` with the names filled in; its other `{name}` fields are left for `fill`. A text that
 * takes `{login}` or `{logout}` is never shown for an agent that has no such command: it throws.
 */
export function named(text: Named, names: Names): string {
  return text.template.replace(
    /\{(agent|author|cli|chat|examples|login|logout)\}/g,
    (_field, name: "agent" | "author" | "cli" | "chat" | "examples" | "login" | "logout") => {
      const value = names[name];
      if (value === null) throw new Error(`no name for the field {${name}}`);
      return value;
    },
  );
}

/** The names of an agent and a chat, as the two modules give them. */
export function namesOf(
  agent: Pick<AgentBackend, "name" | "words">,
  chat: Pick<ChatProvider, "name">,
): Names {
  return {
    agent: agent.name,
    author: agent.words.author,
    cli: agent.words.command,
    chat: chat.name,
    examples: agent.words.examples,
    newSession: agent.words.newSession,
    login: agent.words.login,
    logout: agent.words.logout,
  };
}

export const UNBOUND = naming(
  "This channel is not bound to a folder. Send `/bind` to choose one of the folders " +
    "{agent} trusts, or `/bind <folder>` with the folder's path relative to `{root}`, for " +
    "example `/bind my-project`. `/guide` explains how pardner works.",
);
// The same notice for an agent that keeps no record of trust: every folder under the root is offered.
export const UNBOUND_ANY =
  "This channel is not bound to a folder. Send `/bind` to choose one of the folders " +
  "under `{root}`, or `/bind <folder>` with the folder's path relative to `{root}`, for " +
  "example `/bind my-project`. `/guide` explains how pardner works.";
export const AUTH_FAILED = naming(
  "{agent} is not logged in on the host. On that machine, run `{cli}`, then `/{login}`. " +
    "The login is never done from {chat}.",
);
// The same for an agent with no command of its own that logs in.
export const AUTH_FAILED_NO_LOGIN = naming(
  "{agent} is not logged in on the host. Log in on that machine. " +
    "The login is never done from {chat}.",
);
export const LOGIN_ON_HOST = naming(
  "Log in on the host: on that machine, run `{cli}`, then `/{login}`. " +
    "The login is never done from {chat}.",
);
// `/name` for a command of the agent's terminal that a session from the chat does not offer
// (`AgentWords.notOffered`): answered by the daemon, so that no turn of the agent's is spent on it.
export const NOT_OFFERED = naming(
  "`/{command}` is a command of {agent} that a session started from {chat} does not offer.",
);
export const NOT_OFFERED_SEE = "What differs from the terminal: {link}";
export const LOGOUT_ON_HOST = naming(
  "Log out on the host: on that machine, run `{cli}`, then `/{logout}`. " +
    "It is never done from {chat}.",
);
export const DIRECTORY_MISSING =
  "The directory {directory} no longer exists. Restore it to keep using this thread, or, in " +
  "the channel, bind another folder with `/bind <path>` and send a new message to start a " +
  "session there.";
export const DIRECTORY_UNTRUSTED = naming(
  "{agent} has not been trusted in {directory}, so its hooks and settings would run " +
    "without asking. Open `{cli}` there in the terminal once and accept the trust dialog, then " +
    "send your message again.",
);
export const DIRECTORY_UNREADABLE =
  "macOS does not let pardner read {directory}. Grant access in System Settings, " +
  `Privacy & Security, Full Disk Access (see ${setupGuide(SETUP_SECTIONS.protectedFolders)}).`;
export const SESSION_GONE = naming(
  "This thread's session no longer exists: {agent} deleted it or cannot find it. Send a " +
    "new message in the channel to start one.",
);
// Names no cause: the daemon keeps no record of a thread whose entry it dropped, so it cannot
// tell a thread that never held a session from one whose session may still be resumable.
export const NOT_A_SESSION =
  "This thread holds no session. In the channel, send a new message to start one, or " +
  "`/resume` to continue an earlier one.";
export const OPEN_TOP_LEVEL =
  "Opening a file belongs to one session: send `/open` inside its thread.";
export const OPEN_NEEDS_PATH = "Send `/open` with the path of a file, as in `/open src/app.ts`.";
export const OPEN_NOT_OPENABLE =
  "{path} is not a file this session read, created or changed, or inside its folder.";
// Shown only by a chat that cannot share a file into a thread.
export const OPEN_UNAVAILABLE = naming("{chat} cannot show a file here, so `/open` does nothing.");
// The Files panel's refusals: a channel or thread the daemon keeps no record of, a folder gone, and a
// relay that did not take the list (`{error}` is the chat's reason).
export const PANEL_NO_FOLDER = "This channel has no folder.";
export const PANEL_FOLDER_GONE = "The folder is not there any more.";
// A panel request that came in a channel with another person in it: the bot serves panels in a
// channel of the owner's alone (the relay module checks it, before the core is asked).
export const PANEL_NOT_ALONE = "Panels are served only in a channel where you are the one member.";
// A card request the bot could not read or store (the relay module answers it, not the core).
export const CARD_REFUSED = "The bot did not save the picture, name or description.";
// A subagent's view with no record to show: gone, or written on another machine.
export const AGENT_NO_TRANSCRIPT = "The bot found no transcript for this agent.";
export const AGENT_ANSWER_REFUSED = "The agent's transcript could not be shared: {error}.";
export const AGENT_ANSWER_LOST =
  "The agent's transcript could not be sent: the bot lost its copy when it stopped.";
export const PANEL_LIST_REFUSED = "The list of files could not be shared: {error}.";
// The list whose copy the bot lost when it stopped, as `FILE_LOST` says for a file.
export const PANEL_LIST_LOST =
  "The list of files could not be sent: the bot lost its copy when it stopped.";
// The GitHub panel (`gh` on the bot's machine). The app names the bot where the sentences say "the bot's".
export const GITHUB_NO_GH = "gh is not installed on the bot's machine.";
// `{code}` is gh's exit code and `{line}` the first line of its stderr, never anything it printed on stdout.
export const GITHUB_SIGNED_OUT =
  "gh on the bot's machine is not signed in to GitHub (exit {code}): {line}";
export const GITHUB_NO_REMOTE = "This folder has no GitHub remote.";
// A folder in no repository holds its repositories in subfolders, and a request for a commit, an item or an issue names which.
export const GITHUB_NO_REPOSITORY_NAMED =
  "This folder's repositories are in its subfolders, and the request names none of them. Update the app, or refresh the GitHub panel.";
export const GITHUB_FOLDER_UNREAD =
  "Reading this folder's subfolders took too long, so pardner ran no git or gh. Try again.";
export const GITHUB_REPOSITORY_GONE =
  "That repository is not one of this folder's any more. Refresh the GitHub panel.";
// No trust verdict to act on: the agent has no record of trusted repositories, or none pardner can look up.
export const GITHUB_NO_TRUST_RECORD = naming(
  "pardner cannot tell which repositories {agent} trusts, so it runs no git or gh for it.",
);
export const GITHUB_TRUST_UNREAD =
  "pardner could not tell whether this repository is trusted, so it ran no git or gh in it. Try again.";
export const GITHUB_ORIGIN_UNREAD =
  "git could not read this repository's origin, or took too long. Try again.";
export const GITHUB_UNTRUSTED = naming(
  "{agent} has not trusted this repository yet, so pardner runs no git or gh in it. Open " +
    "`{cli}` in its folder in the terminal once and accept the trust dialog, then refresh.",
);
// One run of the panel that failed while the others answered: `{code}` and `{line}` as above.
export const GITHUB_RUN_FAILED = "gh failed (exit {code}): {line}";
export const GITHUB_RUN_TIMED_OUT = "gh did not answer in {seconds} seconds.";
export const GITHUB_RUN_UNREADABLE = "gh printed something that is not the list it was asked for.";
export const GITHUB_RUN_TOO_LARGE = "gh printed more than {size} MiB and was stopped.";
export const GITHUB_COMMITS_FAILED = "git could not read the commits, or took too long.";
export const GITHUB_NO_BRANCH = "The repository has no default branch to read the commits of.";
// A commit opened from the panel's list (git alone, never a remote): its three refusals and the two a relay's refusal or a restart leave.
export const COMMIT_NOT_A_COMMIT = "That is not a commit.";
export const COMMIT_NOT_FOUND = "git could not find this commit.";
export const COMMIT_UNREAD = "git could not read this commit, or took too long.";
export const COMMIT_ANSWER_REFUSED = "The commit could not be shared: {error}.";
export const COMMIT_ANSWER_LOST =
  "The commit could not be sent: the bot lost its copy when it stopped.";
// An issue or a pull request opened from the panel (gh, in the channel's repository).
export const GITHUB_ITEM_NOT_AN_ITEM = "That is not an issue or a pull request.";
export const GITHUB_ITEM_OTHER_KIND = "That number is a pull request, not an issue.";
export const GITHUB_ITEM_ANSWER_REFUSED = "The card could not be shared: {error}.";
export const GITHUB_ITEM_ANSWER_LOST =
  "The card could not be sent: the bot lost its copy when it stopped.";
export const GITHUB_LIST_REFUSED = "The GitHub lists could not be shared: {error}.";
export const GITHUB_LIST_LOST =
  "The GitHub lists could not be sent: the bot lost its copy when it stopped.";
// The Updates panel's state (`panelUpdates`): a read of memory, so nothing was changed.
export const UPDATES_ANSWER_REFUSED = "The state of the update could not be shared: {error}.";
export const UPDATES_ANSWER_LOST =
  "The state of the update could not be sent: the bot lost its copy when it stopped.";
// The usage the owner asked the app to refresh (`panelUsage`). A read that failed is repeated for
// some seconds, so its sentence says to wait them.
export const USAGE_UNREADABLE = "The usage could not be read. Try again in a few seconds.";
export const USAGE_UPDATING = "pardner is updating. Try again in a moment.";
export const USAGE_STOPPING = "The bot is stopping.";
export const USAGE_ANSWER_REFUSED = "The usage could not be shared: {error}.";
export const USAGE_ANSWER_LOST =
  "The usage could not be sent: the bot lost its copy when it stopped.";
// The answer to the owner's ask to install: the update may have started whatever became of the answer.
export const UPDATE_ANSWER_REFUSED =
  "The answer to the update could not be shared: {error}. The update may have started.";
export const UPDATE_ANSWER_LOST =
  "The answer to the update could not be sent: the bot lost its copy when it stopped. The update may have started.";
export const ISSUE_BAD_TITLE = "An issue needs a title of 1 to {limit} characters.";
export const ISSUE_FAILED = "The issue was not created. gh failed (exit {code}): {line}";
export const ISSUE_NOT_STARTED =
  "The issue was not created. gh could not be started on the bot's machine.";
// After a timeout or an unreadable answer the issue may exist (accepted, design D6).
export const ISSUE_UNCONFIRMED =
  "gh did not confirm the issue. Check the repository before creating it again.";
// Refusals of an issue made from a template (design 5): nothing was created.
export const ISSUE_TEMPLATE_CHANGED =
  "The template changed on GitHub. Close the window and open it again.";
export const ISSUE_TEMPLATE_UNREADABLE = "This template could not be read.";
export const ISSUE_ANSWER_REQUIRED = "A required field has no answer.";
export const ISSUE_ANSWERS_MISMATCH = "The answers do not match the template.";
export const ISSUE_LABELS_FAILED =
  "The issue was not created. gh could not read the repository's labels.";
export const ISSUE_ANSWER_REFUSED =
  "The issue was created, but its address could not be shared: {error}. " +
  "Check the repository before creating it again.";
export const ISSUE_ANSWER_LOST =
  "The issue was created, but the bot lost its answer when it stopped. " +
  "Check the repository before creating it again.";
// What the model reads when it asks the daemon to share a file into the thread, and what the owner
// reads of `/open`. `{path}` is the path it sent (`SHARE_DONE`: the file's path from the folder)
// written as the chat's code span, so the template holds no backtick around it; `{size}` the most
// the chat takes as one file; `{error}` the chat's own code.
export const SHARE_DONE = "{path} was shared into the thread.";
export const SHARE_NOT_A_FILE = "{path} is not a file inside this session's folder.";
export const SHARE_TOO_LARGE =
  "{path} is larger than {size}, the most that can be shared as one file.";
export const SHARE_EMPTY = "{path} is empty: there is nothing to share.";
export const SHARE_STOPPED = "The session was stopped before {path} was shared.";
export const SHARE_REFUSED = "{path} could not be shared: {error}.";
// `{file}` is the file's name written as the chat's code span.
export const FILE_LOST = "{file} could not be sent: the bot lost its copy when it stopped.";
export const TAG_TOP_LEVEL =
  "A tag belongs to one session: send `/tag <name>` or `/untag` inside its thread.";
// Shown only by a chat that cannot tag a thread.
export const TAG_UNAVAILABLE = naming(
  "{chat} cannot tag a thread here, so `/tag` and `/untag` do nothing.",
);
// The chat refused the tag: the agent's tag was not asked for.
export const TAG_FAILED = naming("{chat} refused the tag: `{error}`.");
// After the chat took the word: the agent's own tag is a second step that can fail alone.
export const TAG_AGENT_FAILED = naming(
  "{chat} shows the change, but {agent}'s own tag for this session did not change.",
);
export const PIN_TOP_LEVEL =
  "A pin belongs to one session: send `/pin` or `/unpin` inside its thread.";
// Shown only by a chat that cannot pin a thread.
export const PIN_UNAVAILABLE = naming(
  "{chat} cannot pin a thread here, so `/pin` and `/unpin` do nothing.",
);
export const PIN_FAILED = naming("{chat} refused the pin: `{error}`.");
export const DELETE_THREAD_TOP_LEVEL =
  "Deleting a thread belongs to one session: send `/delete-thread` inside its thread.";
// Shown only by a chat that cannot delete a thread.
export const DELETE_THREAD_UNAVAILABLE = naming(
  "{chat} cannot delete a thread here, so `/delete-thread` does nothing.",
);
// The same rule as the chat's index: a thread that works or waits is never deleted.
export const DELETE_THREAD_BUSY =
  "Not deleted: this thread is working or waiting for you. Send `/stop` first, then " +
  "`/delete-thread` again.";
// A thread in a channel bound to no folder: the chat's delete only touches a bound channel.
export const DELETE_THREAD_UNBOUND =
  "This channel is bound to no folder, so `/delete-thread` deletes nothing here.";
// Shown only by a chat that cannot clean a channel.
export const CLEAN_UNAVAILABLE = naming(
  "{chat} cannot clean a channel here, so `/clean-channel` does nothing.",
);
export const CLEAN_UNBOUND =
  "This channel is bound to no folder, so `/clean-channel` deletes nothing here.";
export const WORD_IN_THREAD = "`/{word}` works in the channel, not inside a thread.";
// `/stop` typed in a thread that holds no session: it would have stopped the whole channel.
export const STOP_OUTSIDE_SESSION =
  "This thread holds no session. Send `/stop` in the channel to stop every session, or inside " +
  "a session's thread to stop that one.";
// Shown in a session's thread by a chat that suggests commands, when a `/word` is no command and
// nothing looks like it.
export const NO_SUCH_COMMAND =
  "No command looks like {word}: send `/` alone to list them all. To send it as text, put " +
  "anything before the `/`, as in `\\/important`.";
export const CLEAR_IN_THREAD =
  "One thread is one session: send a new message in the channel to start a new one.";
export const ERROR_REPLY = naming("{agent} reported an error: `{error}`");
export const CHAT_REFUSED_REPLY = naming("{chat} refused this message: `{error}`");
export const CHAT_FAILED_REPLY = naming("A call to {chat} failed: `{error}`");
export const ENDED = "_This reply ended before an answer: {reason}._";
export const ENDED_SHUTDOWN = "pardner stopped";
// The end of a reply a restart cut, whose work the next start takes up (#632).
export const CUT_FOR_RESTART = "pardner restarted: the work goes on below.";
// What the next start sends a marked session (#632). Measured as written, so a change to it is
// measured again (design section 5). `background` is `RESTART_BACKGROUND`, or empty with no task.
export const RESTART_PROMPT =
  "The bot has restarted and is back, and this session goes on in a new process. If this session " +
  "asked for that restart, the restart is complete: take that step as done, do not ask for it " +
  "again, and go on with the next one.{background} If a foreground command was cut, follow what " +
  "its own result says: run it again when repeating it does no harm, and do not run it again if " +
  "it may already have taken effect. If you cannot tell whether it did, ask. A question or a " +
  "permission request that was open got no answer: the user did not refuse it, so make it again. " +
  "Then continue from where you left off.";
export const RESTART_BACKGROUND =
  " Its background work ended with the old one: {tasks}. Start again what the task still needs " +
  "of it, but nothing that restarts the bot or waits for its return.";
export const NOT_RESUMED = "Not resumed after the restart: send a message to go on.";
export const NOT_RESUMED_REMOVED =
  "Not resumed after the restart: a device that wrote here was removed.";
export const RESTART_GIVEN_UP = "The work the restart cut will not be resumed.";
// Crash repair: what a reply the daemon died in the middle of ends with.
export const STOPPED_BEFORE_ANSWER = "pardner stopped before this answer.";
// Messages a restart or a failure dropped from the queue (S3): they get no reply of their own,
// one note names them. `{because}` is one of the two phrases below.
export const NOT_SENT_ONE = "1 message was not sent because {because}: send it again.";
export const NOT_SENT_MANY = "{count} messages were not sent because {because}: send them again.";
// Prompts Claude Code took into a running turn of its own (a report of a background task): no
// result of their own follows, so the reply of that turn says so at its end.
export const TAKEN_INTO_REPLY_ONE = naming("{agent} took your message into this turn.");
export const TAKEN_INTO_REPLY_MANY = naming("{agent} took {count} messages into this turn.");
export const BECAUSE_RESTARTED = "pardner restarted";
export const BECAUSE_SHUTDOWN = "pardner stopped";
export const BECAUSE_STOPPED = naming("{agent} stopped");
// The owner's `/stop` dropped the turns not yet sent. (`BECAUSE_STOPPED` is the agent's own stop.)
export const BECAUSE_OWNER_STOPPED = "you stopped it";
export const BECAUSE_MOVED = "the session moved to the terminal";
// The line a reply ends with when `/terminal` took its turn to the terminal.
export const MOVED_TO_TERMINAL = "Moved to the terminal, which continues this turn.";
// The same, for work that had not reached the agent yet: nothing runs there for it.
export const MOVED_BEFORE_SENT = "Moved to the terminal.";
// Never shown: an idle close always finds nothing running, sent or queued to end with it, and a deletion's close and a removal's stop-and-close are silent.
export const ENDED_IDLE = "pardner closed this idle session";
export const RESTARTING =
  "pardner is updating, stopping or restarting; unless it is stopping, send this again in a moment.";

// `/pardner` and the update from the chat. A text that names the chat is `naming`;
// the link to the changelog is drawn by the chat (its markup), beside `UPDATE_WHAT_CHANGED`.
export const UPDATE_STATUS_NEWER =
  "pardner {installed} · latest {latest}, checked {time} · `/pardner update` installs it";
export const UPDATE_STATUS_CURRENT = "pardner {installed} · the latest version, checked {time}";
export const UPDATE_STATUS_UNKNOWN =
  "pardner {installed} · latest version unknown: {reason} at {time}";
// Why npm failed (`npmReason`), for the chat and the terminal's `pardner update` alike.
export const UPDATE_WHY_NETWORK = "npm could not reach the registry";
export const UPDATE_WHY_PERMISSION = "npm may not read what it needs";
export const UPDATE_WHY_NO_WRITE = "npm may not write where it installs";
export const UPDATE_WHY_NO_WRITE_TO = "npm may not write to {path}";
export const UPDATE_WHY_STATUS = "npm ended with status {status}";
// No status: npm did not start, or was killed (`RunAsync`).
export const UPDATE_WHY_NOT_RUN = "npm could not be run or was killed";
export const UPDATE_OUTSIDE = naming("This copy updates outside {chat}: {reason}.");
export const UPDATE_REASON_NOT_GLOBAL = "it is not the copy `npm install -g` replaces ({path})";
export const UPDATE_REASON_LINK = "it is a link, not an install";
export const UPDATE_REASON_UNPUBLISHED = "its version {version} is not published on npm";
export const UPDATE_NOT_A_SERVICE = naming(
  "pardner is not running as a service. `pardner service install` in a terminal makes it one; " +
    "then it can update and restart from {chat}.",
);
// For a chat that cannot offer the install yet (the relay chat, until the app draws one).
export const UPDATE_NO_LIST =
  "pardner {latest} is available (this copy runs {installed}). Run `pardner update` in a " +
  "terminal on the bot's machine to install it.";
export const UPDATE_STATUS_NEWER_NO_LIST =
  "pardner {installed} · latest {latest}, checked {time} · `pardner update` in a terminal on " +
  "the bot's machine installs it";
export const UPDATE_OFFER = "Update pardner {installed} → {latest}";
export const UPDATE_WHAT_CHANGED = "What changed";
export const UPDATE_DRAIN =
  "Running turns finish first, for up to 29 minutes, then pardner restarts.";
export const UPDATE_SHARED_ONE = "Instance `{name}` runs the same copy and restarts too.";
export const UPDATE_SHARED_DEFAULT = "The default instance runs the same copy and restarts too.";
export const UPDATE_SHARED_MANY = "Instances {names} run the same copy and restart too.";
export const UPDATE_DEFAULT_INSTANCE = "the default instance";
export const UPDATE_BUTTON = "Update to {latest}";
export const UPDATE_LATEST = "pardner {installed} is already the latest version.";
export const UPDATE_UNKNOWN = "The latest version is unknown: {reason}. Try the update again.";
export const UPDATE_NOTICE =
  "pardner {latest} is available (this copy runs {installed}) · `/pardner update` installs it";
export const UPDATE_NOTICE_NO_LIST =
  "pardner {latest} is available (this copy runs {installed}) · `pardner update` in a terminal " +
  "on the bot's machine installs it";
// The line of the chat's own page: `UPDATE_HOME_AVAILABLE` with the link and the button, the
// dialog the button asks through, then the states of a click.
export const UPDATE_HOME_AVAILABLE = "pardner {latest} is available, this copy runs {installed}";
export const UPDATE_CONFIRM_TITLE = "Update pardner?";
export const UPDATE_CONFIRM_TEXT =
  "{installed} → {latest}. Running turns finish first, for up to 29 minutes, then pardner " +
  "restarts.";
export const UPDATE_CONFIRM_YES = "Update";
export const UPDATE_CONFIRM_NO = "Cancel";
export const UPDATE_INSTALLING = "Installing pardner {latest}…";
export const UPDATE_INSTALLED = "Installed pardner {latest}. Restarting once running turns finish.";
export const UPDATE_UNDER_WAY = "An update to {version} is already under way.";
export const UPDATE_NEWER_SINCE =
  "Installing pardner {latest}… {newer} came out since this message: `/pardner update` " +
  "installs it after the restart.";
export const UPDATE_ALREADY_RUNS = "pardner already runs {latest}.";
export const UPDATE_COPY_HOLDS =
  "The copy already holds {latest}; pardner runs {installed} until it restarts: " +
  "`/pardner restart`.";
// Another process holds the machine's update lock (another instance's click, or the terminal's
// `pardner update`): whose it is and which version are not known.
export const UPDATE_ELSEWHERE = "An update of pardner is already under way.";
export const UPDATE_DRAINING =
  "pardner is stopping or restarting: if it is restarting, try the update again once it is back.";
export const UPDATE_FAILED =
  "The update failed: {reason}. pardner keeps running {installed}. npm's message is in the log, " +
  "{log}.";
export const UPDATE_FAILED_NETWORK =
  "The update failed: {reason}. pardner keeps running {installed}; try the update again.";
export const UPDATE_MISMATCH =
  "npm ended, but the copy now holds {found} instead of {latest}, so pardner does not restart " +
  "and keeps running {installed}. In a terminal, `npm install -g pardner@{repair}` puts back " +
  "{puts}.";
export const UPDATE_UNREADABLE =
  "npm ended, but the copy's version cannot be read, so pardner does not restart and keeps " +
  "running {installed}. In a terminal, `npm install -g pardner@{repair}` repairs it.";
// What `{puts}` is, in the chat's words and the terminal's (`updates.repairOf`).
export const UPDATE_PUTS_RUNNING = "the version that runs";
export const UPDATE_PUTS_HELD = "the version the copy held";
// The install went through and an instance on the same copy did not restart; the reason says
// what the service manager answered.
export const UPDATE_OTHER_FAILED =
  "Instance `{name}` did not restart: {reason}. `pardner service restart --instance {name}` in " +
  "a terminal restarts it.";
export const UPDATE_OTHER_FAILED_DEFAULT =
  "The default instance did not restart: {reason}. `pardner service restart` in a terminal " +
  "restarts it.";
export const UPDATE_OTHER_STATUS = "the service manager ended with status {status}";
export const UPDATE_OTHER_NO_MANAGER = "it has no service manager";
export const UPDATE_RESTART = "Restarting pardner once running turns finish.";
// What the line above, or an update's "Installed", is rewritten into once the daemon is back
// (the next start reads the message from `state.json`).
export const UPDATE_RESTARTED = "pardner restarted at {time}.";
export const UPDATE_DONE = "Updated to pardner {version}.";
export const UPDATE_NOT_TAKEN =
  "pardner restarted on {installed}, not on {asked}: the update did not take.";
// Under RESTARTING, and after a channel's `/status`, while a stop waits: one row per thread that
// holds it.
export const RESTART_WAITS_FOR = "It is waiting for:";
export const RESTART_WAITS_HEADER = `pardner is stopping or restarting. ${RESTART_WAITS_FOR}`;
export const RESTART_WAIT_ROW = "• {channel}, {link}: {hold}";
export const RESTART_WAIT_STOP = "`/stop` in a thread ends the wait there.";
// In a channel's `/status`, a post every member reads: the threads of other channels are counted
// and not named.
export const RESTART_WAITS_ELSEWHERE = "{count} more in other channels.";
export const RESTART_HOLD_OWNER = "an approval or a question is waiting for you";
export const RESTART_HOLD_TURN = "a turn is running";
export const RESTART_HOLD_TASKS = "{counts} running";
// Ends by itself (`INJECTED_TURN_WAIT`): `/stop` has nothing to stop there.
export const RESTART_HOLD_REPORT = "a background task is about to report, within 30 seconds";
// The question before a restart, asked where the owner asks it and only when work is running
// (design of 2026-12-22, #632, sections 2 and 10): a question card. What the app's Updates panel
// says too is in `restart-words.ts`; the rest is the card's own.
export {
  moreWords,
  notSentWords,
  RESTART_CANCEL,
  RESTART_CANCEL_SAYS,
  RESTART_CARD,
  RESTART_CARD_WARNING,
  RESTART_NOW,
  RESTART_NOW_SAYS,
  RESTART_WAIT,
  RESTART_WAIT_SAYS,
  RESTART_WAIT_SESSION,
} from "../restart-words.ts";
export const RESTART_CARD_ROW = "• {title}: {hold}";
export const RESTART_CARD_CALL = "  {call}";
export const RESTART_KEEP_WAITING = "Keep waiting";
export const RESTART_NOW_LINE = "Restarting pardner now.";
// The title of the card of a subagent's words, the terminal's header for them: `› Message from
// @mechanical` (the name is the agent's type, with the `@` the terminal writes; none when it has
// no type), which `ctrl+o` opens on the report (captured 2026-10-24 on Claude Code 2.1.310, the
// `@` in the screenshot of 2026-12-19, 2.1.352).
// The card opens and closes as the chat draws it; the report is its body.
export const MESSAGE_FROM = "Message from {name}";
// The one row of a subagent's end and its report, where a reply draws steps, and of an agent a
// message resumes: `{agent}` is its type, with the task it was given as a launch row writes it.
export const REPORT_FROM = "Report from {agent}";
export const AGENT_RESUMED = "Resumed {agent}";
// The same row when the message failed, which resumed nothing.
export const AGENT_RESUMING = "Resuming {agent}";
// How much of a subagent's words the message keeps: the core's own choice (set with the card,
// #53, 2026-10-24), not a limit of any chat; a chat cuts what its own message cannot hold.
export const MESSAGE_LIMIT = 1500;
// A hook of the owner's that failed, the terminal's words (`PreToolUse:Bash hook failed`, in a
// screenshot of 2026-12-19, Claude Code 2.1.352), and the row that counts the failures a line keeps no row for.
export const HOOK_FAILED = "{name} hook failed";
export const HOOK_FAILED_MORE = "+{count} more hook failures";
// The most distinct failures a line or the thread shows; the same failure again is counted instead.
export const HOOK_ROWS = 5;
// The most hook failures kept for the next reply while none is open (between turns): a hook that
// fails on every wake of a background agent would grow the list for as long as nobody writes.
export const HOOK_HELD = 100;
// The most of a failure's last line a row shows: its words are the hook's, of any length.
export const HOOK_LINE_LIMIT = 300;
// The terminal's words for a subagent that ended its turn while work it started in the background
// still runs: `Agent "<description>" is waiting on its own background work · 13s` (captured
// 2026-10-24 on Claude Code 2.1.310; the same words reach the model on 2.1.309).
export const AGENT_WAITING = "is waiting on its own background work";
export const PROMPT_IMAGE = "an image";
// A refusal in the reply: the agent's own words behind the mark, or the sentence built from
// what it said when it gave none; and the mark of what the refused attempt left in the reply.
export const REFUSED_MARK = "⚠️ ";
export const REFUSED_NO_FALLBACK =
  "{model} refused this request{category}; no other model answered.";
export const REFUSED_RETRACTED = "↩ Retracted: the {model} attempt above.";
// A message another of the owner's sessions sent this one, at its place in the reply.
export const PEER_MESSAGE = "📨 From another session:\n{text}";
// A message a background subagent sent while it ran, at its place in the reply.
export const SUBAGENT_MESSAGE = "Message from {name}:\n{text}";
// The title of the line of another session's message, where the reply draws lines for notices.
export const PEER_MESSAGE_TITLE = "From another session";
// The words a chat folds finished steps by, one and several (#608). The terminal words no skill,
// agent, message or written file inside a folded line (captured 2026-12-22, Claude Code 2.1.354),
// so these are the daemon's; a tool's own words stay the terminal's (`ToolVocabulary.words`).
type FoldWords = readonly [one: string, many: string];
export const SKILLS_USED: FoldWords = ["Used {n} skill", "Used {n} skills"];
export const AGENTS_STARTED: FoldWords = ["Started {n} agent", "Started {n} agents"];
export const FILES_WRITTEN: FoldWords = ["Wrote {n} file", "Wrote {n} files"];
export const TOOLS_CALLED: FoldWords = ["Called {n} tool", "Called {n} tools"];
export const MESSAGES_RECEIVED: FoldWords = ["Received {n} message", "Received {n} messages"];
export const AGENTS_FINISHED: FoldWords = ["Finished {n} agent", "Finished {n} agents"];
export const AGENTS_STOPPED: FoldWords = ["Stopped {n} agent", "Stopped {n} agents"];
export const AGENTS_RESUMED: FoldWords = ["Resumed {n} agent", "Resumed {n} agents"];
export const AGENTS_WAITING: FoldWords = [
  "{n} agent waiting on background work",
  "{n} agents waiting on background work",
];
export const COMMANDS_FINISHED: FoldWords = [
  "Finished {n} background command",
  "Finished {n} background commands",
];
export const COMMANDS_STOPPED: FoldWords = [
  "Stopped {n} background command",
  "Stopped {n} background commands",
];
export const TASKS_FINISHED: FoldWords = ["Finished {n} task", "Finished {n} tasks"];
// A compaction's line in its reply, in the terminal's words (read in Claude Code 2.1.292).
export const COMPACTING = "Compacting conversation";
export const COMPACTED = "Conversation compacted";
export const COMPACTED_TOKENS = "{before} → {after} tokens";
// A goal's lines in its reply, in the terminal's words (captured 2026-10-20, Claude Code 2.1.303).
export const GOAL_NOT_MET = "◯ Goal not yet met… continuing";
export const GOAL_ACHIEVED = "✔ Goal achieved";
export const GOAL_ACHIEVED_COUNTS = "✔ Goal achieved ({counts})";
// What the stop hooks said at a turn's end, in the terminal's words: `Ran 3 stop hooks`, the count
// in bold, then why one stopped the session, each refusal and each added context, in that order
// (captured 2026-10-27 on Claude Code 2.1.311; the same words in the CLI 2.1.310 the SDK bundles).
export const STOP_HOOKS_RAN = "Ran **{n}** stop {hooks}";
export const STOP_HOOK_STOPPED = "⎿ {reason}";
export const STOP_HOOK_ERROR = "⎿ Stop hook error: {error}";
export const STOP_HOOK_FEEDBACK = "⎿ Stop hook feedback: {context}";
// Each further line of what a hook said, under the first as the terminal indents it: spaces that
// do not break, so that the chat neither drops them nor reads a `- ` or a `#` after them as markup.
export const STOP_HOOK_MORE = "\u00a0\u00a0\u00a0{line}";
// Under `Stopped.`: a stop ends the turn, not the goal, which the next message resumes.
export const GOAL_STILL_ACTIVE = "◎ Goal still active: {condition}";
export const GOAL_STILL_ACTIVE_CLEAR = "◎ Goal still active: {condition} · `/{clear}` drops it";
export const NO_OUTPUT = naming("_Done. {agent} returned no text._");
export const BIND_OK =
  "Bound this channel to {directory}. The next message starts a new session there.";
// An old thread's session keeps the folder it was created in; `{old}` names each of them
// (comma-separated, each written by the chat's code).
export const BIND_OK_ELSEWHERE =
  "Bound this channel to {directory}. New messages start sessions there; existing threads " +
  "keep working in {old}, where their sessions live.";
export const BIND_UNAVAILABLE =
  "Bound this channel to {directory}, but no session can start there yet. {reason}";
// Shown, ephemeral, before every prompt in a thread whose folder differs from the channel's.
export const OLD_THREAD_FOLDER = naming(
  "This session works in {old}, the folder it was created in: {agent} resumes a session " +
    "only there. New messages in the channel use {new}.",
);
export const BIND_MISSING =
  "{path} does not exist. Give the path of an existing folder under `{root}`, for example " +
  "`/bind my-project`.";
export const BIND_FILE = "{path} is a file, not a folder.";
export const BIND_OUTSIDE =
  "{path} is outside `{root}`, the folder `/bind` binds under. Give its path relative to " +
  "that folder, for example `/bind my-project`.";
export const SESSION_CLOSED =
  "Nothing was done: this session closed while it ran (idle for a while, or the daemon " +
  "restarted). Send it again if it is still meant.";
export const BIND_LIST = naming("Folders under `{root}` that {agent} trusts:");
// The title of the list for an agent that keeps no record of trust: every folder is offered.
export const BIND_LIST_ANY = "Folders under `{root}`:";
export const BIND_EMPTY = naming(
  "No folder under `{root}` is trusted by {agent} yet. Open one in the terminal with " +
    "`{cli}` and accept the trust dialog, then send `/bind` again.",
);
// For a chat that cannot offer the list yet (the relay chat, until the app draws one).
export const BIND_NO_LIST =
  "Name the folder to bind: `/bind <folder>`, a path under `{root}`, for example " +
  "`/bind my-project`.";
export const BIND_NO_LIST_TRUST = naming(
  "{agent} starts a session only in a folder it trusts: open the folder once in the terminal " +
    "with `{cli}` and accept the trust dialog first.",
);
export const BIND_ALREADY = "This channel is already bound to {directory}.";
export const UNBIND_OK =
  "The channel's folder is removed. Threads keep working in their own folders; a new thread " +
  "waits for `/bind`.";
export const UNBIND_NONE = "This channel has no folder.";
export const BIND_BUSY =
  "Sessions are running in this channel: binding another folder now would cut their work. " +
  "Let them finish or send `/stop`, then bind again.";
// Said for a word typed in a thread that holds no session; at the top of a channel it sets the
// channel's default.
export const BYPASS_NO_SESSION =
  "This thread holds no session, so there is no bypass to switch. In the channel, `/bypass-permissions on` " +
  "sets what new threads start with.";
// What a word typed at the top of a channel answers once it set the channel's default.
export const DEFAULTS_SET = "New threads here start with {model} · effort {effort} · {mode}.";
// The mode of a line above when both switches are on: plan first, bypass once the plan is approved.
export const DEFAULTS_PLAN_THEN_BYPASS = "plan, then bypass";
// The same lines for an agent that has an advisor: `{advisor}` is the model's name or `off`, the
// word the owner types to turn it off.
export const DEFAULTS_SET_ADVISOR =
  "New threads here start with {model} · effort {effort} · {mode} · advisor {advisor}.";
export const ADVISOR_OFF = "off";
export const DEFAULTS_MODEL_DEFAULT = "the default model";
export const DEFAULTS_ONE_VALUE =
  "`{word}` takes one value: `{word} <value>`, or `{word} default`.";
// The advisor has no `default`: `off` is what takes it away.
export const DEFAULTS_ONE_VALUE_ADVISOR =
  "`{word}` takes one value: `{word} <model>`, or `{word} off`.";
// The refusals of a value, said for the channel's defaults and for a thread's own settings: `{kept}`
// is what stays as it was; `{model}`, `{effort}` and `{advisor}` are what the owner typed, written as
// the chat's code span.
export const DEFAULTS_UNKNOWN_MODEL = naming(
  "{model} is not one of the models {agent} lists here: {known}. {kept}",
);
export const DEFAULTS_UNKNOWN_EFFORT =
  "{effort} is not an effort level that applies here: {levels}. {kept}";
export const DEFAULTS_NO_EFFORT = "{model} takes no effort level. {kept}";
export const DEFAULTS_UNKNOWN_ADVISOR = naming(
  "{advisor} is not one of the models {agent} lists here: {known}. {kept}",
);
export const DEFAULTS_KEPT = "The default is unchanged.";
// What `/model` and `/effort` typed in a thread answer; the line carries the thread's settings.
export const THREAD_SET = "This thread runs {model} · effort {effort} · {mode}.";
export const THREAD_SET_ADVISOR =
  "This thread runs {model} · effort {effort} · {mode} · advisor {advisor}.";
export const THREAD_KEPT = "The thread's settings are unchanged.";
export const THREAD_SET_STOPPED = "`/stop` came before the change was made: nothing changed.";
export const THREAD_SET_BEFORE_START =
  "This thread has no session yet: send a first message, then {words}.";
// An effort word typed where the model the agent runs is not known: the line names no model.
export const THREAD_SET_NO_MODEL = "This thread runs effort {effort} · {mode}.";
export const THREAD_SET_NO_MODEL_ADVISOR =
  "This thread runs effort {effort} · {mode} · advisor {advisor}.";
// Shown only by an agent with no mode that skips permission requests.
export const BYPASS_UNAVAILABLE = naming(
  "{agent} has no mode that runs tools without asking, so there is no bypass to switch.",
);
// Said after a stop, a restart or a hold's Cancel left the thread with no first prompt sent.
export const BYPASS_BEFORE_START =
  "This session has not started yet: send a first message to start it, then `/bypass-permissions`.";
export const BYPASS_ON_THREAD =
  "Bypass is on in this session: every tool runs without asking, until `/bypass-permissions off`. " +
  "It survives a restart.";
// Says nothing about what is asked: that is the mode the owner's own settings give.
export const BYPASS_OFF_THREAD = naming(
  "Bypass is off in this session: {agent} follows your permission settings again.",
);
// Said when the agent answers a `/bypass-permissions` word with another mode than the one asked for: the choice
// is stored and reapplied at the next connect, but the session is not in it now.
export const BYPASS_KEPT_MODE = naming(
  "{agent} kept this session in `{mode}`. Your bypass choice is saved, but it is not in force.",
);
// Said for a word typed in a thread that holds no session; at the top of a channel it sets the
// channel's default.
export const PLAN_NO_SESSION =
  "This thread holds no session, so there is no plan mode to switch. In the channel, `/plan on` " +
  "sets what new threads start with.";
export const PLAN_TAKES_NO_TEXT =
  "`/plan` takes no text: send `/plan` on its own inside a thread, then your request as a separate message.";
// Shown only by an agent with no plan mode.
export const PLAN_UNAVAILABLE = naming("{agent} has no plan mode.");
export const PLAN_BEFORE_START =
  "This thread has no session yet: send a first message, then `/plan`, then your request.";
// Plan mode ends with the plan's approval or `/plan off`; a `/bypass-permissions` word only says what follows
// the approval. What plan lets run is the agent's own: the clause on auto mode holds where the
// agent has one (`permissionModes.auto`) and says "when" for one that does not.
export const PLAN_ON_THREAD = naming(
  "Plan mode is on in this session: {agent} proposes a plan and asks you to approve it. While it " +
    "plans, shell commands can still run without asking when auto mode is available, and an " +
    "edit you approve is written. `/plan off` leaves it.",
);
// `/plan on` where bypass was in force, or the start of a thread that plans with bypass after it.
export const PLAN_ON_THREAD_BYPASS = naming(
  "Plan mode is on, with bypass after it: {agent} proposes a plan first, and once you approve " +
    "it, it works without asking. `/bypass-permissions off` keeps the plan and drops bypass.",
);
// Said when the agent answers `/plan on` with another mode: plan is not on, and nothing is stored.
export const PLAN_KEPT_MODE = naming(
  "{agent} kept this session in `{mode}`: plan mode is not on, and bypass is as it was.",
);
export const PLAN_OFF_THREAD = "Plan mode is off in this session.";
// A thread of a channel whose default is plan with bypass after it, whose start did not set plan:
// it runs in the normal mode, and bypass, which was to follow the approval, is not on either.
export const PLAN_START_NOT_SET = naming(
  "Plan mode did not turn on at this thread's start, so bypass is off too. `/plan on` and " +
    "`/bypass-permissions on` turn them on.",
);
// Added to a plan card's title where approving the plan puts bypass in force.
export const PLAN_THEN_BYPASS = " · then bypass";
// `/plan off` where bypass waited for the plan's approval: the owner's word puts it in force now.
export const PLAN_OFF_TO_BYPASS = naming(
  "Plan mode is off and bypass is on: {agent} now works without asking.",
);
// `/bypass-permissions` words typed while the session plans: bypass never runs while it plans.
export const BYPASS_ON_PLANNING = naming(
  "Bypass is on for after the plan: once you approve it, {agent} works without asking. Plan " +
    "mode stays on until then.",
);
export const BYPASS_OFF_PLANNING = naming(
  "Bypass is off. Plan mode stays on: once you approve the plan, {agent} follows your " +
    "permission settings.",
);
// A card for the plan waits: bypass turned on now would make the card say less than approving does.
export const BYPASS_WAITS_FOR_PLAN =
  "A plan is waiting for your approval: approve or refuse it first, then send `/bypass-permissions on`.";
// Between the plan's approval and the mode it sets, no word may land in between (design rule 2).
export const PLAN_JUST_APPROVED = "The plan was just approved. Send it again in a moment.";
export const PLAN_ON_LOST = naming(
  "Plan mode was not turned on: {agent}'s process ended meanwhile. Send `/plan on` again.",
);
// Said on the daemon's own when plan mode ended with the agent's process, however that ended.
export const PLAN_LOST = naming(
  "Plan mode is off in this session: it ended with {agent}'s process. `/plan on` turns it on again.",
);
// The same where the next process runs in bypass, by the thread's switch or the folder's own settings.
export const PLAN_LOST_BYPASS = naming(
  "Plan mode is off in this session and bypass is on: the next prompt runs without asking you. " +
    "Plan mode ended with {agent}'s process; `/plan on` turns it on again.",
);
// The same where bypass waited for the plan's approval: it is off now, the switch stored off.
export const PLAN_LOST_BYPASS_OFF = naming(
  "Plan mode ended with {agent}'s process before you approved the plan, so bypass is off too. " +
    "`/plan on` and `/bypass-permissions on` turn them on again.",
);
// The same in a folder whose own settings start in plan: plan stays, only the waiting bypass went.
export const PLAN_STAYS_BYPASS_OFF = naming(
  "Bypass is off: {agent}'s process ended before you approved the plan. Plan mode is still on, " +
    "as your settings start this folder in it; `/bypass-permissions on` turns bypass on again for after the plan.",
);
export const STOPPED = "Stopped the current turn.";
// An answered question, as the terminal keeps it in the transcript.
export const ANSWERED = naming("User answered {author}'s questions:");
// An edit of every occurrence whose count the agent does not say: no count is made up.
export const EDITED_EVERYWHERE = "Replaced every occurrence";
export const STOPPED_CHANNEL = "Stopped what was running in this channel.";
// The same as a message, where the chat draws no activity line.
export const RESTART_WAITS_MESSAGE =
  "pardner stops or restarts once these background tasks end: {counts}. `/stop` ends them now.";
export const NOTHING_TO_STOP = "Nothing is running in this channel.";
// Both answers to `/stop` in a thread are posts that stay: an ephemeral line is gone on reload.
export const STOPPED_THREAD = "Stopped.";
export const NOTHING_TO_STOP_THREAD = "Nothing is running in this session.";
// The same-folder hold: two sessions in one folder at once.
export const HOLD_QUESTION = "Another session is working in this folder: {link}. Send anyway?";
export const HOLD_UNPOSTED = naming(
  "pardner could not show this question in {chat}, so the message was not sent. Send it again.",
);
export const HOLD_GONE =
  "This question is no longer open: it was already answered, or pardner restarted.";
export const NOT_SENT = "Not sent.";
// Under a `!command` that ran when the owner stopped the session before it was sent.
export const SHELL_NOT_TOLD_STOPPED = "Not told to the agent: you stopped the session.";
export const SHELL_EXITED = "✓ exit 0 · {seconds}";
export const SHELL_FAILED = "✗ exit {code} · {seconds}";
export const SHELL_TIMED_OUT = "✗ timed out after {seconds}";
export const SHELL_SIGNALLED = "✗ ended by {signal} · {seconds}";
export const SHELL_STOPPED = "Stopped after {seconds}.";
export const SHELL_NOT_STARTED = "✗ the command could not start:";
export const SHELL_LINES_LEFT_OUT = "… {count} lines above not shown";
export const SHELL_OFF = "Shell commands are turned off for this instance (`PARDNER_SHELL`).";
export const SHELL_UNAVAILABLE = naming("{agent} cannot be told of a shell command you run.");
export const SHELL_TITLE = "Run this command?";
// The session is open in a terminal on the host (`flows/terminal.ts`). `{command}` is the line
// that reopens it there, which the chat shows as a command.
export const TERMINAL_OPEN_TITLE = "This session is also open in a terminal";
export const TERMINAL_OPEN =
  "⚠️ This session is also open in a terminal. If you send this here, that terminal will not " +
  "see it: before writing there, close it and run {command} again.";
export const TERMINAL_BUSY_TITLE = "This session is running a turn in a terminal";
export const TERMINAL_BUSY =
  "⏳ This session is running a turn in a terminal. Your message waits here until that turn ends.";
export const TERMINAL_MOVE_TITLE = "Move this session to the terminal?";
export const TERMINAL_MOVE = "⚠️ Moving to the terminal stops what still runs here: {running}.";
export const TERMINAL_BACKGROUND_TITLE = "The terminal wrote while work runs here";
export const TERMINAL_BACKGROUND =
  "⚠️ This session was continued in a terminal while work runs here: {running}. To send this " +
  "here, that work stops first.";
export const TERMINAL_SENT = "Sent here.";
export const TERMINAL_TURN_ENDED = "The terminal's turn ended.";
export const TERMINAL_MOVED = "Moved to the terminal.";
export const TERMINAL_NOT_MOVED = "Not moved.";
// `/terminal`'s answers. `{command}` is the line to run, shown as a command.
// `/fork`'s answers. `{link}` is a link to a thread; `{session}` the copy's id.
export const FORK_TOP_LEVEL = "`/fork` works inside a session's thread, not in the channel.";
export const FORK_UNAVAILABLE = naming(
  "`/fork` is not offered here: {agent} or {chat} cannot copy a session into a new thread.",
);
export const FORK_NOT_STARTED = "This session has not started yet: send it a message first.";
// The new thread's root, in a reference's markup.
export const FORK_ROOT = "Fork of {link}";
export const FORK_ROOT_PROMPT = "Fork of {link}: {prompt}";
// The original's last turn, first thing in a copy's thread after its root (#141).
export const FORK_LAST_TURN = "Last in the original:\n\n{turn}";
// Said under a last turn the owner interrupted, which would otherwise read as answered.
export const FORK_LAST_TURN_STOPPED = "(stopped)";
export const FORK_LAST_TURN_MORE = " (open the original for more)";
// The line in the origin's thread, as the terminal's `/fork` confirms in one line.
export const FORK_RUNNING = "Forked into {link} · running · session `{session}`";
export const FORK_WAITING =
  "Forked into {link} · waiting for your first message there · session `{session}`";
export const FORK_COPY_LABEL = "the copy";
export const FORK_ORIGINAL_LABEL = "the original thread"; // the link of a copy whose original has no title
// A copy is resumed in the channel's folder, so a session of an earlier folder has nowhere to go.
export const FORK_OLD_FOLDER =
  "This session works in an earlier folder of the channel: a copy of it would start in the " +
  "channel's folder, where it does not exist.";
// `/diff`'s answers.
export const DIFF_TOP_LEVEL = "`/diff` works inside a session's thread, not in the channel.";
export const DIFF_UNAVAILABLE = naming(
  "`/diff` is not offered here: {chat} cannot show a list with controls and share a file in a " +
    "thread, or {agent} keeps no record of the folders it trusts.",
);
export const DIFF_NOT_STARTED = "This session has not started yet: send it a message first.";
// The terminal's `/diff` needs git as well.
export const DIFF_NOT_A_REPOSITORY =
  "This folder is not a git repository, so there is no diff to show.";
// `{command}` is the line that asks {agent} for its trust, run in a terminal.
export const DIFF_UNTRUSTED = naming(
  "{agent} has not trusted this repository yet, so pardner runs no git in it. Before you " +
    "trust it, read its settings and hooks for {agent}: they run without asking once it is " +
    "trusted. To trust it, run this line in the terminal, accept the trust dialog, then send " +
    "`/diff` again: {command}",
);
export const DIFF_VIEW_CURRENT = "Current";
// The view of what one turn edited, numbered from the first prompt of the process that runs.
export const DIFF_VIEW_TURN = "T{turn}";
export const DIFF_CLEAN = "No changes: the working tree matches HEAD.";
export const DIFF_FAILED = "git could not list the changes, or took too long.";
export const DIFF_TITLE = "Changed files";
export const DIFF_STALE = "That list belongs to another session. Send `/diff` again.";
// A file picked from a list. `{path}` is the file, written as the chat's code span.
export const DIFF_FILE_GONE = "{path} no longer differs from HEAD.";
export const DIFF_FILE_BINARY = "{path} is binary: git shows no text diff for it.";
export const DIFF_FILE_TOO_LARGE = naming(
  "The diff of {path} is over {limit} bytes, the most shared as one file in {chat}.",
);
export const DIFF_FILE_FAILED = "git could not read the diff of {path}.";
export const DIFF_FILE_REFUSED = naming("{chat} did not take the diff of {path}: {error}.");
export const DIFF_VIEW_GONE = "That view is no longer available. Send `/diff` again.";
// `/rewind`'s answers.
export const REWIND_TOP_LEVEL = "`/rewind` works inside a session's thread, not in the channel.";
export const REWIND_UNAVAILABLE = naming(
  "`/rewind` is not offered here: {chat} cannot show a list with controls, or {agent} cannot go " +
    "back to an earlier prompt.",
);
export const REWIND_NOT_STARTED = "This session has not started yet: send it a message first.";
export const REWIND_NONE = "This session has no prompt to go back to yet.";
export const REWIND_BUSY =
  "`/rewind` waits until nothing runs here: a turn, a question or approval waiting for you, or " +
  "background work. `/stop` ends them; then send `/rewind` again.";
export const REWIND_TITLE = "Go back to a prompt";
export const REWIND_ACTIONS_TITLE = "Go back to";
export const REWIND_STALE = "That list belongs to another session. Send `/rewind` again.";
export const REWIND_POINT_GONE = "That prompt is no longer in the session. Send `/rewind` again.";
// At a prompt where no file changed and the conversation cannot be cut (the first prompt).
export const REWIND_NOTHING = "There is nothing to restore at that prompt.";
export const REWIND_CANCELLED = "Left as it was.";
// The list, once an action ran.
export const REWIND_DONE = "Went back.";
// A second pick while an action runs, and a pick of a list whose action already ran.
export const REWIND_UNDER_WAY = "`/rewind` is already going back; wait for it to finish.";
export const REWIND_ALREADY = "That rewind is already done.";
export const NEXT_TOP_LEVEL = "`/next` works inside a session's thread, not in the channel.";
export const NEXT_UNAVAILABLE = naming(
  "`/next` is not offered here: {chat} cannot show a list with controls, or {agent} suggests no " +
    "next prompt.",
);
export const NEXT_NONE = naming(
  "No suggestion yet: {author} suggests a next prompt after a turn ends, and forgets it when " +
    "the session closes.",
);
export const NEXT_TITLE = "Suggested next prompt:";
export const NEXT_NOT_SENT = "Not sent: this suggestion is out of date.";
// A cut that waited for a prompt was not kept: the session changed since.
export const REWIND_DROPPED_TERMINAL =
  "The rewind you made earlier is dropped: a terminal resumes the whole conversation, the turns " +
  "you went back over included.";
// What the agent reported it could not save as its process exited (`ClosedReport.unsaved`);
// `{cause}` is one of `UNSAVED_CAUSES`.
export const UNSAVED_CONVERSATION = naming(
  "{agent} could not save part of this session to disk ({cause}). Resuming it may miss part of " +
    "the conversation.",
);
export const UNSAVED_SETTINGS = naming(
  "{agent} could not save its own settings to disk ({cause}). Changes made in this session may " +
    "be lost.",
);
// Appended to `UNSAVED_CONVERSATION` when the settings were lost too.
export const UNSAVED_SETTINGS_TOO = "Its own settings were not saved either.";
export const UNSAVED_CAUSES = {
  disk_full: "the disk is full",
  quota: "the disk quota is used up",
  other: "a write failed",
} as const;
export const REWIND_DROPPED =
  "The rewind you made earlier was not kept: the session changed since, so it goes on with the " +
  "whole conversation, the turns you went back over included.";
// `{count}` files, with the lines the restore adds back and removes, as {agent} counted them.
export const REWIND_CODE_DONE =
  "Restored the code to how it was at that prompt: {count} {files}, +{insertions} −{deletions}.";
export const REWIND_CODE_SKIPPED =
  " {skipped} {files} left alone: a link or a file that is not a regular file is not restored.";
export const REWIND_CODE_FAILED = naming("{agent} could not restore the code: {reason}");
export const REWIND_FILE = "file";
export const REWIND_FILES = "files";
export const REWIND_CONVERSATION_DONE = naming(
  "Went back to before that prompt: {agent} no longer sees it or anything after it. The cut " +
    "holds once you send a message. The prompt follows, to send again.",
);
export const REWIND_REFUSED = naming(
  "{agent} could not cut the conversation there, so it is as it was.",
);
export const REWIND_REFUSED_AFTER_CODE = naming(
  "The code was restored, but {agent} could not cut the conversation there, so it is as it was.",
);
export const REWIND_BUSY_AFTER_CODE =
  "The code was restored, but something started to run, so the conversation is as it was. " +
  "`/rewind` again, once nothing runs.";
// Under the replies the rewind could not mark as removed.
export const REWIND_NOT_MARKED = naming(
  "{chat} would not mark {count} of the replies after that prompt as removed: they stay as they were.",
);
export const REWIND_NO_FOLD = naming(
  "{chat} cannot mark the replies after that prompt as removed: they stay as they were.",
);
export const REWIND_UNKNOWN_REPLIES =
  "The replies of some of these turns are not marked as removed: " +
  "pardner no longer knows which messages they were.";
// The title of a reply's message that a rewind went back over.
export const REWOUND_TITLE = "Removed by rewind";
export const TERMINAL_TOP_LEVEL =
  "`/terminal` works inside a session's thread, not in the channel.";
// Shown only for an agent with no terminal to continue a session in.
export const TERMINAL_UNAVAILABLE = naming(
  "{agent} has no terminal to move a session to, so `/terminal` does nothing.",
);
export const TERMINAL_NOT_STARTED = "This session has not started yet: send it a message first.";
export const TERMINAL_CUT = naming(
  "Stopped here. The terminal continues this turn by itself: the command that was running is " +
    "stopped, and {author} decides there whether to run it again.\n{command}",
);
export const TERMINAL_IDLE = "Continue in the terminal with:\n{command}";
export const TERMINAL_WAIT =
  "A turn is running here: wait for its end, or `/stop` it, then continue in the terminal " +
  "with:\n{command}";
// A turn the owner ran in the terminal, shown in the thread before the reply to his next message.
export const TERMINAL_TURN = "🖥 In the terminal:\n{prompt}\n\n{reply}";
export const TERMINAL_TURN_UNANSWERED = "🖥 In the terminal:\n{prompt}";
// A turn moved with `/terminal`, which the terminal went on with by itself.
export const TERMINAL_TURN_WENT_ON = "🖥 In the terminal, the turn went on:\n\n{reply}";
export const TERMINAL_TURN_WENT_ON_INTERRUPTED =
  "🖥 In the terminal, the turn went on, and you interrupted it.";
export const SHELL_OUTSIDE_SESSION = "`!` runs a shell command inside a session's thread.";
// `/memory` and `/skills` (`loaded.ts`): what a live session has loaded, read only.
export const MEMORY_TITLE = "Memory files loaded ({count}, {tokens} tokens):";
export const MEMORY_LINE = "• {path} · {tokens} tokens";
export const MEMORY_NONE = "No memory file is loaded in this session.";
export const SKILLS_TITLE = "Skills ({count}):";
export const SKILLS_LINE = "• {name} · {about}";
export const SKILLS_NONE = "No skill is available in this session.";
export const LOADED_TOP_LEVEL =
  "`/memory` and `/skills` list what a session loaded, inside its thread.";
export const LOADED_UNAVAILABLE = naming("{agent} does not list what a session loaded.");
export const SHELL_FIRST_PROMPT =
  "Send this session its first prompt before a shell command: the session starts with it.";
/** The effort the turn-end message shows for a model a turn reported takes none. */
export const EFFORT_NOT_SUPPORTED = "not supported";
export const STATUS = "Directory: {directory}\nSession: `{session}`";
// The session's title, when the agent has one, and the root as the owner wrote it before the daemon
// titled it (`rootPrompt`). `quote` is that text, each line marked as quoted.
export const STATUS_TITLE = "Title: {title}";
export const STATUS_PROMPT = "Prompt:\n{quote}";
export const STATUS_STATE = naming("Mode: `{mode}`\n{agent}: `{version}`\nNow: {activity}");
// The line between the two once the thread has a session id. Claude Code leaves a
// session created through the Agent SDK out of the terminal's picker; a fork made in the
// terminal gets an id of its own and a row there (sessions reference, read 2026-10-04; the
// picker listing such a fork measured on CLI 2.1.282). `claude --resume <id>` finds a session
// from any folder since 2.1.223 (same reference): the `cd` chooses where the fork works and
// whose picker lists it. `directory` arrives quoted for the shell, and `command` as the chat's
// code span, whatever the line holds.
export const STATUS_TERMINAL = "Terminal: {command}";
// Under it, while a turn or background work runs here: the terminal would branch the session.
export const STATUS_TERMINAL_TURN =
  "⚠️ A turn is running here: writing in the terminal before it ends splits the session.";
export const STATUS_TERMINAL_TURN_MOVE =
  "⚠️ A turn is running here: writing in the terminal before it ends splits the session. " +
  "`/terminal` moves it there now.";
export const STATUS_TERMINAL_BACKGROUND =
  "⚠️ {counts} still running here: writing in the terminal before it ends splits the session.";
// The repositories below a session's folder that the agent's record of trust does not cover
//: the daemon's own git runs in none of them, and only the agent gives that trust,
// in a terminal. Said after `/bind` and in a thread's `/status`; one line per repository below.
export const UNTRUSTED_REPOSITORIES = naming(
  "{agent} has not trusted these repositories yet, so the thread's header and `/open` show no git " +
    "changes in them. Before you trust one, read its settings and hooks for {agent}: they run " +
    "without asking once it is trusted. To trust it, run its line in the terminal and accept " +
    "the trust dialog:",
);
export const ACTIVITY_IDLE = "idle";
export const VERSION_PENDING = "started, version shown after the first turn";
export const STATUS_BACKGROUND = "Background: `{counts}`";
// The loop card's label for a run, and the one message that says the loop is over.
export const LOOP_RUN = "Scheduled run · {cadence} · run {run}";
export const LOOP_RUN_MANY = "Scheduled run · run {run}";
// `{runs}` is ` · 1 run` or ` · 14 runs`, and nothing when no run was shown.
export const LOOP_ENDED = "Scheduled loop ended{runs}";
// Said when no job believed is recurring: a one-shot reminder is restored on resume and a
// self-paced loop's pending wakeup is not, and the two cannot be told apart.
export const LOOP_STOPPED = new Named(
  "Scheduled task stopped with the session: {agent} may restore it with your next message",
);
export const LOOP_PAUSED =
  "Scheduled loop paused{runs}: it resumes with your next message in this thread";
export const STATUS_LOOP = "Loop {cadence}: {prompt}";
export const STATUS_WORKING = "Working in: {directory}";
// The count `/status` adds to a session's row.
export const RUNNING = "⏳ {counts}";
// The terminal's words for a task that outlives its turn (`· 1 shell still running`, Claude Code
// 2.1.287, read 2026-10-02), and the title of the list of what still runs, with no hourglass.
export const STILL_RUNNING = "{counts} still running";
export const ACTIVITY_BUSY = "running a turn, {queued} queued";
// `/status` sent to the channel (top-level, or a thread that holds no session): the channel's
// folder, then one line per live session, each with a link to its thread.
export const STATUS_CHANNEL_HEADER = "Directory: {directory}";
export const STATUS_CHANNEL_EMPTY = "No session in this channel.";
// The threads past `STATUS_ROWS`, the oldest by their last message.
export const STATUS_CHANNEL_MORE = "+{count} older, not listed";
export const STATUS_CHANNEL_ROW = "{link}: {activity}";
// With a chat that marks a root with its status: the same mark leads the row, in place of the word.
export const STATUS_CHANNEL_MARKED_ROW = "{mark} {link}{since}";
export const STATUS_CHANNEL_WAITING = "waiting for you";
export const STATUS_CHANNEL_BUSY = "busy";
export const STATUS_CHANNEL_IDLE = "idle";
// After `idle`, how long ago the session's last message was written, when that is known.
export const STATUS_CHANNEL_SINCE = " · {ago}";
export const STATUS_CHANNEL_SESSION = "Session"; // the link's label for a session with no title yet
export const STATUS_CHANNEL_BYPASS = " · ⚡ bypass permissions on";
export const STATUS_CHANNEL_PLAN = " · ⏸ plan mode on";
// The channel line of a channel whose folder `/unbind` removed.
export const STATUS_CHANNEL_NO_FOLDER = "Directory: no folder";
export const STATUS_CHANNEL_FOLDER = " · folder {directory}";
export const STATUS_CHANNEL_LINK_FALLBACK = "thread `{thread_ts}`";
export const HELP_OWN = "**pardner**";
export const HELP_RULE =
  "A message that starts with `/` is a command, and one that starts with `!` is a shell command, " +
  "in code or bold too. To send either as text, put anything before it, as in `\\/goal` or `\\!ls`.";
export const HELP_WORDS: readonly Named[] = [
  "`/guide` how pardner works, in a few lines; in the channel or inside a thread",
  "`/help [text]` this list, or only the lines that contain the text; in the channel or " +
    "inside a thread",
  "`/status` in the channel: every session's state; inside a thread: that session's " +
    "directory, mode and the session's values",
  "`/stop` in the channel: every running session, its background tasks and its pending " +
    "approvals; inside a thread: only that session",
  "`/memory` the memory files this session loaded, with their size; inside a thread, refused " +
    "in the channel",
  "`/skills` the skills this session can use, with what each does; inside a thread, refused in " +
    "the channel",
  "`/terminal` move this session to a terminal on the host: a running turn goes on there by " +
    "itself; inside a thread, refused in the channel",
  "`/fork [prompt]` copy this session into a new thread of the channel, as the terminal's " +
    "`/fork` does: the copy keeps this session's settings and starts on the prompt, or waits for " +
    "your first message there; this thread goes on as it was; inside a thread, refused in the " +
    "channel",
  "`/diff` the files this session's repository has changed since HEAD, untracked files " +
    "included, as the terminal's `/diff` lists them; a button per file shares its diff into the " +
    "thread, and once the session edited files a selector shows a turn's edits; inside a " +
    "thread, refused in the channel",
  "`/rewind` go back to an earlier prompt of this session, as the terminal's `/rewind` does: " +
    "pick a prompt, then restore the code, the conversation or both; the replies you went back " +
    "over stay in the thread, marked as removed; inside a thread, refused in the channel",
  "`/next` offer the prompt {agent} suggests after a turn; inside a thread, refused in the channel",
  "`/bind [folder]` the folders {agent} trusts, or bind this channel to one, its path " +
    "relative to the allowed root; in the channel, refused inside a thread",
  "`/unbind` remove this channel's folder: its threads keep working in their own folders and " +
    "a new thread waits for `/bind`; in the channel, refused inside a thread",
  "`/bypass-permissions on|off` run every tool without asking, until `/bypass-permissions off`; it survives a " +
    "restart; during plan mode it says what follows the plan's approval; in a thread it is that " +
    "session's, in the channel it is what new threads start with",
  "`/plan [off]` plan before acting: {agent} proposes a plan and asks you to approve it, though " +
    "shell commands can still run without asking when auto mode is available; `/plan off` " +
    "leaves plan mode; in a thread it is that session's, which does not survive a restart; in " +
    "the channel it is what new threads start with",
  "`/resume [session]` this directory's sessions, or resume one by id or name in the " +
    "thread of your `/resume` message; in the channel, refused inside a thread",
  "`/open [file]` share a file of the session's folder into the thread, where {chat} opens it in " +
    "its file viewer: the files changed in the session alone, or a path or part of a name; inside a thread, refused in " +
    "the channel",
  "`/tag <name>` mark this session's thread with a tag, 1 to 40 letters, digits, `.`, `_` or " +
    "`-`: {chat} shows it on the thread's first message, and {agent} gets it on the session; " +
    "inside a thread, refused in the channel",
  "`/untag` take the tag away, with or without the tag's name after it; inside a thread, refused " +
    "in the channel",
  "`/pin` keep this session's thread at hand: {chat} pins its first message; inside a thread, " +
    "refused in the channel",
  "`/unpin` take the pin off the thread's first message, however it was made; inside a thread, " +
    "refused in the channel",
  "`/delete-thread` delete every message of this session's thread from {chat}, once you confirm; " +
    "the session stays in {agent} and `/resume` lists it again; refused while the thread works " +
    "or waits for you; inside a thread, refused in the channel",
  "`/clean-channel` delete from {chat} the channel's threads and what sits outside them, once " +
    "you confirm; the sessions stay in {agent}; threads in use or pinned stay; in the channel, " +
    "refused inside a thread",
  "`!<command>` run a shell command in the session's folder, as the terminal's `!` does, " +
    "once you click Run; {agent} gets the command and its output and answers; inside a " +
    "thread, refused in the channel",
  "`/pardner [update|restart]` the version that runs and the latest one; `update` offers the " +
    "latest and installs it on your click, once running turns finish; `restart` restarts " +
    "pardner, asking first when work is running; `update` and `restart` in the channel, refused " +
    "inside a thread",
].map(naming);
// The words for an agent that keeps no record of trust: only the `/bind` line differs.
const HELP_BIND_ANY = naming(
  "`/bind [folder]` the folders under the allowed root, or bind this channel to one, its " +
    "path relative to that root; in the channel, refused inside a thread",
);
export const HELP_WORDS_ANY: readonly Named[] = HELP_WORDS.map((word) =>
  word.template.startsWith("`/bind ") ? HELP_BIND_ANY : word,
);
// The sentence that follows a mistyped word's own help line, on the rule its arguments broke.
export const RULE_NO_ARGUMENT = "This word takes nothing after it.";
export const RULE_TAG = "A tag is 1 to 40 letters, digits, `.`, `_` or `-`.";
export const RULE_BYPASS = "Say `on` or `off` after it.";
export const RULE_PARDNER = "Say `update` or `restart` after it, or nothing.";
// `{query}` is what the owner typed, written as the chat's code span.
export const HELP_NO_MATCH = "No command matches {query}.";
export const HELP_AGENT = naming(
  "\n**{agent}** (this session, now). Any other `/name args` runs that command; " +
    "these words above come first.",
);
export const HELP_UNBOUND = naming(
  "\n{agent}'s own commands are listed inside a session's thread.",
);
export const DENY_MESSAGE = "The owner denied this.";
export const SKIP_MESSAGE = "The owner dismissed the question without answering.";
export const APPROVAL_UNPOSTED = naming(
  "pardner could not show this request in {chat}, so nobody approved it.",
);
export const APPROVAL_GONE =
  "This request is no longer pending: the turn ended or pardner restarted.";
export const RESUME_LIST = "Sessions in {directory}, newest first:";
// Shown only by an agent that keeps no list of its sessions.
export const RESUME_UNLISTED = naming(
  "{agent} keeps no list of its sessions, so `/resume` has nothing to pick from.",
);
// Two processes on one session share its file and not its conversation (measured 2026-10-03,
// SDK 0.2.163 beside a host CLI 2.1.288 process): each keeps the session as it loaded
// it plus its own turns, and a later resume continues one of the two branches.
export const RESUME_OK =
  "Resumed **{title}**: your next message continues it. If it is open in a terminal, close it " +
  "there first: while it is open in both, neither sees the other's messages, and a later " +
  "resume keeps only one side's.";
// For a chat that cannot offer the list yet (the relay chat, until the app draws one).
export const RESUME_NO_LIST =
  "Name the session to resume: `/resume <id>` with at least {min} characters of its id, or " +
  "`/resume <name>`.";
export const RESUME_NONE =
  "No session in {directory} has the id or name {target}: `/resume` lists them.";
// `RESUME_NONE` and `RESUME_AMBIGUOUS` for a chat with no list to send the owner to.
export const RESUME_NONE_NO_LIST = "No session in {directory} has the id or name {target}.";
export const RESUME_AMBIGUOUS_NO_LIST =
  "More than one session in {directory} is named or starts with {target}: type more of its id.";
export const RESUME_AMBIGUOUS =
  "More than one session in {directory} is named or starts with {target}: pick one from " +
  "`/resume`.";
export const RESUME_STALE = "This list is out of date: send `/resume` again for a current one.";
export const RESUME_GONE =
  "That session is not in this channel's directory any more: `/resume` lists them.";
export const RESUME_HELD =
  "This thread already holds a session: send `/resume` again in the channel to pick another.";
// What the list is rewritten to after a Resume click, only when it cannot be deleted.
export const RESUME_LISTED = "Resumed {title} in {link}.";
// A session held by any thread of any channel is never resumed a second time; `{link}` is the
// holding thread's permalink (a plain fallback when the chat would not give one).
export const RESUME_ELSEWHERE = "This session is already open in another thread: {link}.";
// The same refusal when the chat says the holding thread's channel is gone: no link to follow,
// and the cleanup is what forgets that channel and frees the session. `{free}` is one of the two
// below, by whether the chat has a control that runs the cleanup at once (`{control}`).
export const RESUME_HELD_UNREACHABLE =
  "This session is held by thread `{thread}`, in a channel the chat no longer reaches. {free}";
export const RESUME_FREE_NOW =
  "{control} frees it now; otherwise the cleanup does within {hours} hours.";
export const RESUME_FREE_LATER = "The cleanup frees it within {hours} hours.";
// `/guide`: how to use the bot, in the owner's words, as parts that `src/core/guide.ts` chooses
// among and joins: a part appears only when the agent and the chat serve what it describes.
// `test/core/commands.test.ts` fails when a word of the daemon is missing from the whole; keep
// the tone plain and every line true of the current behaviour.
export const GUIDE_INTRO = naming(
  "**pardner**\n" +
    "This channel runs {agent} on your Mac, in one folder, and answers you alone. One {chat} " +
    "thread is one {agent} session: a top-level message starts a new one, and a reply inside its " +
    "thread continues it, even days later.",
);
export const GUIDE_START = "**Get started**";
export const GUIDE_BIND_TRUSTED = naming(
  "1. `/bind` lists the folders {agent} trusts, with a Bind button each; `/bind <folder>` " +
    "binds one by its path relative to your allowed root: `/bind my-project`. {agent} must trust " +
    "that folder first: open `{cli}` there once in the terminal and accept. `/bind` works only as a " +
    "top-level message in the channel. `/unbind` takes the folder away again; its threads keep " +
    "theirs.",
);
export const GUIDE_BIND_ANY =
  "1. `/bind` lists the folders under your allowed root, with a Bind button each; " +
  "`/bind <folder>` binds one by its path relative to your allowed root: `/bind my-project`. " +
  "`/bind` works only as a top-level message in the channel. `/unbind` takes the folder away " +
  "again; its threads keep theirs.";
export const GUIDE_FIRST_MESSAGE = naming(
  "2. Write a message in the channel: it opens a session, and its reply appears in a thread of its " +
    "own, growing as {author} works, with a line for each tool it uses. Reply inside that thread to " +
    "continue the same session.",
);
export const GUIDE_COMMANDS = naming(
  "**Commands**\n" +
    "{agent}'s commands start with `/`, as in the terminal: {examples}. They run inside " +
    "a session's thread, where `/help` lists every command that session offers, and `/help <text>` " +
    "filters the list; typed in the channel, `/help` lists pardner's own words instead.",
);
// Joined to the guide's commands section, with `{names}` the agent's new-session commands.
export const GUIDE_NEW_SESSION =
  "{names} is refused inside a thread (one thread is one session): start a " +
  "fresh session with a new top-level message instead.";
export const GUIDE_APPROVALS = "**Approvals**";
export const GUIDE_APPROVALS_AND_QUESTIONS = "**Approvals and questions**";
export const GUIDE_PERMISSION = naming(
  "When {agent} asks permission, the request shows what will run, with **Approve** and " +
    "**Deny**; a very long one shows its start and its end and says how much it leaves out.",
);
export const GUIDE_QUESTION = naming(
  "A question from {author} comes with **Answer**, which opens a short form, and **Skip**.",
);
// The Sessions section, sentence by sentence: `guide.ts` leaves out the tasks and the resume ones.
export const GUIDE_SESSIONS_STATUS =
  "**Sessions**\n" +
  "`/status` typed in the channel lists the folder and every session still live, each linked to " +
  "its thread; inside a thread it shows that session's directory, mode and the session's values. " +
  "`/stop` typed in the channel stops every running session";
export const GUIDE_SESSIONS_TASKS = " and its background tasks";
export const GUIDE_SESSIONS_STOP = "; inside a thread it stops only that one.";
export const GUIDE_SESSIONS_RESUME =
  "`/resume`, typed in the channel only, lists this folder's twenty " +
  "newest sessions, from the terminal too, each with the start of its id and a **Resume** button; " +
  "`/resume <id>` (that start is enough), or `/resume <title>` for a session that has one, resumes " +
  "it in the thread of your `/resume` message.";
export const GUIDE_SESSIONS_LOADED =
  "Inside a thread, `/memory` lists the memory files its session loaded and `/skills` the skills " +
  "it can use, read only.";
export const GUIDE_SESSIONS_FORK =
  "Inside a thread, `/fork <prompt>` copies its session into a new thread of the channel, which " +
  "starts on the prompt while this one goes on, as the terminal's `/fork` does.";
export const GUIDE_SESSIONS_TERMINAL =
  "To continue a session in the terminal, run the `Terminal:` command `/status` shows in its " +
  "thread, or send `/terminal` there, which moves a running turn too. Write from one side at a " +
  "time: a terminal left open does not see what you write here, and is reopened before you " +
  "write there again.";
export const GUIDE_FILES = naming(
  "**Files**\n" +
    "`/open`, sent inside a session's thread, offers the files changed in that session and a search " +
    "over the folder's files; choosing one shares it into the thread, where {chat} opens it in its " +
    "file viewer, with Markdown rendered. `/open <path>` opens that file, and `/open <words>` the file " +
    "whose path contains them, or lists the files that do. The search reads the folder from disk and " +
    "leaves out what `.gitignore` excludes inside a git repository.",
);
// `{size}` is the chat's `fileLimit`, as `1 MB` or `300 bytes`.
export const GUIDE_FILES_LIMIT = "A file over {size} is not opened.";
// For a chat that shares a file but has no picker: `/open <path>` alone. `{size}` is the chat's `fileLimit`.
export const GUIDE_FILES_TYPED = naming(
  "**Files**\n" +
    "`/open <path>`, sent inside a session's thread, sends that file into the thread when a call of " +
    "the session read, created or changed it, or when it is inside the session's folder.",
);
export const GUIDE_FILES_TYPED_LIMIT = "A file over {size} is not sent.";
export const GUIDE_DIFF = naming(
  "**Changes**\n" +
    "`/diff`, sent inside a session's thread, lists the files that differ from HEAD in its git " +
    "repository, untracked ones included, with the lines added and removed; **Diff** on a row " +
    "shares that file's diff into the thread, where {chat} opens it in its file viewer. Once the " +
    "session has edited files, a selector also shows the edits of one turn. It works in a " +
    "repository you trusted.",
);
export const GUIDE_REWIND = naming(
  "**Going back**\n" +
    "`/rewind`, sent inside a session's thread, lists the session's prompts. Pick one to restore " +
    "the code to how it was when you sent it, the conversation to before it, or both; the " +
    "replies you went back over stay in the thread, folded under **Removed by rewind**, and the " +
    "prompt is posted again to send. It waits until nothing runs.",
);
export const GUIDE_NEXT = naming(
  "**Next prompt**\n" +
    "`/next`, sent inside a session's thread, shows the prompt {agent} suggests after a turn, " +
    "with **Send** and **Cancel**: **Send** sends those words as your own prompt. The suggestion " +
    "is forgotten when you send a prompt, a `!command` or a command for {agent}, when a turn " +
    "starts, or when the session closes.",
);
export const GUIDE_BYPASS = naming(
  "**Bypass permissions**\n" +
    "`/bypass-permissions on`, sent inside a session's thread, lets {agent} run every tool without asking in " +
    "that session, until `/bypass-permissions off`; a restart of pardner keeps it. The thread's header shows ⚡ " +
    "bypass permissions on while it is on. Sent during plan mode, it keeps the plan and turns bypass on for " +
    "after you approve it.",
);
export const GUIDE_PLAN = naming(
  "**Plan mode**\n" +
    "`/plan`, sent inside a session's thread, makes {agent} plan before it acts: it proposes a plan " +
    "and asks you to approve it. While it plans, shell commands can still run without asking " +
    "when auto mode is available, and an edit you approve is written. Approving the plan or " +
    "`/plan off` leaves plan mode; with bypass on, the work after the approval runs without " +
    "asking. It belongs to the running session: a restart of pardner or an idle close puts the " +
    "session back in its normal mode.",
);
export const GUIDE_DEFAULTS =
  "**What new threads start with**\n" +
  "Typed in the channel, outside a thread, {words} set what the next threads of that channel " +
  "start with. Each channel keeps its own, and threads already open keep theirs.";
export const GUIDE_TAGS = naming(
  "**Tags**\n" +
    "`/tag <name>`, sent inside a session's thread, marks it: {chat} shows `[name]` at the start " +
    "of the thread's first message, and where {agent} can tag a session it gets the same tag. " +
    "The name is 1 to 40 letters, digits, `.`, `_` or `-`; a new `/tag` replaces the old one. " +
    "`/untag` takes the tag away. A thread whose session has not started yet is marked in {chat} " +
    "alone.",
);
export const GUIDE_PINS = naming(
  "**Pins**\n" +
    "`/pin`, sent inside a session's thread, pins its first message in {chat}, which keeps the " +
    "thread at hand. `/unpin` takes the pin away, however it was " +
    "made. A tag and a pin are independent.",
);
export const GUIDE_SHELL = naming(
  "**Shell commands**\n" +
    "`!command`, sent inside a session's thread, is the terminal's `!command`: pardner shows " +
    "it with **Run** and **Cancel**, then runs it with Bash in the session's folder and shows " +
    "its output; {agent} gets the command and its output, and answers. `/stop` stops a command " +
    "that runs.",
);
export const GUIDE_CLEAN = naming(
  "**Cleaning a channel**\n" +
    "`/clean-channel`, sent in the channel, says how many threads would go and stay and asks " +
    "you to confirm, then deletes them from {chat} with what sits outside them. The sessions stay " +
    "in {agent}: `/resume` lists them again.",
);
export const GUIDE_DELETE = naming(
  "**Deleting a thread**\n" +
    "`/delete-thread`, sent inside a session's thread, asks you to confirm, then deletes every " +
    "message of the thread from {chat}, yours and the bot's. The session stays in {agent}: " +
    "`/resume` lists it again. A thread that is working or waiting for you is not deleted: " +
    "`/stop` it first.",
);
// Joined to the guide only where pardner can update itself (`GuideOffer.updates`).
export const GUIDE_UPDATES =
  "**Updates**\n" +
  "`/pardner` shows the version that runs and the latest one. `/pardner update`, typed in the " +
  "channel, offers the latest version with a button that installs it: running turns finish " +
  "first, then pardner restarts on the new version. `/pardner restart` restarts it without " +
  "installing anything. Both work only while pardner runs as a service.";
export const GUIDE_END = "`/guide` shows this text again.";

/** The line a failed request answers with: it names who failed, and only the code of the failure. */
export function failureReply(error: unknown, names: Names): string {
  const failure = error instanceof ChatError ? error.failure : "bug";
  const text =
    failure === "refused"
      ? CHAT_REFUSED_REPLY
      : failure === "failed"
        ? CHAT_FAILED_REPLY
        : ERROR_REPLY;
  return fill(named(text, names), { error: errorName(error) });
}
