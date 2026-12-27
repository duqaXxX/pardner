# The Electron app: a thread's Git view

Back to [Features](../features.md).

What a thread did on git and on GitHub, in [the thread's column](desktop-thread.md). The bot writes it into the thread's
[`work` field](../architecture/field-messages.md#what-a-thread-did) and the app draws it (`app/pages/panels/git/`).

What this page describes appears only once a Mac is [paired](desktop-pairing.md) by the Electron app's own link.

The functions of this page:

- [The Electron app shows a thread's commits, pull requests and issues in its Git view](#the-electron-app-shows-a-threads-commits-pull-requests-and-issues-in-its-git-view)

## The Electron app shows a thread's commits, pull requests and issues in its Git view

- Test suite: `test/desktop/panels/git.test.ts`, `test/desktop/panels/git.window.ts`, `test/desktop/window/thread-page.window.ts`, `test/desktop/reading/thread-fields.test.ts`, `test/core/work/thread-git.test.ts`, `test/chat/relay/fields-out.test.ts`, `test/chat/relay/inbound-work.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: not run yet: in a thread, ask the bot to commit, push and open a pull request; watch the icon's dot and words follow; press the icon, open a commit's and the pull request's card, and go back with Esc; look at the view in the light and the dark theme

### Details

- The head of every thread has a Git icon, after that of Files where the column has it: in the main
  window, in a thread's own window and beside a viewed file. Its tooltip and its name say the whole account, as in
  `Git: 7 commits · pull request #42 checks running · 2 issues`, or `Git: nothing recorded`. It adds `not pushed` to
  the commits when none of them is, and counts over three pull requests in place of naming them.
- A dot on the icon speaks of the checks of the thread's own open pull requests, those it opened or that hold one of
  its commits: red when one failed, else yellow while one is pending, else green. With none, or no checks, there is no
  dot. A pull request the thread only commented on or reviewed is in the view alone.
- The app also [notifies the end of those checks](desktop-system.md#the-electron-app-notifies-the-end-of-a-threads-checks).
- A press shows the view in the conversation's place, under the same head, with the composer and the activity row under
  it. The view changes while the session works. A thread with nothing recorded reads
  `Nothing is recorded for this thread yet.`
- The view lists `Pull requests` (number, title, checks, review, approvals, `Merged` or `Closed`), `Issues` (number,
  title and what the thread did, as `commented, closed`) and the commits by branch, pushed or not (short hash,
  subject, time). With more than one repository each has its name over it, with its host name in front where two
  hosts have one of that name. The host's own words and sign come from the bot. In a narrow column the pills and
  the time go under the title.
- It lists the newest 30 commits and the newest 30 pull requests and issues, with a line for the rest. While GitHub
  cannot be read, a line says that the states are as last read. Files not committed are not listed.
- The icon again, Esc from anywhere in the panel, the thread's summary or a notification, the search, Files, a task of
  the activity row and a sent message all go back to the conversation, which is as it was. Over Files or an agent's
  view, the icon shows the Git view in their place.
- While the view is shown the thread is not on screen: its replies stay unread.

| A press on | In the main window's column | In a thread's own window, or beside a viewed file |
|---|---|---|
| A pull request or an issue of a repository the channel's view serves | Its card, alone | Its page, after `Open this link?` |
| One of another repository | Its page, after `Open this link?` | The same |
| A commit of a repository the channel's view serves, with or without a code host | Its card, alone | Nothing |
| A commit of another repository | Nothing | Nothing |

- [The channel's view](desktop-github.md) serves the repository of the channel's folder, or those of its direct
  subfolders. A commit's card needs the commit in the channel's own clone of the repository.

- A card opened here is [the `GitHub` tab's](desktop-github.md), with no arrows and no position. Closing it puts the
  keyboard focus back on the row that opened it, so a second Esc leaves the view.
- A pull request or an issue the bot holds no address for has one made from its number on `github.com`; on another
  host its row does nothing. A card of a repository that is not on `github.com` says its host's words, and has a page
  button only where the bot gave an address.
- A thread of a bot of an earlier release reads as having nothing recorded. The iPhone app has no Git view.
