# The relay chat provider: panel requests

A part of [the relay chat provider](relay-provider.md)'s page, for someone changing the code.

## A panel request

A `control` whose content has `panel` (`"files"`, `"github"`, `"issue-templates"`, `"commit"`, `"github-item"`, `"issue"`, `"updates"`, `"update"`, `"usage"`, `"card"`, `"agent"` or `"word"`, with `about: {channel, thread?, repository?}`, ids in hex, except where a word below takes none), or `do: "open"` with an `about` (the Files panel's open),
never reaches `message` or a session. It is handed to
`ChatInbound.panelFiles`, `panelOpen`, `panelGithub`, `panelIssueTemplates`, `panelCommit`, `panelGithubItem`, `panelAgent`, `panelIssue` or `panelWord` beside the inbound's queue, for the channel and thread `about` names:
the core serves it from its own record of them, never from the channel the request came in. The relay
answers a panel request only when the channel it came in has the owner alone as a member, as the module read
the channel's member log (`ownerAlone`, the check of the usage in a work's end, a read of memory with no
round trip): the app writes panel requests in a channel of its own that no other person can join, and this
is the bot's second line of defence for a request in any other channel. Another person in the channel, or a
channel not read yet, gets `PANEL_NOT_ALONE` (`Panels are served only in a channel where you are the one
member.`), with `"session": false`, no `panel` and no blob, for every `panel` word, and the core is not asked.
The `updates` read is the exception to `about`: it is the bot's own state, so its branch sits after the owner check and
before the `about` test, whatever `about` holds, and goes to `ChatInbound.panelUpdates`, which the core serves from
`Updates` and never from npm, with the running work read from the sessions and the agent's titles. Its answer is `updates.json` (its fields, the `relays` of the copy and the optional `declaration` of the newer version included, are in [Updating](setup/updating.md#the-updates-panel)). The profile always names `updates`, whatever the
daemon can serve; a daemon built with no updater has no flow for it, and the request gets `The bot did not run this prompt.`, as for any panel the core has no flow for. The word `update` installs, is served the same way
(to `ChatInbound.panelUpdate`) and carries `expect`, the newer version the app showed, and `restart`, `now` or `wait`, for the work the
restart after the install finds running (any value but `now`, or none, is `wait`): a request whose `expect` is not text is asked as none,
and the core installs the newer version it knows only when it is `expect`, otherwise nothing, so no request names a version to install and a prompt
that waited while the bot was down installs nothing it was not shown. Its answer is `update.json`, the state with an `outcome` (`started`, `stale` or
`refused` with the sentence the owner reads, which also says so when a relay runs from the bot's copy or the services could not be listed: a relay is updated by hand); the install goes on after the answer.
The word `word` carries `text`, a line that only answers with words: `/help`, `/guide`, `/status`, `/memory`,
`/skills`, `/pardner`, or `/context` and `/usage` with no argument. It goes to `ChatInbound.panelWord`, and the answer's
blob is `word.md`; any other line gets `The bot did not run this prompt.` `/context` and `/usage` start a process of the
agent's: `/context` in the folder of the thread's session, only where a session may start there, and `/usage` in the
home folder; neither starts while an update blocks the starts. A report with no answer is answered
`The report got no answer.`, and one not answered in time `The report did not answer in time.`
The word `usage` asks for the account's usage read now. It is the bot's own as `updates` is, so it takes no `about` and no field,
and it goes to `ChatInbound.panelUsage`. The core refuses while an install blocks the starts or another process is updating pardner
(`pardner is updating. Try again in a moment.`) and once the daemon is stopping (`The bot is stopping.`), then reads with
`UsageCache.readNow`: a read already running answers for the request, and one asked for less than 15 seconds after the last
asked read started starts no process and repeats that read's outcome, or counts as read when any read has given limits since
that one started. The answer is `usage.json`, the content a `usage` item would
hold at that moment, encoded as its writer encodes it (see
[The bot's usage and each channel's state](relay-provider-profile.md#the-bots-usage-and-each-channels-state)); the `usage` item itself keeps its
writer's rule. A read that fails, a read that leaves nothing to say, a date the codec does not read and an agent that reports no
limits get `The usage could not be read. Try again in a few seconds.` A relay that refuses the blob gets `USAGE_ANSWER_REFUSED`,
and a blob lost at a restart `USAGE_ANSWER_LOST`.
A malformed
`about` (a channel that is not lowercase hex in whole bytes, a thread that is no message id, a `repository`,
the name of the subfolder a `github` request is about, that is no string of 1 to 255 characters)
gets `PANEL_NO_FOLDER` without asking the core, and a panel the bot does not serve, a `panel` that is no known
word, an `open` with no `path` and a core that throws get `The bot did not run this
prompt.` A channel the core knows whose folder `/unbind` removed gets `PANEL_NO_FOLDER` for its own list and its own open (its threads keep their folders, and theirs are served); the `github` request, `issue-templates`, `commit`, `github-item` and `issue` are the channel's alone, so for them a thread of that channel gets it too (for `issue`, once its title has passed the title check, which answers `ISSUE_BAD_TITLE` first). A `commit` request also carries `sha` (a string, the full hash of a commit the GitHub view's list or a thread's Git view names; one that is missing or is no string gets the same sentence, and the core is not asked), and like `github` it is the channel's alone. A `github-item` request is the channel's alone: whatever its thread, the bot reads the channel's folder or `about.repository`'s subfolder repository. It also carries `item` (`"issue"` or `"pull"`) and `number` (a safe integer above 0; any other kind or number gets the same sentence and the core is not asked); the word `issue` stays the one that creates an issue. An `issue` request also carries `title` and `body` (strings) and, optionally, `by` (a string: the owner's person name, which the bot puts in the issue's last line); one that is missing or is no string gets the same sentence, and the core is not asked. It may also carry `template` (`{file, oid}`, both strings) and `answers` (an object whose values are each a string, a list of strings or a list of booleans); a `template` or `answers` of any other shape gets the same sentence and the core is not asked, so that a malformed one never becomes a blank issue. An `issue-templates` request has no field of its own. The answer is a `control-answer`, `{markdown: "", panel}` (and `modified` for `open`; its thread is in the header: the request's thread, or for a top-level request the request's own id, the thread it starts), with
the result as its one blob: the JSON of the Files panel (`files.json`), of the GitHub view (`github.json`, or `commits.json` for a repository on no known code host), of the New issue window's templates (`issue-templates.json`), a commit's message, files and diffs (`commit.json`), an issue or a pull request with its fields and comments (`github-item.json`), the new issue's `{number, url}` (`issue.json`), a subagent's transcript (`agent.json`, [below](#a-subagents-transcript)) or the file. The answer holds no session
whatever it is, so it carries `"session": false`, as a refusal does: a refusal is the sentence in `markdown`, with
no blob and no row, as the click's. A relay that refuses the blob gives a sentence in the same shape, with
`"session": false` and no `panel`: `SHARE_REFUSED` for a file, `The list of files could not be shared: <reason>.`
for the list (`PANEL_LIST_REFUSED`; `PANEL_HOST_LIST_REFUSED` for the GitHub lists, or `PANEL_COMMITS_LIST_REFUSED`, which names no host, where the blob is `commits.json`, and for a new issue `ISSUE_ANSWER_REFUSED`, which says the issue was created and to check the repository before creating it again). The same holds for a panel answer whose blob is lost at a restart or refused
at a re-put: it goes without its blob, with no `panel` and `"session": false`, and for the list it speaks of the
list, never of `files.json`: `PANEL_LIST_REFUSED` at a refused re-put and `The list of files could not be sent: the
bot lost its copy when it stopped.` (`PANEL_LIST_LOST`, `PANEL_HOST_LIST_LOST`, `PANEL_COMMITS_LIST_LOST`, `ISSUE_ANSWER_LOST`) at a lost blob; the open panel's file keeps its name
(`SHARE_REFUSED`, `FILE_LOST`). The JSON of the GitHub view may carry `host`, the words of
the repository's code host and what it offers, `{name, change, sign, issues}` (`GitHub`, `pull request`, `#` and
true), or `null` for a repository no code host module knows, which has its commits alone; a reader takes GitHub's
words for one without it. The files list is one blob the chat
takes up to its `fileLimit`, counted with the longer `partial: false` as its head: past it the list stops and the
panel says it is partial.

## A subagent's transcript

The word `agent` asks for the transcript of one subagent run. Beside `about` it carries `run`, the string the agent's
line carries in its own content, and optionally `have`, the string of the last answer. A `have` that is no string is read
as none; a request with no string `run` gets `The bot did not run this prompt.`. The request goes to
`ChatInbound.panelAgent`, which holds it until the answer differs from the one `have` names, after the run's end too
([what it answers](architecture/rendering-and-approvals.md#a-subagents-transcript)), so the app sends a new request
after every answer while the window is open. A held request has no turn, and no
drain or restart waits for it. Just before the answer is written the bot checks the channel's members again. A request
whose device was removed, or that the app deleted, is dropped with no answer. A bot that stops answers nothing either, so
the next start says the request cut and the app can ask again. The answer's blob is `agent.json`. A relay that refuses it
gets `AGENT_ANSWER_REFUSED` (`The agent's transcript could not be shared: <reason>.`) and a blob lost at a restart
`AGENT_ANSWER_LOST` (`The agent's transcript could not be sent: the bot lost its copy when it stopped.`).

The profile names `agent` in `panels`, so an app asks only a bot that serves it. It is the eighth name of the eight the
profile's list takes (`MAX_PANELS`).

## A word for the owner alone

The word `word` answers `/status`, `/help` (with a word after it too), `/guide`, `/memory`, `/skills` and a bare `/pardner`
without a message in the channel. Its `text` is the line the owner typed, in place of a fixed word, and it carries `about`. The
profile does not name it, since its list is full (`MAX_PANELS`): the app sends it to a bot that names `files`, as `issue` rides
on `github`. The request goes to `ChatInbound.panelWord`, which reads the line as a command and answers with the text the channel
or the thread would show. It opens no session; `/status`, `/help`, `/memory` and `/skills` in a thread connect its process as they do when typed. The
bot takes these six words and nothing else: any other line, `/bypass on` and `/pardner update` among them, gets `The bot did not
run this prompt.` and nothing runs. The answer's blob is `word.md`, the answer as Markdown. A relay that refuses it gets
`WORD_ANSWER_REFUSED` (`The answer could not be shared: <reason>.`) and a blob lost at a restart `WORD_ANSWER_LOST` (`The answer
could not be sent: the bot lost its copy when it stopped.`).

The app deletes the request and the answer once it has read the answer, and the request when the card is closed before that. What
a run of the app left behind, the next start deletes, with its agent views' and card requests.

## A card request

A `control` with `panel: "card"` sets the bot's [picture, name and
description](relay-provider-profile.md#the-owners-card). It is the bot's own, so it takes no `about`,
and the relay chat module answers it itself: the core is not asked. It carries `card`, an object with
the changed fields among `name`, `description` and `picture`, where a value sets the field and `null`
removes it. `picture: true` means that the picture is the request's one file, a PNG or JPEG that passes
the profile's icon rule. `seed`, optional, has the same shape without `null`: a Mac's copy from before
the bot held a card, applied under `card` only while the bot holds none. The bot checks each value with
the profile's codec and refuses the request whole when one fails, when a field names a file that is not
there or a file is named by no field. Requests apply in the order the bot reads them. The answer comes
as soon as the card is stored, without waiting for the profile: one blob, `card.json`, the card as the
profile will hold it, without the picture's bytes. A refusal is `The bot did not save the picture,
name or description.` A bot whose profile has no `card` field is never asked.
