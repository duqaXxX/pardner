# The Electron app: GitHub

Back to [Features](../features.md).

The GitHub view of a channel and the `Repositories` page of all of them, in the centre column of the Electron app's main
window (`app/pages/panels/github/`).

What this page describes appears only once a Mac is
[paired](desktop-pairing.md) by the Electron app's own link.

The functions of this page:

- [The Electron app lists a repository's pull requests, issues and commits in a view of the channel](#the-electron-app-lists-a-repositorys-pull-requests-issues-and-commits-in-a-view-of-the-channel)
- [A row carries the titles of the threads that worked on it](#a-row-carries-the-titles-of-the-threads-that-worked-on-it)
- [The view of a folder with its repositories in subfolders](#the-view-of-a-folder-with-its-repositories-in-subfolders)
- [The issue and pull request card](#the-issue-and-pull-request-card)
- [The commit card](#the-commit-card)
- [The Electron app's GitHub view ticks items into a message](#the-electron-apps-github-view-ticks-items-into-a-message)
- [New issue](#new-issue)
- [The `Repositories` page lists them for every channel](#the-repositories-page-lists-them-for-every-channel)

## The Electron app lists a repository's pull requests, issues and commits in a view of the channel

- Test suite: `test/desktop/panels/github.window.ts`, `test/desktop/panels/github.test.ts`, `test/desktop/panels/side.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- Over a channel's conversation stand two tabs, `Messages` and `GitHub`, while a bot of the channel says its folder is in
  a repository it trusts, or is in no repository and has one in a direct subfolder. The second tab is `GitHub` when the
  repository's `origin` names github.com and `Git` otherwise. It shows the view in place of the
  conversation and its composer, which stay as they were; the open thread stays beside it. `Messages`, another channel,
  the channel's own name in the sidebar, the sessions board, the [`Repositories` page](#the-repositories-page-lists-them-for-every-channel)
  and a jump to a message (a search result, `Go to #channel`) bring the conversation back. It also comes back when no bot of the channel has a repository any more, and the view
  then stays closed when one names a repository again.
- With several bots in the channel the view asks the first by name, among those still on your devices, whose folder has
  a repository, whatever thread is open, and never on a timer: each time the view appears, when the channel, the bot or the picked repository changes,
  and at `Refresh`. The lists already read of a channel stay while a request waits, and are there when you come back to
  the channel: the view and the [`Repositories` page](#the-repositories-page-lists-them-for-every-channel) read one list
  for each channel. Another bot or picked repository drops them.
- A repository with no code host (no `origin`, or one on another host) has the tab `Git`, and the view holds the
  commits alone, with the line `Requests and issues are not shown: the bot knows no code host for this repository.`.
  In a folder with its repositories in subfolders, such a repository shows the same under the tab's own name. A bot that names its code host gives the
  tabs, the empty line, the marks of the numbers, the line under the lists, the cards, the ticked items and the sentences
  for lists that cannot be read that host's name and word for a pull request; with none of this, as from an older bot,
  they are GitHub's. A link built from a name and a number goes to github.com, for GitHub's repositories alone.
- The view names a repository of no known code host by the host and the whole path of its `origin`, such as
  `gitlab.com/group/project`, with no link. A host with no dot before a path of one part is written with a colon, such as
  `myalias:project`, so that an app of an earlier release does not link it to github.com.
- The view names the repository, else the folder, how old the list is and the default branch, with `Refresh` at the
  right. The repository's name is the link to its page on GitHub, where the bot named one.
- The tabs `Pull requests`, `Issues` and `Commits` carry their counts, and the issues' count is GitHub's number of open
  issues. A count of zero is not shown.
- A pull request shows its title, the pills of its checks, review and draft state, and the line
  `#n · opened by <login> · updated <age> · <head> into <base>`. An issue shows its labels, each tinted with its colour on GitHub, and an open one shows `In progress` before them
  when that is its status on GitHub. A commit shows its subject over its short hash, author and day.
- The Issues tab has `Open`, `In progress` and `Closed` at the left of `New issue`, and starts on `Open` each time the
  `GitHub` tab is opened and on another channel or bot. `In progress` lists the open issues with that status on GitHub. `Closed`
  lists up to 50 closed issues, the last closed first, each line saying `closed <age>` where an open issue's says
  `updated <age>`. A bot too old to read the closed issues has no `Closed`.
- Past the open issues the bot sends, `Open` ends with `Showing the <n> newest of <total> open issues.`. An empty list
  says `No open pull requests.`, `No issues.`, `No issues in progress.`, `No closed issues.` or `No commits.`. A list the
  bot could not read has its sentence above it. The open issues are read in three pages: one that could not be read leaves
  its issues out, and the others stay under the sentence, with no `<total>` line: the tab counts the issues it holds.
- Before anything is read the view says `No files read yet.`. While a request waits it says
  `Waiting for <bot>…`; a bot too old gets `Update the bot to see its GitHub pull requests and issues here.`; an answer
  that is no list says `The GitHub lists could not be read.` over the old lists (another host's name for its
  repository, and `The lists could not be read.` for one of no known host). The bot's refusal takes the place of
  the tabs and lists.
- The repository's name in the head and the number of a pull request or an issue ask `Open this link?` before they
  open. The question shows the address in the form the browser opens, a host with non-ASCII letters as `xn--…`.
  An address that is not `https` is drawn as text.

## A row carries the titles of the threads that worked on it

- Test suite: `test/desktop/panels/github.window.ts`, `test/desktop/panels/owners.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- A pull request, an issue or a commit that a thread worked on has a label under its line: `↳` and the thread's title.
  The app takes it from what the thread's [Git view](desktop-thread-git.md) lists, and asks the bot nothing.
- A press opens the thread in the right column, as a press on a session's row does: a state the channel's filter hides is
  ticked. It ticks nothing and opens no card, and the view stays.
- A title longer than the row is cut. The whole title is in a tooltip, under the pointer and on the keyboard's focus.
- An item several threads worked on has one label for each, the thread with the newest reply first. The threads of every
  bot of the channel count.
- A thread's work counts for the repository it was done in, by its name and the name of its code host. `GitHub` means
  `github.com` alone; the address of another code host is not compared. A repository on no code host the bot knows is
  told apart by the address of its `origin`. Another subfolder's repository gets no label of it.

## The view of a folder with its repositories in subfolders

- Test suite: `test/desktop/panels/github.window.ts`, `test/desktop/panels/github-subfolders.test.ts`, `test/core/flows/github-subfolders.test.ts`
- Probe: n/a: the app and the bot read the repositories with no SDK call
- Rests on:
- By hand: none

### Details

- A channel's folder that is in no git repository, and holds repositories in its direct subfolders, is offered the
  view. [Limits](../limits/relay-chat-app.md#the-github-view) says which subfolders count.
- The lists are of one subfolder's repository at a time: the one you picked, or else the first on GitHub by name, or the
  first of all when none is there. The cards opened from them and `New issue` are for that repository.
- With more than one repository, the repository's name in the view's head is a button (`Choose a repository`). It opens
  a menu of the subfolders' names, with a check on the one the lists are of, so the link to the repository's page is an
  icon beside it (`Open on GitHub`), which asks `Open this link?` too. With one, the head is as for any other folder.
- While the lists of a picked repository are on their way, could not be read or were refused, the name stays a button
  once the bot has listed the subfolders for that channel since the app started. The check is then on the picked one.
- Picking a repository reads its lists, also the checked one when it is not the pick yet. The view goes back to
  `Pull requests` and the issues to `Open`.
- The pick is kept on this Mac, for the channel and the bot, and outlives a restart of the app. Only a choice in the menu
  changes it: while the bot does not list that subfolder, the view shows the first one and the pick stays. Deleting the
  channel removes its pick, and unpairing the Mac removes them all.
- A folder that is itself a repository, or is inside one, is read as before, whatever was picked for the channel earlier.

## The issue and pull request card

- Test suite: `test/desktop/panels/item.window.ts`, `test/desktop/panels/item.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- The title of an issue or of a pull request opens a card over the main window. A pull request's title is text for
  a bot too old to read the card.
- The card opens at once on what the list holds: `#n` and the title, the pills and the line of who opened it and when it
  was updated, and an issue's text, or `This issue has no description.`. The list holds the first 16,000 characters of a
  text, and the card says `This text is cut.` under a longer one. It says `Waiting for <bot>…` until the bot answers.
- With the answer an issue shows `Open`, `Closed`, `Closed as not planned` or `Closed as duplicate`, `In progress` while it is open and that is its status on GitHub, the
  dates, then its labels on a line of their own, tinted as in the list, and `Assignees` and `Milestone` on the next. A pull request's labels
  are shown the same way. A pull request shows `Merged`, `Open` or `Closed`, `Draft`, its
  branches, the dates, `Checks`, `Review` and the lines added and removed.
- Below, a pull request's `Checks` (a mark, the name, which asks to open the check's page, the workflow and the time, or
  `running` or `queued`), `Closed by:` or `Closes:` with the items named, the text or `No description.`, a pull
  request's `Files` and the comments, oldest first, each with its author, its date and a review's state.
- A text or a comment over 16,000 bytes is drawn as plain monospace text in a box of its own. The card says
  `This text is cut.`, `<n> more files` and `<n> earlier comments not shown` for what the bot left out, and
  `The comments are too large to show` for an item whose comments it could not read at all.
- While a pull request shown has a check pending, the card asks the bot for it again every 15 seconds.
- A card opened from [a thread's Git view](desktop-thread-git.md) holds that item alone, and so does one its
  references open.
- A reference of the same repository opens that item's card, with no arrows when the lists do not hold it. Another
  repository's asks `Open this link?`.
- Left, Right, the `Previous` and `Next` buttons move through the list as it was when the card opened: for an issue,
  the list of `Open`, `In progress` or `Closed` it was opened from, and for a reference to an issue, the open ones or
  the closed ones, whichever hold it. The card keeps the
  last 8 items it read until it closes.
- The bar has `Open on GitHub`, `Read from the list at <date and time>` and the place, such as `3 of 17`.
- A card of another code host says `Open on <name>`, `Close the merge request` or whatever that host calls a pull
  request, and writes its sign before the number. One of no known host says `Open in the browser` and
  `Close the change request`.
- `Esc`, `Close the issue` or `Close the pull request`, a change of channel and, with the view drawn behind the card, a
  change of its bot close the card and delete the request that waits with its answer; the end of the pairing closes it
  too. A click on the scrim does nothing.
- A refusal is the bot's sentence; a restart, a request the bot could not read, an answer that is no card and a request
  that did not go say so, with `Read again`.

## The commit card

- Test suite: `test/desktop/panels/commit.window.ts`, `test/desktop/panels/commit.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- In the Electron app a commit's subject in the `Commits` tab opens a card over the main window. The card
  holds the commits the tab showed when it opened, so a newer list does not reorder them.
- The header is the subject, then the short hash, the author and the day, from the list. Below, once the bot answers:
  the message, `Author`, `Committer` when the name or the time differs, `Hash`, `Parents`, the count of the files
  changed and a fold for each file. A merge says `Changes against the first parent.`.
- A commit with one file opens its fold and one with more starts folded. A diff keeps git's lines, tinted by their first
  character, with hidden code points written as their numbers. A file with no diff says why, and a diff, a message or a
  list of files that the bot cut says so.
- A card opened from [a thread's Git view](desktop-thread-git.md) holds that commit alone, with no arrows and no
  place in a list.
- Left, Right, `Previous commit` and `Next commit` move through the commits. The card keeps the last 8 it read until
  it closes, and a move to a commit it does not hold asks the bot for it.
- `Open on GitHub` asks `Open this link?` before it opens. The bar also says the place, such as `3 of 30`.
- `Esc`, `Close the commit`, a change of channel and, with the view drawn behind the card, a change of its bot close
  the card and delete the request that waits with its answer; the end of the pairing closes it too. A click on the
  scrim does nothing.
- While the bot has not answered the card says `Waiting for <bot>…`. A bot too old gets
  `Update the bot to read a commit here.`. A refusal is the bot's sentence; a restart, a request the bot could not read,
  an answer that is no commit and a request that did not go say so, with `Read again`.

## The Electron app's GitHub view ticks items into a message

- Test suite: `test/desktop/panels/github.window.ts`, `test/desktop/composer/ticks.test.ts`, `test/desktop/composer/panel.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- With a thread of the view's bot open, a box ticks into that thread's composer, in the right column. When the column
  shows an agent's view, the tick brings it back to the thread; the thread's Git view stays, over the composer that took
  the item. With no such thread, a box ticks into a composer of its own at the view's foot, whose message starts a new thread of the view's bot; each bot has its own such draft. The
  thread's composer offers [`Send in a new thread`](desktop-composer.md#the-electron-apps-composer-hands-a-task-to-a-bot-you-mention)
  too, as with the [Files panel's](desktop-files.md#the-electron-apps-files-panel-ticks-files-into-a-message) ticks.
- While the Files panel asks the same bot and no thread of that bot is open, the panel holds the new thread's composer
  beside the view: the view draws none, its boxes take no tick and the line over the lists says
  `To tick items here, close Files: it writes the same new thread's message.` Close the panel, or open a thread of the bot.
- A box on each row ticks the item. A ticked item is a chip over the field (`PR #18`, `Issue #4`, a short hash), and
  its line goes under the message's text: `Pull request #18 <title>: <address>`, `Issue #4 <title>: <address>` or
  `Commit <short hash> <subject>`. For a code host other than GitHub the chip of a pull request is its sign and number
  alone, as `!18`, and the line starts with the host's word, as `Merge request !18 <title>: <address>`. An issue keeps
  `#`. The session runs in the channel's folder, so a commit of a subfolder's repository
  names the subfolder: `Commit <short hash> in <subfolder>: <subject>`. A title, a subject or an address is
  sent as GitHub shows it, with three changes: a line break becomes a blank, a character you cannot see is written as its number, `[U+200B]`, and an `@` that starts a word is sent as `\@`, so that a name in a title is not read as a file for the session to open. A message that starts with `/` or `!` takes no ticked item.
- A new thread's composer holds the ticks of one list: of one bot and one folder, or repository. Showing the draft
  drops none. The Files panel's ticks, or another subfolder's, stay as chips and go with the message, and no row here
  shows them ticked. A tick of a row takes their place. A thread's composer keeps the ticks of every list of its bot.

## New issue

- Test suite: `test/desktop/panels/issue.window.ts`, `test/desktop/panels/issue.test.ts`, `test/desktop/panels/issue-templates.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- `New issue` on the view's `Issues` tab opens a window of its own, titled `New issue`, for the channel and its bot.
  A second press for the same channel, bot and repository brings it forward; one for another channel, bot or subfolder's
  repository takes its place. `Esc`
  or the window's close button closes it, and what was typed goes. The window also closes when the pairing ends.
- The window asks the bot for the repository's issue templates once, showing `Waiting for <bot>…` meanwhile. With
  templates or contact links it offers `Choose a template`: each template with its description, `Blank issue` where
  the repository allows it (with `Maintainers only` when GitHub says so) and the contact links, which ask `Open this link?` before they open. A
  template with a field the window cannot fill says `This template needs a field that cannot be filled here.` and
  offers `Open on GitHub`. A bot that lists no templates, or a listing that fails, leaves the plain form.
- The form has `Title`, whose hint names the repository and the credentials that open the issue (`<bot>'s GitHub
  credentials`, or another code host's name there), then `Text`,
  whose last line says `Opened from Pardner by <your name>`. A Markdown template fills both; a form template shows its
  own fields (a line, a text, a menu with `None`, ticks) with `Required` where GitHub asks for an answer, and
  `Choose another template` goes back to the chooser.
- An optional field of a form that the window cannot draw, such as a file upload, stands in its place with its label and
  `Left empty: this field cannot be filled in here.`, as the issue's text will say `_No response_` under that label.
- `Create`, or Return outside a field of several lines, is on once the title and every required field are filled. It
  sends one request: while it waits the window says `Waiting for <bot>…` and nothing more can be sent. The answer is
  the link `Opened issue #n`, and the view reads its lists again; a bot that restarted before answering also has the
  lists read again, since the issue may exist.
- Otherwise the window keeps what was typed and says why: the bot's own sentence, or one of `<bot> restarted before it
  answered. The issue may exist: check the repository before creating it again.`, `<bot> could not read the request. Try
  again.`, `The text is too long to send. Shorten it and try again.`, `Update the bot to create issues from here.`, `The bot no longer reads templates. Choose Blank issue or update the bot.`,
  `The request could not be sent. Check the repository before creating the issue again.` or
  `The bot's answer could not be read. Check the repository before creating the issue again.`
- A window closed while its request waits leaves the request in the hidden channel the panels ask through; the view
  reads its lists again when the answer comes.

## The `Repositories` page lists them for every channel

- Test suite: `test/desktop/panels/github.window.ts`, `test/desktop/panels/repositories.test.ts`, `test/desktop/panels/owners.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- `Repositories`, in the sidebar under `Sessions`, shows the page in the centre column, in place of the conversation. As
  on the sessions board, no channel is chosen in the sidebar, the right column stays on the thread you chose, of any
  channel, and the thread's head has `Go to #channel`.
- Each channel has the pull requests and issues of its repository, from the bot and the subfolder that its own view
  shows. The page and the view read one list for each channel, so what either has read is on the other. A group is
  headed by the repository's name, or the folder's until the bot has named it, and by the channel. Two channels whose
  answers name one repository of one code host make one group. It draws the newest answer, by the bots' clocks, whose
  bot has not refused since. Groups follow the order of the channels in the sidebar. A thread's label under a row counts
  the threads of all the group's channels.
- A channel with no repository has no group, nor has one whose repository has no code host. With no channel left the
  page says `No channel here has a repository.` or `Every repository here is on a host with no module: a channel's Git
  tab reads its commits.`
- The page has the `Pull requests` and `Issues` tabs, with the counts of all the groups, and the issues' `Open`, `In
  progress` and `Closed`, which starts on `Open` each time the page appears. A group whose bot refused counts for
  nothing there. There are no commits and no `New issue`. Groups on hosts that name a pull request differently put
  `Change requests` on the first tab. A group whose bot is too old for the closed issues says
  `Update the bot to see its closed issues here.`
- Each channel's bot is asked when the page appears and when the channel, its bot or its picked subfolder changes, never
  on a timer. A request that still waits is then not sent again. `Refresh` asks every bot, in place of a request that
  still waits. A group is drawn as its answer comes, and shows when its list was read.
- A group whose bot is offline says `<bot> does not answer.` while the page waits for its answer, and when it holds
  none with nothing else to say: a request that failed keeps its own sentence, such as `Not sent.`. The
  last answer the window has read stays under the sentence, with its time. It is held in memory alone: closing the
  window or unpairing forgets it. A bot that goes offline after it answered adds no sentence until it is asked again. A
  refusal takes the place of that group's lists.
- A title opens the card. Leaving the page closes it, and so does the loss of its channel or of that channel's bot. A
  thread's label opens the thread, and the page stays.
- A box ticks into the open thread's composer when that thread is of one of the group's channels and its bot. Otherwise
  it ticks into a channel's new thread composer, the same draft as in the channel's view: that of the first of the
  group's channels, in the sidebar's order, whose composer already ticks a pull request or an issue of that
  repository, else of the first whose composer holds something, else of the first whose bot has not refused.
- Under a group stands the new thread composer of each of its channels that holds something, each under
  `Message #<channel>`, also while a thread of the channel is open. The page draws none for a channel whose composer the
  Files panel shows, and where the ticks would go there the boxes take none.
- What counts as read is as on the sessions board: the page itself reads nothing, and the thread drawn in the right
  column is read.
