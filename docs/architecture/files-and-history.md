# Architecture: files and history

Back to [Architecture](../architecture.md).

The sections of this page:

- [The files of a folder](#the-files-of-a-folder)
- [Claude sharing a file, `DaemonActions`](#claude-sharing-a-file-daemonactions)
- [Changed files of `/diff`](#changed-files-of-diff)
- [Going back with `/rewind`](#going-back-with-rewind)
- [The suggested next prompt with `/next`](#the-suggested-next-prompt-with-next)

## The files of a folder

Which files a folder holds, which of them changed since a thread started and which paths are safe
to read are the core's, in `src/core/files/` (`listing`, `changed`, `read`, `paths`, `waiting`), written
for any chat. The flows use them, and a chat asks for them through `ChatInbound`.

The Files panel's list (`flows/files-panel.ts`) reads the folder from disk, and the changed files
come from git:

- **Repositories.** `listing.repositoriesOf` takes the one holding the folder when
  `SessionManager.repository` finds it usable, else the usable ones at most two levels below it
  (the walk `/bind` uses, which never enters a repository). A repository deeper is not looked up,
  so its files are walked like any folder.
- **The listing.** Inside a repository the files are `ls-files --cached --others
  --exclude-standard`, as the terminal's `@` picker does under `respectGitignore`; elsewhere
  `listing.walkFiles` reads the disk (regular files, no symlinked folder, no `.git`).
  `listing.folderFiles` joins the two within `LISTING_BUDGET` (2 seconds: what is found by then
  is the answer, marked as not complete), and git runs in at most 4 repositories at once. The
  list is made again at each request.
- **Changed files.** The union over the same repositories (`changed.changedAcross`): `status` under
  `--no-optional-locks` plus `diff-tree` from the repository's start commit to `HEAD`. No command
  writes the index, so none can leave an `index.lock` that stops the owner's own `git`.
- **The start commit.** `changed.startCommit` is where `HEAD` was when the thread started, read
  from HEAD's reflog at the thread's start (the provider passes the root's `thread_ts` as epoch
  seconds). It is computed when the list is built and kept nowhere, so a restart gives the
  same answer. A reflog that does not go back that far gives its oldest entry, unless the
  repository was made or cloned since the thread began: then every file counts. With no reflog
  (or one with no entry left) or no commit yet, the list is the uncommitted and untracked files.
  When git fails to read the start, or `diff-tree` from it fails (a start that rewritten history
  removed), the repository gives those files alone and the answer is not complete.

A file is opened by `openPath` (`src/core/files/openable.ts`): the file is inside the
session's folder, or `AgentBackend.touched` says a call of the session named it and ended with no error (an
agent without `touched` opens the files inside the folder alone). Three paths use it with `touched`: a click on a call's line, the Files panel's open and a typed `/open`; the model's
`share_file` calls it with the folder alone. `/diff` reads what it shows through `readOpenable`
(`src/core/files/read.ts`):

- **A click on a call's line.** The chat sends `ChatInbound.openFile(ref, path)` with the `TaskUpdate.path`
  of the line. `flows/open.ts` answers from the thread's entry in `state.json` (its folder and session id),
  so no session is started and no turn is reached. It returns an `OpenedFile` (name, title, bytes, last
  change) or a refusal sentence: `OPEN_TOP_LEVEL`, `OPEN_UNAVAILABLE`, `SHARE_EMPTY`, `OPEN_NOT_OPENABLE` or
  `SHARE_TOO_LARGE`, with the limit from `ChatProvider.fileLimit`.
- **The Files panel.** `ChatInbound.panelFiles(about)` lists the folder the thread works in now: the live
  session's `workingDirectory`, else the agent's `sessionPlace` folder, else the thread's `directory` (the
  channel's folder with no thread), from the daemon's record of `about.channel` and `about.thread`
  alone. The working folder follows the shell's `cd`, so with a thread what is listed is the top of the
  trusted repository that holds it (`trustedRepository(...).root`: a linked worktree's own top, not the main
  checkout's), but never above the channel's folder: a top that is a strict ancestor of the thread's `directory`
  (real paths, on a segment boundary) lists `directory`, so a channel bound to a subfolder of a trusted
  repository (a home that is one) never lists or opens what lies above it; a folder in no repository, or in
  one the owner never trusted, lists the thread's `directory`
  (`topOf` in `flows/files-panel.ts`), and `panelOpen` opens from the same folder. The relay module answers
  a panel request only in a channel of the owner's alone (`PANEL_NOT_ALONE`, `docs/relay-provider-panels.md`). Each file has its size and a changed label: a thread's file is labelled when
  the session wrote it (`AgentBackend.changedBy`, asked with the thread's own `directory` and session; its
  paths are compared after `fs.promises.realpath`, and a path that no longer exists is skipped) or, in a
  repository the agent trusts, when `changedAcross` says it was committed since the session's start; no time
  of a file counts, and an agent with no `changedBy`, or one with no record of the session, labels by git alone, and a record that fails or runs over `WRITES_BUDGET` (4 seconds, `within` the panel's clock) gives no label from it and makes the answer partial.
  A channel's file is labelled when git sees it uncommitted. At most 20,000 entries and
  the chat's `fileLimit` in bytes of the answer; the answer says when it is cut, and also when git failed or
  ran over its time for any repository, when the session's record failed or ran over its time, or when the thread's start could not be read (`startRead: false`, not the null of a session with no start), so that "nothing changed" is never a guess. `panelOpen` reads a
  path by the rule of `openPath` in that folder, with the session's `touched` rule when there is a thread;
  it asks `sessionPlace` for the folder alone (`startedAt: false`), which reads no session info.
- **The channel's repository view.** `ChatInbound.panelGithub(about)` reads the pull requests, the issues and the
  commits of the channel's repository (`about.channel`'s folder alone: a thread in the request changes
  nothing, and a channel whose folder `/unbind` removed gets `PANEL_NO_FOLDER`, a thread's request included). The flow (`src/core/flows/host-panel.ts`) asks the code host module that recognises the
  repository's `origin` ([Code hosts](modules.md#code-hosts)); what follows about `gh` is the GitHub module
  (`src/code-host/github/`). The repository comes from `strictVerdictBy(agent)`: one the agent has not trusted gets
  `PANEL_UNTRUSTED` and no process runs in it, a folder in no repository and with no subfolder that holds a `.git`
  `PANEL_NOT_A_REPOSITORY`, an agent with no
  record of trust `PANEL_NO_TRUST_RECORD` and a lookup that failed `PANEL_TRUST_UNREAD`. The repository gh is
  asked about is the one of `origin` (`git remote get-url origin`, so `url.<base>.insteadOf` applies; read once, within the 20 seconds the repository has for this and its trust lookup): the module's `recognise` gives
  the repository on github.com or null (no origin, a host other than github.com, GitHub Enterprise hosts included, a path of other than two parts, or a character outside what an
  owner (letters, digits, `-`, `_`, not starting with `-`) and a repository (those and `.`, not starting with `-`) hold). With no host that
  recognises it, the repository is served by git alone: the list request answers with its commits, empty `prs` and
  `issues`, `host: null` and as `repository` the host and the whole path `origin` names (`unhostedName`,
  `src/remote-url.ts`: `<host>/<path>`, or `<host>:<path>` for a host with no dot before a path of one part, which a
  released app would otherwise link to github.com; null with no `origin` or for a path), a commit is answered, and an item, the templates and a new issue are refused with `PANEL_NO_REMOTE`. An
  `origin` that `get-url` cannot read while the repository's config holds `remote.origin.url` is
  `PANEL_ORIGIN_UNREAD` (`originUrl`, `src/core/work/git.ts`). A reply of a repository with a host names it in `host`
  (`name`, `change`, `sign`, `issues`). Every gh run names the repository (`--repo <that>`, or the owner and name in a `gh api` run), so gh
  never takes a repository of its own (a fork's `upstream`) and the header, the lists and the issue name one. `gh` runs
  through `runGh` (`src/code-host/github/gh.ts`): `execFile` with no shell, in the channel's folder (never the
  repository's top above it; for a subfolder's repository, in that subfolder's root), `GH_REPO` and the git redirect variables removed, at most 16 MiB on stdout and
  on stderr (the child is killed past it), and killed when `within` ends its 20 seconds. Six gh runs and the git log go at
  once: `gh pr list --repo <target> --state open --limit 50`, three pages of GitHub's REST list `gh api 'repos/<owner>/<name>/issues?state=open&per_page=100&page=<n>' --hostname github.com` (pull requests, which the list holds too, are dropped, the pages are joined with an issue once by number and the first 250 kept, so fewer than 250 when pull requests take slots of the pages; a page that fails leaves the others' issues beside its sentence, the first failed page's), the count `gh api graphql --hostname github.com -f owner=<owner> -f name=<name> -f query=...` (`issues(states: OPEN) { totalCount }`; its failure leaves `openIssues` out and never refuses the panel), the closed issues `gh api 'search/issues?q=repo:<owner>/<name>+is:issue+is:closed&sort=updated&order=desc&per_page=50' --hostname github.com` (a search, since the REST list of closed issues holds the closed pull requests too; read as the REST entries and sorted by `closedAt`, newest first; its failure or refusal leaves `closedIssues` out, adds the error of source `closed` and never refuses the panel; the open pages and this search pass gh a `--jq` filter that keeps what a row reads and cuts each body to 16,000 code points, saying so in `bodyCut`, so a page fits the output cap whatever the texts hold) and `git log -n 30
  --no-show-signature` of the default branch through `runGit` (`origin`'s HEAD, else a local `main` or
  `master`; the ref is written `refs/...` so it is never an option; the branch and the log share one 20
  seconds, the log having what the branch read left. The trust lookup, the read of `origin` and a subfolder's root check share another 20 for each repository (a lookup or a check that never answers is left behind with its refusal), and the look at the channel's folder and the walk that finds whether it has subfolder repositories share 20 of their own, so the worst case is 60: the walk, the repository and the commits. In a folder with its repositories in subfolders it is 20 for the walk, 20 for each group of `GIT_CHAINS` (4) candidates and 20 for the commits; a log cut at its 1 MiB cap drops its last, cut line, and one cut before its first newline is `PANEL_COMMITS_FAILED`). The blob is `{repository, defaultBranch,
  readAt, prs, issues, openIssues?, closedIssues?, commits, errors, host}`: an issue's `comments` is its count, its `status` (optional) the name of its planning status and its `createdAt` and `closedAt` are GitHub's times as text (empty for an open issue, and when the value is null or no string), `openIssues` GitHub's count of the open issues (left out when the count failed, when a page of the list failed, or when the list has none to show beside its error), `closedIssues` issues of the same shape (`[]` when there are none, left out when they could not be read; with no error of source `closed` either, the bot is of before them), a pull request's checks one of
  `passed`, `failing <n>`, `pending <done>/<total>`, `none`, counted over the newest run of each check (`startedAt`; a status
  context by its `context`, a run by its name and workflow; `gh pr checks` keys by the event too, which this JSON does not name), and one run that fails fills `errors` and leaves the others. A
  gh that is missing, signed out (exit 4, or the words of a refused token) or that finds no GitHub host among
  the remotes refuses the whole view (a repository with no code host never reaches gh: its commits are answered), with the exit code and the first line of stderr for the signed out case and never what
  gh printed on stdout. `panelIssue(about, {title, body, by})` runs `gh issue create --repo <target> --title <title>
  --body-file -` in the same folder: the title (1 to 256 characters, GitHub's limit, which the module declares as `titleLimit`; no control character. The core refuses what no host takes before it looks for the repository, and the found host's own limit after) is one argument
  after `--title`, so a title that begins with `-` is still a title (a gh that could not be started is
  `ISSUE_NOT_STARTED`, a timeout or an unreadable answer `ISSUE_UNCONFIRMED`), and the body goes on stdin ending
  with `Opened from Pardner by <by>`; the answer is the number and address in the last line of stdout. Neither
  an issue's text nor anything gh printed is logged.
  A folder with no `.git` entry in it or above it takes its repository from a direct subfolder. The
  candidates come from `repositoryFolders(folder, 1)` (`src/core/files/listing.ts`), the first 20 in
  `compareFolders` order; the look at the channel's folder and the walk share 20 seconds: past them a panel request is `PANEL_ROOT_UNREAD` when the folder itself did not answer and `PANEL_FOLDER_UNREAD` when the walk did not. One counts when `originOf` accepts it and the entry, not followed (`lstat`), is
  the repository's root by device and inode. `panelGithub` resolves all of them, `GIT_CHAINS` at a time,
  answers for the one `about.repository` names, else the first a code host serves, else the first, and adds
  `selected` and `repositories` to the blob. An item, templates or new issue request counts a candidate
  only when a code host serves it. When there are candidates and none counts, the list request and any request that names no repository
  are refused with the refusal of the first candidate by name that is other than `PANEL_NO_REMOTE` and
  `PANEL_NOT_A_REPOSITORY`, else with `PANEL_NO_REMOTE` when one has that, else with `PANEL_NOT_A_REPOSITORY`. The commit, item, templates and issue requests resolve the named
  candidate alone, and one that does not count gets its own refusal. They get
  `PANEL_NO_REPOSITORY_NAMED` when a candidate counts and the request names none, and
  `PANEL_REPOSITORY_GONE` when the name is no candidate (every name, in a folder that is in a repository) or
  the entry is no longer the root, and `PANEL_ROOT_UNREAD` when that check did not answer in time. There gh runs in the subfolder's repository root. The channel's state
  asks `repositoryKinds`: whether a code host serves a repository (`github: true`) and whether one has none
  (`repository: true`). The folder's own repository answers within its 20 seconds; for subfolders the walk and the
  candidates have 20 seconds together, the walk ends once both kinds are found, and what was found stands past them.
  `ChatInbound.panelIssueTemplates(about)` serves the New issue window (#356): through the same `located` check it
  runs `gh api graphql -f owner=<owner> -f name=<name> -f query=<TEMPLATE_QUERY>` once (the owner and name are
  `target`'s parts, variables of the query and never spliced into it, and `-f` keeps `123` a string), which reads
  `.github/ISSUE_TEMPLATE` on the default branch with each blob's `oid`, `byteSize` and `text` and the bot's
  `viewerPermission` (GraphQL's `issueTemplates` does not list issue forms). `src/code-host/github/issue-templates.ts`
  reduces it to the JSON of `IssueTemplates` (`src/chat/seam.ts`): the files in GitHub's order, `config.yml` apart,
  each parsed by `src/code-host/github/yaml-subset.ts` (a subset of YAML, since Node has none: block maps and
  sequences, plain and quoted scalars, `|` and `>` blocks, one-line flow sequences of scalars; anything else
  refuses that file, which is then not offered). A plain scalar resolves as YAML 1.1 does in Ruby's Psych, which
  GitHub reads templates with: `Yes`, `on`, `no`, `off` and `true` are Booleans, `012` and `0x1f` integers, and a
  number keeps its source text (`12.10` stays `12.10`). GitHub refuses a Boolean where it needs a string (a
  dropdown option `Yes`, `label: true`), so such a template is not offered; `required` and `multiple` take the
  Booleans of YAML 1.1. The caps are 64 KiB a file and for the reader, 20 templates,
  50 form elements and 16 levels. The blank issue is allowed unless `blank_issues_enabled: false`, and then for
  Write, Maintain and Admin only, marked `maintainersOnly`. `panelIssue` takes `template` and `answers` too:
  it reads the templates again, refuses a file whose `oid` is not the one named (`ISSUE_TEMPLATE_CHANGED`) and a
  locked one, and for a form `buildBody` (`src/code-host/github/issue-body.ts`) checks the answers (keys are the
  index of an answerable element, values of the type of its control, a dropdown's values among its options:
  `ISSUE_ANSWERS_MISMATCH`; a required field or checkbox option with no answer: `ISSUE_ANSWER_REQUIRED`) and writes
  the body as GitHub does. The template's labels the repository has (`gh label list --repo <target> --limit 1000
  --json name`, only when the template names labels; a failing run is `ISSUE_LABELS_FAILED`, with nothing created)
  and its assignees follow `--title` as `--label <name>` and `--assignee <login>`, each its own argument.
- **Typed `/open <path>`.** In a chat with `fileUpload` the core shares the file through `ThreadChat.share`
  by `openPath` (`flows/words.ts`); `/open` alone answers `OPEN_NEEDS_PATH`, and a path `openPath` refuses
  `OPEN_NOT_OPENABLE`.

The commands of the listing and of the changed files, their measurements (git 2.54.0, 2026-10-05 and
2026-10-06) and each rule of both are in the doc comments of `src/core/files/listing.ts` and
`src/core/files/changed.ts`; the rule of `openPath` is in `src/core/files/openable.ts`.

## Claude sharing a file, `DaemonActions`

What a session's model may ask the daemon to do crosses the agent seam as `DaemonActions`, the
third argument of `AgentBackend.start`, present when the agent declares `Capabilities.daemonActions`.
The tool is the agent module's, what it does is the core's, and the upload is the chat's:

- **The core** builds the actions in `ThreadSession` (`daemonActions`) and passes them only when
  the agent declares the capability and the chat declares `fileUpload` with a `fileLimit` and
  offers `ThreadChat.share`. Its
  `share` (`src/core/sessions/share.ts`) joins a relative path onto the folder the session works
  in (`ThreadSession.workingDirectory`, else the bound folder) and reads it with
  `openPath` (`src/core/files/openable.ts`) under the bound folder (the bound folder alone, with no `touched`), titling it with its path
  from the real bound folder, refuses an empty file, checks the abort signal, then
  calls `ThreadChat.share`. It resolves with a line for the model from `texts.SHARE_*`, naming no
  tool and no chat, and sets the thread's activity line again, as `/open` does after an upload.
- **The Claude module** (`src/agent/claude/daemon-tools.ts`) builds one in-process MCP server named
  `pardner` for each `ClaudeSession`, with one tool for each member present, and adds it to
  `Options.mcpServers`; a `bare` session builds none. The tool is deferred behind tool search and
  carries no annotation. A handler that throws returns an error result with a generic line, and the
  log keeps the error's name alone. The signal an action receives aborts when the session closes.
- **The chat** shares the bytes through the one upload function `ThreadChat.share` and `/open` both
  use, so a file shared by the tool is typed as `/open` types it.

A call is an ordinary tool call to the permission flow: `ClaudeSession`'s `canUseTool` decides
nothing on the tool's name.

## Changed files of `/diff`

`/diff` is the core's (`src/core/flows/diff.ts`); the chat draws a list and shares a file
(`ThreadChat.offer`, `ThreadChat.share`). The word runs git only in the repository the agent's
record of trust names for the session's folder (`SessionManager.repository`); an agent that keeps
no record (`folderTrust` false) does not offer it. A repository still to trust is refused with the
agent's own line (`AgentWords.trust`).

- **The list.** `files/diff.diffStats` compares the work tree with `HEAD` (the empty tree while the
  repository has no commit) with `diff-index --numstat -z --no-renames --no-ext-diff
  --no-textconv`, and adds the untracked files that `ls-files --others --exclude-standard` names,
  counted from their content a chunk at a time (`read.scanOpenable`: one with a NUL byte in its
  first 8,000 bytes is `binary`, one with more text than the chat's `fileLimit` is `large` and
  not counted on, so that a log of several GB cannot hold the list up to its timeout). Paths are from the repository's root, so the totals agree
  with the turn-end message's. Every command runs through `runGit`, under `GIT_TIMEOUT`, with
  `--no-optional-locks` and `--literal-pathspecs`, and none writes the index.
- **The patch.** `files/diff.diffPatch` runs `diff-index -p` for one literal path; an untracked
  file's is a new-file patch written in TypeScript, since `git diff --no-index` exits 1 and
  `runGit` reads that as a failure. A pick carries the session and the path and nothing else; the
  patch is read when the control is used, for a path the tree lists at that moment only. The
  bytes collected are bounded by `ChatProvider.fileLimit`, which the chat declares with
  `fileUpload`; a larger diff is told, not shared. Both
  `diff-index` calls take `--ignore-submodules=dirty`, so no submodule's config or filters run.
- **What a click does.** `diffFlow` runs the picks of one list (the channel and the list's message)
  one after another, so the last click is the last applied, and a failed pick does not stop the
  next. A diff goes into the list's own message (`ThreadList.shown`) when `ThreadChat.fitsList`
  says the chat can draw it there; otherwise it is shared, and the id `ThreadChat.share` answers
  with is kept in memory for the list's next pick to delete with `ThreadChat.unshare`. The list's entry also
  says whether its message shows a diff, so a pick that ends in a refusal, or a file share,
  redraws the list only when it does. A pick refused as stale deletes the file and drops the entry;
  an idle close keeps it, a restart forgets it.
- **The turns.** `ThreadSession` records the `fileChange` of every `call_ended` under the prompt of
  the running turn (`sessions/changes.TurnChanges`), a subagent's calls included, and a turn the
  agent starts itself under the prompt before it. `files/diff.groupEdits`, `statOfEdits` and
  `patchOfEdits` turn those hunks into rows and a patch for files inside the repository. They are
  not stored: a restart, an idle close of the process and a turn typed in a terminal leave none,
  and a change made by a shell command is under `Current` only.

## Going back with `/rewind`

`/rewind` is the core's (`src/core/flows/rewind.ts`); the agent lists the prompts and restores
the files or cuts the conversation, the chat draws two lists and folds messages
(`ThreadChat.offer`, `ThreadChat.fold`). The agent declares `fileRestore` and
`conversationRewind` (either is enough for the word to be offered), the chat `threadLists`.

- **The list.** `AgentBackend.prompts` returns the session's prompts oldest first, each as
  `RewindPoint { id, text, conversation }`; the core hands the chat the newest first. `id` is the
  id the prompt was sent under (`Prompt.id`, the turn's `uuid`). A pick carries the session and
  the prompt id and nothing else; the prompts are read again when a control is used, and an id
  the agent no longer lists is told (`texts.REWIND_POINT_GONE`).
- **The actions.** A pick of a prompt asks `restoreFiles(id, true)` (a preview that changes
  nothing); the code actions are offered when it says `possible` and lists files, and the
  conversation action when `conversationRewind` is declared and `RewindPoint.conversation` is true
  (Claude: not for the session's first prompt, which has no earlier entry to resume at). Restore
  code and conversation restores the files first, on the live session, whose checkpoints they are,
  then cuts. The terminal's Summarize options are not offered: no seam member compacts part of a
  conversation.
- **The cut.** `ThreadSession.rewindConversation` refuses while the session is in use (a turn, a
  request or a background task), and reads in use while it runs; it drops the client and starts the
  agent again with `StartOptions.rewindTo` under one hold of the connect lock, so no queued prompt
  connects between the two. The session id is kept. The agent keeps a cut only once a prompt is
  written after it (Claude: measured 2026-10-29, SDK 0.3.312), so `RewindMemory.cutAt` stays set,
  stored as `pending_cut` in `state.json` so that a restart keeps it,
  and every start asks for it again until a prompt is sent, with the agent's token for the
  conversation as the cut found it (`AgentSession.rewindToken`, `StartOptions.rewindToken`, opaque
  to the core): the agent refuses the cut once someone else wrote to the session, the thread goes
  on without it and the owner is told (`texts.REWIND_DROPPED`). A move to a terminal drops the cut too (and tells the owner,
  `texts.REWIND_DROPPED_TERMINAL`); the turns a terminal wrote are kept by the token alone, since
  the foreign-turn check has no saved message to compare with until the next prompt. `/rewind` lists only the prompts before a cut that waits. `RewindRefused` (the agent could not
  cut there) starts the session without the cut; a refusal when the cut is asked again after an
  idle close is logged and the thread goes on with the whole conversation. The saved message of
  the foreign-turn check and the turns' edits of `/diff` of the dropped prompts are forgotten. What is
  folded and forgotten is the dropped prompts' (the agent's list from the picked one on), found by
  id.
- **The replies.** `sessions/rewind-memory.RewindMemory` remembers, per prompt, the replies its
  turn wrote into (`Reply.posted`, the messages each has posted) and, for a turn the agent
  started, the prompt before it. After a cut the core folds every message from the picked prompt
  on (`ThreadChat.fold(message, texts.REWOUND_TITLE)`), posts the prompt again with `say`, and
  tells the owner. It keeps the last 50 prompts and is handed to the session that replaces a
  closed one, as the goal is, with its replies let go of into ids. Replies are not stored in
  `state.json` (the bot stores only what is strictly necessary): after a restart of pardner the replies of earlier turns are not
  known and are not folded (`texts.REWIND_UNKNOWN_REPLIES`).
- **Claude.** `claude/rewind.ts` reads `getSessionMessages`: the prompts are the user entries
  `promptOf` reads, minus the slash-command records (`<command-name>`); the cut resumes at the
  entry before the prompt (`resumeSessionAt`) and declares the turn it drops (`resumeDropsTurn`)
  only when no prompt follows, since the SDK's guard accepts one turn and refused two (measured
  2026-10-29). Every non-bare session starts with `enableFileCheckpointing`. A start the CLI
  refuses arrives through `initializationResult()` and is `RewindRefused` when a cut was asked.

## The suggested next prompt with `/next`

`/next` is the core's (`src/core/flows/next.ts`); the agent says its guess after a turn (the event
`next_prompt`, said after the turn's `turn_ended` and before the next turn's first event), the
chat draws a list with Send and Cancel. The guess is held in memory only, per thread, in
`Suggestions` (`src/core/suggestions.ts`, owned by `SessionManager`), under a fresh UUID for each.
It is dropped when a message of the owner's enters a session's thread (`route`, at the ticket it
takes before any await), when a turn starts, and when the agent's process closes or starts. An event
that arrives while a turn runs, a prompt is owed (`promptOwed`) or a ticket of the thread is in
flight (`InFlight.has`) is dropped. A chat that declares `nextPromptHint` is also handed the guess (`ThreadChat.suggestNext`) when no turn runs and no prompt is owed, as the core holds it; the relay chat writes it as a text of the bot that the app's composer reads. Send, checked against the stored session id and the held id,
takes the suggestion and a ticket and calls `sendPrompt` in one synchronous step, so the prompt has
its place in the thread's arrival line before a message typed while the offer is rewritten; the
guards of a typed prompt then apply. The offer is no request: no `Holds` entry, root status or
`state.json` field.
