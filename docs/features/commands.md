# Commands

Back to [Features](../features.md).

The functions of this page:

- [`/bypass-permissions`, kept per thread in `state.json` across restarts; at the top of a channel the channel's default (row below); refused in a thread not started yet; `/status`, the turn-end message and the channel row show the mode in force, and a `/bypass-permissions` the agent declined says so](#bypass-permissions-kept-per-thread-in-statejson-across-restarts-at-the-top-of-a-channel-the-channels-default-row-below-refused-in-a-thread-not-started-yet-status-the-turn-end-message-and-the-channel-row-show-the-mode-in-force-and-a-bypass-permissions-the-agent-declined-says-so)
- [`/plan` / `/plan off`, session only in a thread, and at the top of a channel the channel's default (the row below); the turn-end message and the channel list show plan in place of bypass; an `ExitPlanMode` approval shows the plan as text in a code block](#plan--plan-off-session-only-in-a-thread-and-at-the-top-of-a-channel-the-channels-default-the-row-below-the-turn-end-message-and-the-channel-list-show-plan-in-place-of-bypass-an-exitplanmode-approval-shows-the-plan-as-text-in-a-code-block)
- [Plan mode lost with the agent's process: the thread is told, and the app shows the mode the next prompt runs in](#plan-mode-lost-with-the-agents-process-the-thread-is-told-and-the-app-shows-the-mode-the-next-prompt-runs-in)
- [Plan and bypass are two switches: `/bypass-permissions` during plan mode keeps the plan and says what follows its approval, the approval names the mode the session goes on in, and a plan lost before it takes the waiting bypass with it](#plan-and-bypass-are-two-switches-bypass-permissions-during-plan-mode-keeps-the-plan-and-says-what-follows-its-approval-the-approval-names-the-mode-the-session-goes-on-in-and-a-plan-lost-before-it-takes-the-waiting-bypass-with-it)
- [Channel defaults: `/model`, `/effort`, `/bypass-permissions` and `/plan` typed at the top of a channel store what its next thread starts with, in the channel's `defaults` key of `state.json`, and one notice names the three values, and a thread started in that channel runs with them](#channel-defaults-model-effort-bypass-permissions-and-plan-typed-at-the-top-of-a-channel-store-what-its-next-thread-starts-with-in-the-channels-defaults-key-of-statejson-and-one-notice-names-the-three-values-and-a-thread-started-in-that-channel-runs-with-them)
- [`/model` and `/effort` typed in a thread with a value go to the session's own setters once it is idle, not to the agent as typed, and each line that answers them, `/bypass-permissions` or `/plan` carries the thread's `settings`, as does the turn-end message unless newer ones were queued](#model-and-effort-typed-in-a-thread-with-a-value-go-to-the-sessions-own-setters-once-it-is-idle-not-to-the-agent-as-typed-and-each-line-that-answers-them-bypass-permissions-or-plan-carries-the-threads-settings-as-does-the-turn-end-message-unless-newer-ones-were-queued)
- [`/advisor` sets the advisor a channel's next threads start with, typed at its top, and one thread's own, typed inside it; the daemon answers it, the agent never gets it, and a session started again passes the thread's value](#advisor-sets-the-advisor-a-channels-next-threads-start-with-typed-at-its-top-and-one-threads-own-typed-inside-it-the-daemon-answers-it-the-agent-never-gets-it-and-a-session-started-again-passes-the-threads-value)
- [A thread with bypass off runs in the permission mode the owner's Claude Code settings give it; `/status` names it on its `Mode:` line and `/bypass-permissions off` returns to it](#a-thread-with-bypass-off-runs-in-the-permission-mode-the-owners-claude-code-settings-give-it-status-names-it-on-its-mode-line-and-bypass-permissions-off-returns-to-it)
- [A message sent while a turn runs goes to Claude Code at once, which takes it into the running turn or runs it next; a `!command` and a command of Claude Code wait until nothing runs](#a-message-sent-while-a-turn-runs-goes-to-claude-code-at-once-which-takes-it-into-the-running-turn-or-runs-it-next-a-command-and-a-command-of-claude-code-wait-until-nothing-runs)
- [`/stop`: at the top level every session of the channel, inside a thread that session alone; its reply ends like any other and the answer stays in the thread; with no turn running and a background task alive or just ended it closes the agent's process, and the next message resumes the session](#stop-at-the-top-level-every-session-of-the-channel-inside-a-thread-that-session-alone-its-reply-ends-like-any-other-and-the-answer-stays-in-the-thread-with-no-turn-running-and-a-background-task-alive-or-just-ended-it-closes-the-agents-process-and-the-next-message-resumes-the-session)
- [A goal set with `/goal`: each check that fails adds `◯ Goal not yet met… continuing` to its reply and the end adds `✔ Goal achieved (46s · 2 turns · 3.3k tokens)`; `/stop` on a goal answers `Stopped.` with `◎ Goal still active: <condition>`; `/stop` in the channel drops the goals](#a-goal-set-with-goal-each-check-that-fails-adds--goal-not-yet-met-continuing-to-its-reply-and-the-end-adds--goal-achieved-46s--2-turns--33k-tokens-stop-on-a-goal-answers-stopped-with--goal-still-active-condition-stop-in-the-channel-drops-the-goals)
- [What the owner's stop hooks say at a turn's end: `Ran **3** stop hooks`, then why one stopped the session, `⎿ Stop hook error:` and `⎿ Stop hook feedback:` lines, where the turn is](#what-the-owners-stop-hooks-say-at-a-turns-end-ran-3-stop-hooks-then-why-one-stopped-the-session--stop-hook-error-and--stop-hook-feedback-lines-where-the-turn-is)
- [`/status`: at the top level the channel's folder and every thread that holds a session, live or not, newest first, led by its root's status mark (⏳, ✋, ✅ or ❌); inside a thread that session's details, its title, which repositories below it still need trust, its first message before the title](#status-at-the-top-level-the-channels-folder-and-every-thread-that-holds-a-session-live-or-not-newest-first-led-by-its-roots-status-mark----or--inside-a-thread-that-sessions-details-its-title-which-repositories-below-it-still-need-trust-its-first-message-before-the-title)
- [`/resume`: the session list, and resuming one in a new thread by choice or by name; a session already open in a thread has no row and is refused with a link to it](#resume-the-session-list-and-resuming-one-in-a-new-thread-by-choice-or-by-name-a-session-already-open-in-a-thread-has-no-row-and-is-refused-with-a-link-to-it)
- [A session open in a terminal: its running turn waited out, an open terminal asked about once, however often pardner restarts while that terminal runs, its turns shown before the reply; `/terminal` moves the session there, a running turn with it; the `/status` line continues the same session](#a-session-open-in-a-terminal-its-running-turn-waited-out-an-open-terminal-asked-about-once-however-often-pardner-restarts-while-that-terminal-runs-its-turns-shown-before-the-reply-terminal-moves-the-session-there-a-running-turn-with-it-the-status-line-continues-the-same-session)
- [`/fork [prompt]` copies a thread's session into a new thread, which inherits its effort and bypass and starts on the prompt, or is named by the first message sent there; made once a running turn ends](#fork-prompt-copies-a-threads-session-into-a-new-thread-which-inherits-its-effort-and-bypass-and-starts-on-the-prompt-or-is-named-by-the-first-message-sent-there-made-once-a-running-turn-ends)
- [`/diff` per turn: once the session has edited files, a selector adds `T1`, `T2`, ... and a view lists what that turn edited, with a **Diff** that shares only that turn's hunks](#diff-per-turn-once-the-session-has-edited-files-a-selector-adds-t1-t2--and-a-view-lists-what-that-turn-edited-with-a-diff-that-shares-only-that-turns-hunks)
- [`/rewind`: the session's prompts in a list; a pick offers to restore code and conversation, the conversation alone or the code alone (the code ones with the files and lines they change, only when there are some), and a choice that leaves everything as it was; the first prompt offers code only](#rewind-the-sessions-prompts-in-a-list-a-pick-offers-to-restore-code-and-conversation-the-conversation-alone-or-the-code-alone-the-code-ones-with-the-files-and-lines-they-change-only-when-there-are-some-and-a-choice-that-leaves-everything-as-it-was-the-first-prompt-offers-code-only)
- [`/next`: the agent's suggested next prompt, with Send and Cancel; Send sends it as a typed prompt](#next-the-agents-suggested-next-prompt-with-send-and-cancel-send-sends-it-as-a-typed-prompt)
- [A command of Claude Code typed as `/name` is passed through as typed; the daemon answers the ones `docs/limits.md` lists as not offered](#a-command-of-claude-code-typed-as-name-is-passed-through-as-typed-the-daemon-answers-the-ones-docslimitsmd-lists-as-not-offered)
- [Computer use is not offered to a session: Claude Code keeps it for its interactive terminal, and `docs/limits.md` says so](#computer-use-is-not-offered-to-a-session-claude-code-keeps-it-for-its-interactive-terminal-and-docslimitsmd-says-so)
- [`/help` lists the daemon's words at the top level and both sets inside a thread, where `/clear` is refused; a `/word` is read whatever its formatting](#help-lists-the-daemons-words-at-the-top-level-and-both-sets-inside-a-thread-where-clear-is-refused-a-word-is-read-whatever-its-formatting)
- [`/guide`: a short guide to starting a session, approvals, and managing sessions, in the channel a post that stays and inside a thread a message only you see; it names only what the agent and the chat of the running daemon offer](#guide-a-short-guide-to-starting-a-session-approvals-and-managing-sessions-in-the-channel-a-post-that-stays-and-inside-a-thread-a-message-only-you-see-it-names-only-what-the-agent-and-the-chat-of-the-running-daemon-offer)
- [`/memory` and `/skills`: what a session loaded, read only](#memory-and-skills-what-a-session-loaded-read-only)
- [`/login` and `/logout` are never sent to Claude Code: each answers where it is done, on the host, as a post in the channel or as a message only you see inside a session's thread](#login-and-logout-are-never-sent-to-claude-code-each-answers-where-it-is-done-on-the-host-as-a-post-in-the-channel-or-as-a-message-only-you-see-inside-a-sessions-thread)
- [`!<command>` in a session's thread: a Run and Cancel request, then the command runs with Bash in the session's folder, the reply shows its end and last lines, and Claude answers its output; `PARDNER_SHELL=off` turns it off](#command-in-a-sessions-thread-a-run-and-cancel-request-then-the-command-runs-with-bash-in-the-sessions-folder-the-reply-shows-its-end-and-last-lines-and-claude-answers-its-output-pardner_shelloff-turns-it-off)
- [In a session's thread, a `/word` that is no command, and `/` alone: a field with what was typed and the commands it could mean, for the owner alone](#in-a-sessions-thread-a-word-that-is-no-command-and--alone-a-field-with-what-was-typed-and-the-commands-it-could-mean-for-the-owner-alone)

## `/bypass-permissions`, kept per thread in `state.json` across restarts; at the top of a channel the channel's default (row below); refused in a thread not started yet; `/status`, the turn-end message and the channel row show the mode in force, and a `/bypass-permissions` the agent declined says so

- Test suite: `test/agent/claude/sessions/sessions.test.ts`, `test/core/state.test.ts`, `test/core/flows/messages-words.test.ts`, `test/core/flows/setup-bypass.test.ts`
- Probe: P9
- Rests on:
- By hand: none

## `/plan` / `/plan off`, session only in a thread, and at the top of a channel the channel's default (the row below); the turn-end message and the channel list show plan in place of bypass; an `ExitPlanMode` approval shows the plan as text in a code block

- Test suite: `test/core/flows/messages-words.test.ts`, `test/core/flows/messages-status.test.ts`, `test/core/commands.test.ts`, `test/agent/claude/reply/previews.test.ts`, `test/agent/claude/sessions/sessions.test.ts`
- Probe: by hand: plan mode needs a model that proposes a plan
- Rests on:
- By hand: In a thread send `/plan`, then `/status`: `Mode: plan`, and the turn-end message of the next reply starts with `⏸ plan mode on`. Ask for a change: the plan comes as an approval in a code block, with no file path. Approve: the mode returns to what it was. `/plan off` leaves it before that. Not measured, by hand on the dev instance: a crafted plan holding a link `[x](http://example.com)`, a mention `<!here>`, a ``` fence and a heading shows all of it as literal text in the code block and notifies nobody; a plan past the approval limit shows its start, a line with the count not shown, and its end

## Plan mode lost with the agent's process: the thread is told, and the app shows the mode the next prompt runs in

- Test suite: `test/core/flows/plan-lost.test.ts`, `test/chat/relay/inbound-plan.test.ts`, `test/daemon.test.ts`, `test/desktop/thread/session-facts.test.ts`, `test/desktop/thread/head.window.ts`
- Probe: n/a: what a new process starts in is measured in the limits page
- Rests on: `Query.setPermissionMode`
- By hand: Not run yet. In a thread send `/plan on`, then restart the bot with nothing running there: before it goes off the thread gets `Plan mode is off in this session: it ended with Claude Code's process. ...`, and the mode picker and the thread's head stop showing Plan. With `/bypass-permissions on` chosen before the `/plan on`, the line says bypass is off too. Kill the bot's process instead of restarting it: the same line comes when the bot is back.

## Plan and bypass are two switches: `/bypass-permissions` during plan mode keeps the plan and says what follows its approval, the approval names the mode the session goes on in, and a plan lost before it takes the waiting bypass with it

- Test suite: `test/core/flows/plan-and-bypass.test.ts`, `test/core/flows/plan-and-bypass-display.test.ts`, `test/core/flows/plan-lost.test.ts`, `test/agent/claude/requests.test.ts`, `test/chat/relay/fields-out.test.ts`
- Probe: by hand: the approval needs a plan the model writes
- Rests on: `PermissionResult.updatedPermissions`
- By hand: Not run yet. In a thread send `/bypass-permissions on`, then `/plan on`: the line says plan is on with bypass after it, and `/status` shows no bypass. Ask for a change and approve the plan: the next tool runs without asking. Again with `/plan on` first and `/bypass-permissions on` second, the same. With a plan waiting for approval, `/bypass-permissions on` is refused. The card of a plan whose approval leads to bypass has a title that ends in ` · then bypass`, as does its notification. After the approval the thread's head stops showing plan with no new line, and a thread whose bypass is off shows the mode in force as the terminal's status bar words it, as `auto mode on`, and nothing in the plain mode. On a thread on Haiku, note which model the turn-end message of a plan turn names (Sonnet was measured with the alias as the start option, not with the app's choice).

## Channel defaults: `/model`, `/effort`, `/bypass-permissions` and `/plan` typed at the top of a channel store what its next thread starts with, in the channel's `defaults` key of `state.json`, and one notice names the three values, and a thread started in that channel runs with them

- Test suite: `test/core/flows/channel-defaults.test.ts`, `test/core/state.test.ts`, `test/chat/relay/replies-out.test.ts`, `test/core/guide.test.ts`
- Probe: P17
- Rests on:
- By hand: In a bound channel send `/model` with a model of the list, then `/effort high`, then `/plan on`: each answer names all three values (and the advisor while one is set), and `state.json` holds them under the channel. A model or level is checked against the newest model list this run knows (while it knows none, a model is accepted as typed and a level is checked against the agent's own levels): send `/model nonsense` after a thread has run and the answer refuses it, changing nothing. `/bind` keeps the defaults; an agent that names no `/model` or `/effort` offers neither. Send `/bypass-permissions on` after the `/plan on`: the answer says `plan, then bypass`, `state.json` holds `mode: "plan"` with `bypass: true`, and a new thread starts planning, with `/status` showing no bypass until you approve the plan

## `/model` and `/effort` typed in a thread with a value go to the session's own setters once it is idle, not to the agent as typed, and each line that answers them, `/bypass-permissions` or `/plan` carries the thread's `settings`, as does the turn-end message unless newer ones were queued

- Test suite: `test/core/flows/thread-settings.test.ts`, `test/chat/relay/settings-out.test.ts`
- Probe: n/a: the daemon's own words
- Rests on:
- By hand: In a thread send `/model` with a model of the list, then `/effort high`: each answer names the three values and the turn-end message after the next turn shows them. Typed during a turn, a word is made when the turn ends and `/stop` before then drops it. A model or level the session does not take is refused and changes nothing; `/model` with no value is the agent's own, and an agent that cannot set its effort live keeps passing `/effort` through

## `/advisor` sets the advisor a channel's next threads start with, typed at its top, and one thread's own, typed inside it; the daemon answers it, the agent never gets it, and a session started again passes the thread's value

- Test suite: `test/core/flows/advisor.test.ts`, `test/agent/claude/session.test.ts`, `test/agent/claude/advisor.test.ts`, `test/core/state.test.ts`, `test/protocol/bot-state.test.ts`, `test/chat/relay/settings-out.test.ts`, `test/chat/relay/replies-out.test.ts`, `test/desktop/reading/session-settings.test.ts`, `test/conformance/agent.test.ts`
- Probe: P50
- Rests on: `Options.settings`, `Settings.advisorModel`, `Query.applyFlagSettings`
- By hand: At the top of a bound channel send `/advisor` with a model of the list: the answer names the three values and `advisor <model>`, and `state.json` holds the model under the channel's `defaults`. Open a thread: its session starts with that advisor, and `/advisor off` inside it turns it off for that thread alone while the channel's default stays; `/advisor` with no value answers what the thread runs with, and `~/.claude/settings.json` is never written. The answers of `/model`, `/effort`, `/bypass-permissions` and `/plan` end with `advisor <model>` only while an advisor is set; those of `/advisor` always name it, `advisor off` included. A model the list does not hold, and the list's `default` entry, are refused with the list. Restart pardner and send a message: the thread keeps its advisor

## A thread with bypass off runs in the permission mode the owner's Claude Code settings give it; `/status` names it on its `Mode:` line and `/bypass-permissions off` returns to it

- Test suite: `test/agent/claude/sessions/sessions.test.ts`
- Probe: P37
- Rests on:
- By hand: With `permissions.defaultMode` set to `auto` in `~/.claude/settings.json`: `/status` in a thread says `Mode: auto`; after `/bypass-permissions on` then `/bypass-permissions off` it says so again

## A message sent while a turn runs goes to Claude Code at once, which takes it into the running turn or runs it next; a `!command` and a command of Claude Code wait until nothing runs

- Test suite: `test/core/sessions/prompt-during-turn.test.ts`, `test/core/flows/messages-fork-naming.test.ts`, `test/agent/claude/sessions/prompt-replay.test.ts`, `test/agent/claude/sessions/sessions.test.ts`
- Probe: P19
- Rests on:
- By hand: Checked by hand in the chat client of the earlier Slack product; not run on the relay chat

## `/stop`: at the top level every session of the channel, inside a thread that session alone; its reply ends like any other and the answer stays in the thread; with no turn running and a background task alive or just ended it closes the agent's process, and the next message resumes the session

- Test suite: `test/agent/claude/sessions/sessions.test.ts`, `test/agent/claude/sessions/stream.test.ts`, `test/agent/claude/translate.test.ts`, `test/core/flows/messages-words.test.ts`, `test/core/flows/stop-in-flight.test.ts`, `test/core/sessions/stop-unsent.test.ts`
- Probe: P8, P12, P48
- Rests on:
- By hand: Checked by hand in the chat client of the earlier Slack product; not run on the relay chat

## A goal set with `/goal`: each check that fails adds `◯ Goal not yet met… continuing` to its reply and the end adds `✔ Goal achieved (46s · 2 turns · 3.3k tokens)`; `/stop` on a goal answers `Stopped.` with `◎ Goal still active: <condition>`; `/stop` in the channel drops the goals

- Test suite: `test/core/sessions/channel-stop-goal.test.ts`, `test/agent/claude/goals.test.ts`, `test/agent/claude/transcript.test.ts`, `test/agent/claude/session.test.ts`, `test/agent/claude/reply/renderer.test.ts`, `test/core/flows/messages-words.test.ts`
- Probe: P33
- Rests on:
- By hand: Send `/goal the files a1.txt to a20.txt exist, created one per Bash call`, then `/stop` after a few calls: `Stopped.` and the goal line follow; send `hello`: the reply answers it, then shows `◯ Goal not yet met… continuing`, the rest of the files, and `✔ Goal achieved (…)` before the turn-end message; check desktop and iOS

## What the owner's stop hooks say at a turn's end: `Ran **3** stop hooks`, then why one stopped the session, `⎿ Stop hook error:` and `⎿ Stop hook feedback:` lines, where the turn is

- Test suite: `test/agent/claude/goals.test.ts`, `test/agent/claude/transcript.test.ts`, `test/agent/claude/hook-order-sdk.test.ts`, `test/agent/claude/reply/renderer.test.ts`
- Probe: P42
- Rests on:
- By hand: In a bound folder with a project Stop hook that prints `{"decision":"block","reason":"say OSPREY"}` once, send a prompt: the reply shows the two lines between its first answer and `OSPREY`, the count in bold (checked 2026-10-27 on desktop and on iOS); a reason of several lines (a list, a blank line) keeps each line indented under the first and shows a `- ` as written (checked 2026-10-27 on desktop, with the project's docs check); a hook that adds the context `say EGRET` and a second line shows `⎿ Stop hook feedback: say EGRET` with the line indented under it and Claude's answer after, and one that prints `{"continue":false,"stopReason":"enough birds for today"}` shows `⎿ enough birds for today` before the turn-end message (checked 2026-10-27 on desktop)

## `/status`: at the top level the channel's folder and every thread that holds a session, live or not, newest first, led by its root's status mark (⏳, ✋, ✅ or ❌); inside a thread that session's details, its title, which repositories below it still need trust, its first message before the title

- Test suite: `test/core/turn-end.test.ts`, `test/agent/claude/turn-end-git.test.ts`, `test/core/turn-end-git.test.ts`, `test/agent/claude/sessions/sessions.test.ts`, `test/core/flows/messages-status.test.ts`, `test/core/flows/messages-titles.test.ts`, `test/core/sessions/quote.test.ts`, `test/core/state.test.ts`
- Probe: P2, P14
- Rests on:
- By hand: In a thread that has a title, send `/status`: `Title:` shows, and `Prompt:` shows the first message as you wrote it, as a quote; a first message of several thousand characters in one line shows whole in pieces. Then run its `Terminal:` command: the terminal opens the same session. With two idle threads in a channel, send `/status` there: each row starts with the mark its root carries, is named by its session's title and says how long ago it was last active

### Details

- In a thread, `Title:` follows the `Session:` lines when the agent has one, and the text the thread's first message had before the title ends the message: `Prompt:` (only for a chat that replaced the root) and the text as the owner wrote it, in the form the agent receives a message, each line quoted with `> `. A line with no value is left out.
- A channel's row says `waiting for you`, `working` or `idle`, and a thread's `Now:` line says the same. `working` covers a session whose turn runs and one where only a background task runs. A thread's line says `running a turn, 2 queued` while a turn runs, and `waiting for you, 2 queued` while a request waits for an answer. A chat that marks roots shows the mark in place of the word.

## `/resume`: the session list, and resuming one in a new thread by choice or by name; a session already open in a thread has no row and is refused with a link to it

- Test suite: `test/agent/claude/sessions/sessions.test.ts`, `test/core/flows/lists-resume.test.ts`, `test/core/flows/lists-matching.test.ts`
- Probe: P6, P7
- Rests on:
- By hand: Checked by hand in the chat client of the earlier Slack product; not run on the relay chat

### Details

- A thread that already holds a session, live or only stored in `state.json`, refuses a resume.

## A session open in a terminal: its running turn waited out, an open terminal asked about once, however often pardner restarts while that terminal runs, its turns shown before the reply; `/terminal` moves the session there, a running turn with it; the `/status` line continues the same session

- Test suite: `test/core/flows/terminal.test.ts`, `test/core/state.test.ts`, `test/core/flows/messages-terminal.test.ts`, `test/agent/claude/sessions/terminal-background.test.ts`, `test/scenario/terminal-move.test.ts`, `test/agent/claude/handoff.test.ts`, `test/agent/claude/backend.test.ts`, `test/agent/claude/reply/renderer.test.ts`, `test/conformance/chat.ts`, `test/agent/claude/sessions/sessions.test.ts`
- Probe: by hand: needs a terminal on the host
- Rests on:
- By hand: Run on 2026-10-27 (desktop, Haiku, Claude Code 2.1.311), each step below passed with the transcript one chain; not run yet: the `🖥 In the terminal, the turn went on:` message, its form `🖥 In the terminal, the turn went on, and you interrupted it.` and the stopped card after `/terminal` during a command, and the last step below (background work beside the terminal's writing). In a thread, run the `/status` command in a terminal, write there, `/exit`, then write in the thread: the terminal's turn shows first as `🖥 In the terminal:`, then the reply knows it. With the terminal left open and idle, write in the thread: the warning asks once, **Send here** sends and the line reads `Sent here.`; restart the daemon and write again: not asked again for the same terminal, asked again after `/exit` and a new terminal. With the terminal open, **Cancel** reads `Not sent.`, and `/stop` removes the warning with `Not sent.`. Make the terminal run a long command and write in the thread: the message waits under the ⏳ notice, which reads `The terminal's turn ended.` at its end, then the warning. During a long command in the thread, send `/terminal`: the reply ends with the move line, and the given command continues the turn in the terminal by itself. With a background command running, `/status` warns, and `/terminal` asks first: **Cancel** reads `Not moved.`, **Stop them and move** moves. With a background command running in the thread, write in the terminal, `/exit`, then write in the thread: the warning names the command, **Cancel** reads `Not sent.`, **Stop them and send** stops it and the terminal's turn shows first

## `/fork [prompt]` copies a thread's session into a new thread, which inherits its effort and bypass and starts on the prompt, or is named by the first message sent there; made once a running turn ends

- Test suite: `test/core/flows/messages-fork.test.ts`, `test/core/flows/messages-fork-naming.test.ts`, `test/core/flows/messages-fork-last-turn.test.ts`, `test/agent/claude/handoff.test.ts`, `test/agent/claude/session.test.ts`, `test/core/state.test.ts`, `test/core/guide.test.ts`, `test/conformance/agent.ts`, `test/conformance/chat.ts`, `test/docs.test.ts`
- Probe: P43, P46
- Rests on: `forkSession`
- By hand: Checked by hand in the chat client of the earlier Slack product; not run on the relay chat

## `/diff` per turn: once the session has edited files, a selector adds `T1`, `T2`, ... and a view lists what that turn edited, with a **Diff** that shares only that turn's hunks

- Test suite: `test/core/sessions/changes.test.ts`, `test/core/files/diff.test.ts`, `test/core/flows/messages-diff.test.ts`
- Probe: P13
- Rests on: `SDKUserMessage.tool_use_result`
- By hand: A turn that edits the same file as the one before it: each view holds only its own hunks; after `/stop` and a new message, or a restart, the old turns are gone and their view says so

## `/rewind`: the session's prompts in a list; a pick offers to restore code and conversation, the conversation alone or the code alone (the code ones with the files and lines they change, only when there are some), and a choice that leaves everything as it was; the first prompt offers code only

- Test suite: `test/agent/claude/rewind.test.ts`, `test/support/plain-agent.test.ts`, `test/conformance/agent.ts`, `test/core/flows/messages-rewind.test.ts`, `test/core/sessions/rewind-memory.test.ts`, `test/scenario/step-12-rewind.test.ts`, `test/conformance/chat.ts`, `test/agent/claude/real-query-options.test.ts`
- Probe: P44, P45
- Rests on: `Query.rewindFiles`, `Options.enableFileCheckpointing`, `Options.resumeSessionAt`, `Options.resumeDropsTurn`
- By hand: Checked by hand in the chat client of the earlier Slack product; not run on the relay chat

## `/next`: the agent's suggested next prompt, with Send and Cancel; Send sends it as a typed prompt

- Test suite: `test/core/flows/messages-next.test.ts`, `test/agent/claude/translate.test.ts`, `test/agent/claude/session.test.ts`, `test/agent/claude/capabilities.test.ts`, `test/support/plain-agent.test.ts`, `test/conformance/chat.test.ts`
- Probe: P47
- Rests on: `Options.promptSuggestions`, `SDKPromptSuggestionMessage`
- By hand: Run on 2026-11-08 on the dev instance (desktop, Sonnet, Claude Code 2.1.319): after a second turn `/next` offered `fai il commit di test.txt` with **Send** and **Cancel**; **Send** rewrote the offer to the quoted words and started a turn with exactly those words; after a message typed first, **Send** on the earlier offer rewrote it to `Not sent: this suggestion is out of date.` and sent nothing (recorded the same day: no suggestion after the first turn, one about 1.5 to 1.9 s after each later `result`); not run yet: iOS, **Cancel**

## A command of Claude Code typed as `/name` is passed through as typed; the daemon answers the ones `docs/limits.md` lists as not offered

- Test suite: `test/core/commands.test.ts`, `test/docs.test.ts`, `test/core/flows/messages.test.ts`
- Probe: P23
- Rests on: `SDKCommandsChangedMessage`
- By hand: none

## Computer use is not offered to a session: Claude Code keeps it for its interactive terminal, and `docs/limits.md` says so

- Test suite: `test/docs.test.ts`, `test/probe/probe.test.ts`
- Probe: P24
- Rests on:
- By hand: none

## `/help` lists the daemon's words at the top level and both sets inside a thread, where `/clear` is refused; a `/word` is read whatever its formatting

- Test suite: `test/core/commands.test.ts`, `test/core/flows/messages-words.test.ts`
- Probe: P2
- Rests on:
- By hand: not run yet: paste `/status` in inline code and in a code block, on desktop and on iOS: each answers as the word; send `\/status`: it goes to Claude as text

## `/guide`: a short guide to starting a session, approvals, and managing sessions, in the channel a post that stays and inside a thread a message only you see; it names only what the agent and the chat of the running daemon offer

- Test suite: `test/core/guide.test.ts`, `test/core/flows/messages-words.test.ts`, `test/scenario/step-5-words.test.ts`
- Probe: n/a: daemon text
- Rests on:
- By hand: none

## `/memory` and `/skills`: what a session loaded, read only

- Test suite: `test/core/loaded.test.ts`, `test/core/flows/messages-loaded.test.ts`, `test/agent/claude/info.test.ts`
- Probe: by hand: the lists depend on the host's files
- Rests on:
- By hand: Not run yet on `dev`. In a thread, send `/memory`: the list names the `CLAUDE.md` files the session loaded, with sizes. Send `/skills`: each skill shows with a one-line description. In the channel, both answer that they work inside a thread

## `/login` and `/logout` are never sent to Claude Code: each answers where it is done, on the host, as a post in the channel or as a message only you see inside a session's thread

- Test suite: `test/core/commands.test.ts`
- Probe: n/a: daemon words
- Rests on:
- By hand: Send `/login` in the channel and inside a thread

## `!<command>` in a session's thread: a Run and Cancel request, then the command runs with Bash in the session's folder, the reply shows its end and last lines, and Claude answers its output; `PARDNER_SHELL=off` turns it off

- Test suite: `test/core/shell.test.ts`, `test/core/flows/messages-shell-guards.test.ts`, `test/agent/claude/shell.test.ts`, `test/scenario/step-10-shell.test.ts`, `test/conformance/chat.ts`, `test/core/commands.test.ts`, `test/config.test.ts`
- Probe: by hand: a chat client draws the request and the reply
- Rests on: `SDKUserMessage`
- By hand: Run on a dev instance on 2026-10-24, on desktop: `!ls -la` then Run gave one reply with the end line, the code block and Claude's answer under it, and the confirmation of `!echo 'test' > test.txt` showed the command with its quotes as typed. Run on 2026-11-08 on the dev instance, desktop, Claude Code 2.1.319: `!ls -la` in a thread while another thread of the folder ran a 60-second turn asked `Send anyway?` first, then Run, then showed the output; in the busy thread itself it asked Run at once and ran after that turn, as a typed prompt waits; with the session open and idle in a terminal, `!ls` asked `Send here` first, then Run. Not run yet: everything on iOS, Cancel; `!sleep 30` then `/stop`; a command that prints more than 40 lines, and one that prints a single line over 3,000 characters; `!kill -9 $$` (the end line names the signal); a server left in the background (`!python3 -m http.server &`) that still answers after the reply; a command with backticks and `<!here>` in its output, shown as written; iOS smart punctuation on `'` and `"` in a typed command; how many pushes one command makes

## In a session's thread, a `/word` that is no command, and `/` alone: a field with what was typed and the commands it could mean, for the owner alone

- Test suite: `test/core/commands.test.ts`, `test/core/flows/messages-suggest.test.ts`, `test/conformance/chat.ts`
- Probe: P2
- Rests on:
- By hand: Prototypes of the three layouts in a private channel on 2026-10-21 (desktop). Run on the real build on 2026-10-21, desktop: `/mo opus` in a session's thread, a button, then Enter, and a button, then Send. Not run yet: `/mo opus` in the channel, `/` alone with its menu, a word nothing looks like, an Enter from another unknown word, and all of it on iOS; whether the field's Enter works on iOS, how Send looks there, and whether the message rings the phone, are not measured
