# Limits of the relay chat: the thread

Back to [Limits](../limits.md).

The sections of this page:

- [The rows](#the-rows)
- [A thread's title, model and mode, session line and cost in the app](#a-threads-title-model-and-mode-session-line-and-cost-in-the-app)
- [A note on a thread](#a-note-on-a-thread)
- [A thread's status](#a-threads-status)
- [The reply's tool lines](#the-replys-tool-lines)
- [A long block in the thread](#a-long-block-in-the-thread)
- [The files of a message](#the-files-of-a-message)
- [The place of an image in the text](#the-place-of-an-image-in-the-text)
- [A deleted prompt](#a-deleted-prompt)
- [The turn-end message's place](#the-turn-end-messages-place)
- [A scheduled run's line (`/loop`)](#a-scheduled-runs-line-loop)
- [The suggested next prompt](#the-suggested-next-prompt)
- [Hidden characters and line breaks in what a stranger wrote](#hidden-characters-and-line-breaks-in-what-a-stranger-wrote)
- [An image a tool returns (a `Read` of a PNG, a browser screenshot)](#an-image-a-tool-returns-a-read-of-a-png-a-browser-screenshot)
- [A file card's preview](#a-file-cards-preview)
- [A file a call named, opened from its line](#a-file-a-call-named-opened-from-its-line)
- [Messages and replies in rare cases](#messages-and-replies-in-rare-cases)

## The rows

| What differs | In the terminal | From the relay chat | Looked into |
|---|---|---|---|
| The reply's tool lines | A line for each call, with its status; reads, listings and commands fold into one grey line (`Read 1 file, listed 1 directory, ran 1 shell command`) | A line for each call of a reply, written when it starts and updated as it changes; the app folds the finished steps between two texts into one summary line. [More](#the-replys-tool-lines) | [#27](https://github.com/duqaXxX/pardner/issues/27) |
| Skills, agents, messages and written files among the folded steps | A skill, an agent, a message and a Write keep lines of their own beside the folded one (measured 2026-12-22, Claude Code 2.1.354) | They fold into the summary line too, with the bot's notices: each has its row once the line is opened, and a failed step adds `· N failed` in red. [More](#the-replys-tool-lines) | none |
| The words of a summary line for those steps | No words for a skill, an agent or a written file inside the folded line | Pardner's own, such as `Used 1 skill`, `Started 1 agent`, `Wrote 1 file` (an edit too), and `Called 1 tool` for a tool with none. [More](#the-replys-tool-lines) | none |
| A thread's title, model and mode, session line and cost in the app | Read from the session that is open | Each is a message of the bot's own that the app loads with the thread's opening message. [More](#a-threads-title-model-and-mode-session-line-and-cost-in-the-app) | none |
| A thread's title that could not be sent to the app | Not the same case | The bot tries again at the thread's next turn, at a `/status` there or when its idle session closes, and not at a restart of the bot. Until then the thread keeps its older title, or none | none |
| A `!command` cut by a shutdown, a restart or `/terminal` | Not the same case: the terminal runs it itself | The thread says the command stopped, and does not show what it had printed | none |
| A note on a thread | Not a terminal feature | One Markdown note per thread, saved when its field is left, which anyone in the channel can replace. A note saved offline replaces a newer one when it is sent, and two saves at the same moment are not detected. [More](#a-note-on-a-thread) | none |
| A thread's status | Not a terminal feature | `Active`, `To verify`, `To publish` or `Done`, set by hand in the app. Two picks at the same moment keep the later one. [More](#a-threads-status) | none |
| A thread in a window of its own | Not a terminal feature | The desktop app's window of a detached thread has no search of its own, and the Files panel and the GitHub view do not detach | [#563](https://github.com/duqaXxX/pardner/issues/563) |
| A thread's Git view | Not a terminal feature | Lists what the bot recorded: at most the newest 30 commits and 30 pull requests and issues, nothing done by hand or in a terminal, and no uncommitted file. The iPhone app has none. [More](../features/desktop-thread-git.md) | [#709](https://github.com/duqaXxX/pardner/issues/709) |
| A workflow run on two events, in the Git view and in the GitHub view | `gh pr checks` keeps the newest run of each check by name, workflow and event | A thread's Git view keeps them as `gh pr checks` does. The GitHub view's lists and a pull request's card keep one run per name and workflow, since `gh pr list` and `gh pr view` name no event in their JSON: of a workflow's `push` run and its `pull_request` run the later-started one alone counts, so a failure of the other does not show there | none |
| A preview of a call in a thread | One scrollable block | The body is drawn in rows of at most 200 lines, so a selection stops at a row's end | none |
| A Write's summary in the app | `Write(src/a.ts)` and the path again in its summary line (`Wrote 12 lines to src/a.ts`) | The summary line reads `Wrote 12 lines` when the title already shows the path; the bot still sends the whole summary, and the app does not write the path twice | none |
| A long block in the thread | The terminal draws an Edit's whole diff, and a Write's first 10 lines followed by `… +N lines` (measured on Claude Code 2.1.332, 2026-11-27) | A call's preview shows once its row is opened, 4 lines of it until `Show all N lines`; a fenced code block of a message is drawn whole up to 30 lines. [More](#a-long-block-in-the-thread) | none |
| A line past the size of a message | The whole call | The longest of the preview's body, the details, the output and a step's output and input is cut at a line end with `… +N lines`; a single line past the limit is cut between characters and ends with `…`. A line that cannot fit even so is not written | none |
| The files of a message | A pasted image goes in as an image, and a file dropped into the terminal adds its path to the prompt | The bot passes on images of four kinds and saves files of the listed kinds to a private folder of the instance, and one file past a rule stops the whole message. [More](#the-files-of-a-message) | none |
| The place of an image in the text | The terminal writes `[Image #N]` where a pasted image stands, and the text around it is one prompt | The app shows the images as numbered thumbnails above the field, apart from the text, and sends them in that order in `images`; the bot writes `[Image N]` (no `#`) before each. An image has no place inside a sentence. [More](#the-place-of-an-image-in-the-text) | none |
| A message with files while the bot fetches them | Nothing waits | The bot fetches a prompt's files before it reads the prompt. Meanwhile every later message of any channel, an approval's answer included, waits and is read in order once the fetch ends. A fetch has no deadline: a relay that stays connected and never sends the file holds them until the bot restarts | none |
| A deleted prompt | Nothing deletes a prompt of the session: it stays in the transcript and in the session's context | A prompt and its exchange are gone from the relay and from every device. [More](#a-deleted-prompt) | [#109](https://github.com/duqaXxX/pardner/issues/109) |
| The core's card of what still runs, a status on the thread's root | Under the prompt, and in the session's title | Nothing is drawn (the row above the composer lists every open task) | none |
| The turn-end message's place | Under the turn it ends | A message of its own below the reply, written about 0.5 to 1 second after the answer: a message sent in that window, or a word's answer, lands above it. [More](#the-turn-end-messages-place) | none |
| A scheduled run's line (`/loop`) | A grey line `Running scheduled task (Nov 24 10:49pm)` before each run | The bot sends `Running scheduled task` with the run's start as a line of its own before the run's reply; [More](#a-scheduled-runs-line-loop) | none |
| The suggested next prompt | Grey text in the empty prompt box after about 4 turns in 11, which Tab or → turns into text | One guess of the bot's per turn that has one, shown in the empty field of the thread's composer, in the placeholder's colour, while nothing came after it in the thread and this Mac holds no prompt of the thread that the relay did not echo yet; [More](#the-suggested-next-prompt) | none |
| Hidden characters and line breaks in what a stranger wrote | A paste keeps every character it holds; an `@name` in a message opens that file | The app writes each such character in a ticked item, a paste and the suggested prompt as its number, `[U+200B]`, and sends an `@` that starts a word of a ticked line as `\@`. [More](#hidden-characters-and-line-breaks-in-what-a-stranger-wrote) | none |
| An image a tool returns (a `Read` of a PNG, a browser screenshot) | Claude Code draws no image: `Ctrl+O` shows `Read image (113 bytes)` | The app draws a thumbnail of each image under the call's line (in an ended call's open summary), at most 160 points high, and a click shows it in the viewer, which draws it under a name: the path's last part when the call read one image from a `.png`, `.jpg`, `.jpeg`, `.gif` or `.webp` path, else `image-<n>.<ext>`. [More](#an-image-a-tool-returns-a-read-of-a-png-a-browser-screenshot) | [#156](https://github.com/duqaXxX/pardner/issues/156) |
| A file card's preview | The terminal draws no preview of a file | A card shows an icon, the name and the size, and a text file of your own also its first lines. [More](#a-file-cards-preview) | none |
| A scheduled run's turn-end message (`/loop`) | One card that each run rewrites | Each run is a work of its own with a turn-end message: `/loop 5m` writes about 288 a day, and no card gathers the runs | none |
| A reply's text as it is written | The words appear as the agent writes them | A reply's text is shown every 5 seconds while it is written, and its tail about 1 second late: text held for 1 second without a new piece goes out, and so does the text before a call's line and at the turn's end. A pause of 1 second in the middle of a text is one more part. A report turn's text (no prompt) goes out per pause, never every 5 seconds while it flows | none |
| A reply longer than 64 KiB | One growing message | Several parts, each at most 64 KiB of text and cut between characters; the answer that closes the prompt holds the whole text, up to about 1 MiB (next row) | none |
| A reply longer than about 1 MiB | The whole reply | The closing message holds the texts that fit whole and the next one cut at a line end, leaves the rest out, and the app says `This text is cut.` under it. It takes the place of the parts, so what was cut is not shown | none |
| A request to the owner longer than 1 MiB | The whole request | Refused: the core says it could not show it | none |
| Text after a prompt's answer, and a background report | The text joins the reply | The answer of a prompt is one final message, so what comes later is a turn of its own: its text goes out in parts of at most 64 KiB, and the turn ends with one message that holds its texts, cut over 1 MiB. A task's end is a step, a line of its own where it ended, with an agent's card under it (one row, `Report from <type>(<task>)`, when a completed agent's words come with its end) | none |
| A bot that restarted with work open | The terminal's background work dies with the process, and nothing is left on screen | At the end of each reading the bot ends every line an earlier process left open, as `Stopped: the bot restarted` if it still ran, and withdraws its open requests, also for work that finished just before. A bot that never starts again leaves its lines `Running`. A line of a process killed hard can read stopped while Claude Code, orphaned, still works | none |
| A thread whose bot goes off while it works | The terminal's background work dies with the process, and nothing is left on screen | It reads `Bot offline`, with no `Stop`, until the bot is back and says it stopped or is removed in Devices; an app that does not know who is connected reads it `Running`. Meanwhile deleting it warns, its messages stay loaded and it counts as running. The bot read is the session's own: with two bots in one thread and the first one off, it reads `Bot offline` while the other works | none |
| A report turn of text only after a background end | The report follows the end at once | The line closes at the task's end and the report's text lands 1 to 3 seconds later (measured 2026-11-24 on Haiku with a one-line output). The bot names the thread as working until the report turn ends, and for up to 30 seconds more when no report comes | none |
| The notification for work that leaves a background task | The task's report shows in the session when it is written | `Work done` comes when the bot says the work has ended, after the report. If it never says it (the write fails, or the bot stops before the end and does not come back), none comes, also when the report is in the thread | none |
| A background report that arrives while the owner's turn runs | The report and the turn each have their reply | The core guesses which reply a report belongs to, and when it guesses wrong the report's text can end up in the answer of the owner's prompt, or the owner's reply go out as separate texts of the thread with an empty answer. No text is lost. Still to look at with a real agent and the app | none |
| A file a call named, opened from its line | The terminal shows a path as text and the editor opens it | The line carries the path as the agent wrote it (`Read`, `Edit`, `Write`, `NotebookEdit`), and the app shows the file in the viewer from a click on the line. [More](#a-file-a-call-named-opened-from-its-line) | none |
| The size of a file the bot sends | A file of any size | 30 MB (31,457,280 bytes) as one file, for a click, `/open <path>` and `share_file`: a larger one is refused with a sentence, and so is one the relay will not take (its unnamed blobs are bounded per device). The relay keeps each file as long as the message that names it | none |
| A file the owner opened, or the bot shared, while the bot restarts | Not a terminal feature | The copy of a file waiting to be sent is kept on disk beside the bot's state until its message is read back. A restart after the file was put and before its message was queued loses it: a click's prompt reads as cut, and a file row is lost with its turn. A copy lost from disk is sent as the message with a sentence in place of the file | none |

### A thread's title, model and mode, session line and cost in the app

The bot writes each of them as a [field message](../architecture/field-messages.md#a-threads-field-messages), and the app holds them with their thread, which it has whole or not at all. What stays different:

- A thread whose bot never comes back, or whose session is no longer on disk, shows what the messages the app holds say.
- The cost is written with the session line, so after a second person joins the channel it leaves at the thread's next turn.
- A member who joined later and has no key for the messages of that time sees no value from them. When the newest value of a kind does not open or does not read on a Mac, the app shows the newest older one that does. With none, the thread has no title, the session line and cost are those of its newest work's end, and the settings those of the bot's newest answer to a change of them.
- A value the bot could not queue stays at the older one until the bot next writes it.
- A relay whose store went back in time gives an older value until the next write.
- The older values stay on the relay, encrypted, until the thread is deleted: a turn adds one or two small messages.

### A note on a thread

The note is a field message an app writes, encrypted as the channel's messages are and never sent to the agent. Every person in the channel can edit it, from any of their Macs, and the one the relay placed last is the note.

- A note saved while the Mac is offline is shown on that Mac until it is sent, also over a newer note from another Mac, and it replaces that note when it is sent.
- A note that arrived while the field was open is shown first, and a changed field replaces it only with `Keep mine`. Two saves at the same moment are not detected: the later message is the note and the other text is not shown.
- When the newest note cannot be read on a Mac (no key for it, or a content its app refuses), that Mac shows no note button (the pencil) on the thread, so no note is read or written there.
- Switching to another app saves what is typed so far, also in the middle of a sentence. With the link's address open it saves and closes the field, so an address copied from another app is added at the next opening.
- The 500 characters are counted on the Markdown, so a note with many marks or a long link address can be refused while it looks shorter.
- The other note shown with `Keep mine` and `Use theirs`, and the line that shows hidden characters, show the Markdown signs, such as `**done**`.
- Two quotes, lists or code blocks with only an empty line between them are sent as one block. No text is lost.
- The undo history of the field is gone once the field is closed.
- What is typed is dropped when the thread is closed while the field cannot be saved (another note arrived, the text is over 500 characters, the newest note cannot be read), and can be dropped when the app quits or reloads with the field open.
- A note that fails after its thread was closed is not saved and nothing says so. The same holds for a note sent offline whose field was opened again before the relay refused it.
- A click on the pencil in the moment after the relay took your note and before the Mac has read it back can show your own note as another one, with `Keep mine` and `Use theirs`.
- Deleting a thread removes the notes its deleter wrote. A note another person wrote stays on the relay, encrypted, as their messages do, and no app shows it.
- A device stolen and not yet removed can write a note as it can write messages.

### A thread's status

The status is a field message an app writes, encrypted as the channel's messages are and never sent to the agent. No message and no run changes it.

- Two Macs that pick different values at the same moment keep the one the relay placed last.
- A value picked while the Mac is offline is shown on that Mac until it is sent, and it replaces a newer one when it is sent.
- A Mac with no key for the newest value shows the thread as `Active` with `Status` disabled.
- In a channel shared with another person no status is read, your own included, and every thread stays `Active`, as no note is read there either. The app downloads every thread there whole. Sharing a channel is not built yet.
- A device with no [copy of the conversation](../features/desktop-conversation.md#the-electron-app-shows-the-last-90-days-of-the-conversation-at-once-also-with-no-connection) yet downloads at its start the newest status each device wrote in each thread and, whole, each thread with a bot in it that is not `Done` and each where something still runs or waits: until you close them, every session written before statuses existed is downloaded so. A later start takes from the copy what it holds and downloads what came since.
- A thread is shown once all of it has arrived. A thread with many messages appears later than a short one, and one the relay refuses to send stays out, with a spinner in place of the counts of its channel.
- While a thread is `Done` no dot says the bot wrote in it; the dot shows if the thread is taken back. A `Done` set on one Mac does not mark the thread read on another, which may then show the dot for replies read on the first.
- The relay reads no status. It does see which threads have a status field, so it knows that a thread with none is `Active`. A relay that watches what the app asks also tells a `Done` thread from one that is not. It cannot tell `Active`, `To verify` and `To publish` apart.
- A pick that fails after you have moved away is taken by the first window that then shows the thread's status. A window that had shown it before the failure says `Not saved.`; one that had not, such as a window just opened, says nothing and shows the saved value, and no other window says it afterwards.
- `Not saved.` stays until your next pick, so it can stand beside a value another Mac saved meanwhile: it is about the pick that failed.
- The older values stay on the relay, encrypted, until the thread is deleted.
- A relay that refuses to send a thread's messages leaves the spinner on that channel's counts until a new message of the thread, `Retry` or a restart.
- A relay that accepts a request for a thread's messages and never answers keeps that spinner too. When this happens at the app's start to a thread the device's copy does not hold, the start screen stays for as long as the relay does not answer.
- After the relay is restored from a backup, some notifications are not raised until its positions pass those the app had seen.
- The menu bar panel, reloaded while a thread is on its way, shows the disconnected icon until the thread has arrived.

### The reply's tool lines

A line for each call of a reply, as a `line` when the call starts and a `line-change` when what it says changes. The bot's notices (a task's end, a message between agents, a resume) are lines too, called steps. The app folds the finished steps between two texts of the bot into one summary line, with an icon for each kind it holds and a count for each sentence (`Read 2 files, ran 3 shell commands, finished 1 agent`, carried in each line's `fold`), in the order the kinds and the sentences first appear. `Read N files` and `Ran N shell commands` are the terminal's words: `ls` is one of the shell commands here, where the terminal words it `listed 1 directory` (measured 2026-11-26, Claude Code 2.1.332). A failed call counts in its group and in `· N failed`, as the terminal counts it (`· 1 failed`); a call you denied and one that reads `Stopped` count in the group alone, and an agent's failure counts once, on the step of its end.

The other sentences are Pardner's own: `Used N skill`, `Started N agent`, `Wrote N file` (an edit too), `Received N message`, `Finished N agent`, `Stopped N agent`, `Resumed N agent`, `N agent waiting on background work`, `Finished N background command`, `Stopped N background command`, `Finished N task` and `Called N tool`. A running or waiting call (an agent's launch runs as long as the agent does), a call with a failed hook under it, a call that returned an image, a compaction's line, a hook's card and the record of answered questions keep their own rows.

A line is written for as long as its reply lives: a background task that ends after the answer closes its line, and a reply with no prompt (a scheduled run) writes lines with no prompt named. A line your `/stop` cut ends as an error reading `Stopped` (the agent's own rejection text is not shown); one cut any other way (the move to the terminal, a task Claude stopped itself) reads `Stopped` as complete, one whose task runs on `Running in background`, which the app shows as an icon

### A long block in the thread

A fenced code block of a message is drawn whole up to 30 lines. A longer one shows its first 24 lines and a footer, `Show all N lines`, which opens it in place (the footer then reads `Show less`); the copy button copies the whole block while it is closed. A call's preview, a diff or a new file, shows once its row is opened: 4 lines, each on one line cut with an ellipsis, and the same footer when it has more, or `Show K of N lines` when the bot sent K of the file's N lines (it sends at most 200 lines of a new file). Under an opened preview of a file that its head can open stands `Open file`. The open state of a footer is kept while the app runs, and every block is drawn closed after a restart. Approval cards, the file window, images, tables and message text are not folded

### The files of a message

The bot passes on JPEG, PNG, GIF and WebP images (7,500,000 bytes and 8000 pixels a side at most, read from the image's own header; 10 images and 15 MiB of images in a message) and, saved to a private folder of the instance, any `text/*` file, PDF, JSON, XML, YAML, JavaScript, shell, SQL, TOML, notebook, `.xls`, `.xlsx`, `.docx`, `.pptx` and zip file, and an `application/octet-stream` file whose bytes are UTF-8 with no NUL byte, 100 MiB at most each. One file past a rule stops the whole message and the files saved of it are removed (a file a failed write cut short stays until the sweep); the answer in the thread says why, and which file when one file is refused (a message with too many images, or images too heavy together, names none). A size over its limit reads larger than the limit: where both would print as the same megabytes, bytes are printed. The saved files stay 3 days, and the folder is swept at start and every 6 hours. An image goes into the prompt after the text, each after its `[Image N]`, in the order of the app's list; one the list does not name goes after those, with no number. The terminal's own order of text and images was not measured

### The place of an image in the text

The app holds an image as a file of the draft and shows it as a thumbnail in the row above the field, numbered from 1 by its place among the images; the text has no mark for it. The message carries the images in the order of the row, in `images` with the name and the digest of each, and the bot writes `[Image N]` before each image, so the agent's "Image 2" is the second thumbnail. The same list goes in a text to people. A picture pasted, dropped or picked with `Attach a file` follows the same rule. What this leaves out:

- The position of an image inside a sentence is gone: the images go after the text, as a list.
- `Remove` is the only way to take an image out. Backspace and Delete do not touch it, and Undo does not bring a removed image back (the bytes are freed at once).
- After a failed send the text comes back and the images do not: the files are released on the answer, as every file is.
- The message's own row in the thread shows its images with no numbers, and its text no longer says `[Image N]`: the agent's numbers are found by counting the thumbnails.
- A picture the page cannot decode (a TIFF, a HEIC) stays a chip with its name, as before, and is sent as a file.
- Closing the composer window while a picture is being read or handed to the store loses that picture, as for any file.

### A deleted prompt

A prompt and its exchange are gone from the relay and from every device. The agent's session still holds the prompt in its context, and the transcript Claude Code keeps on the bot's machine is not touched (Claude Code removes it by its own retention); a session open in a terminal at the same time goes on. The bot ends the session of the thread or channel that was deleted, a turn in progress with it

### The turn-end message's place

A message of its own below the reply, written about 0.5 to 1 second after the answer. A message sent in that window, or a word's answer, lands above it. A work's length is a line of its own after the turn's last row in the thread column (`Worked for 9s`), where the terminal writes it, a reply of calls alone included; under a word's answer in the conversation it stays beside the time of the head of the bot's reply (`1:59 · worked for 9s`), or on a line of its own when that row has no head. The session's values show in the thread panel's second row, with `API` and the session's estimated cost when the account has no plan; the plan with its 5-hour and weekly limits shows in one box per account at the foot of the app's sidebar and in the account's line in Settings, Bots, as of the bot's newest read (during a work, at a turn's end or at a refresh from the sidebar), not live; a second member of a channel stops the cost from being written there (the limits come from the bot's usage, which is the owner's own space). The cost is the agent's estimate at list price, shown only for an account with no plan; usage credits and the organization's spend are not shown

### A scheduled run's line (`/loop`)

The bot sends `Running scheduled task` with the run's start as a line of its own before the run's reply; the app, the relay chat's one reader, draws it small and grey as `Scheduled task started at 22:49`, with the run's start in the Mac's zone and time format (`/loop 5m` writes about 288 a day, each beside a run's reply). A run that starts while a turn runs in a terminal has none: the terminal's turns show in the thread at the next message from the app. A run the Claude module misses (a recording with no `command_lifecycle`) is an ordinary reply, as before.

### The suggested next prompt

One guess per turn, which the bot writes in the thread's `next` field, is shown in the empty field of the thread's composer, in the placeholder's colour, while nothing came after it in the thread and this Mac holds no prompt of the thread that the relay did not echo yet; Tab, or → in the empty field, puts it in the field, a typed letter replaces it and Return on the grey text sends nothing. Only the app of the bot's owner shows it. It stays until another message lands, with no time limit, so it shows too when an old thread is opened. The words stay in the relay's journal, sealed, for the relay's life. A guess that starts with `/` or `!` is filled the same way, and Return then sends it as a word of the daemon or a confirmed shell command. A turn a cron run starts within about 1.5 seconds of another's end can leave the earlier guess showing until the run's first message.

### Hidden characters and line breaks in what a stranger wrote

A ticked item's title, a pasted or dropped text and the bot's suggested prompt can carry characters that draw nothing: a zero-width space, a bidirectional control, a tag character, a variation selector. A person reading the draft cannot tell them from the text, and the session reads them. The app writes each one as its number (`[U+200B]`) and sends the number, so that what is drawn is what is sent; a suggested prompt that holds one is not offered. A joiner or a selector stays only where it draws a letter or a picture: inside an emoji (a joiner between pictographs, one selector after an emoji base), or a joiner between two letters of an Arabic, Syriac or Indic word (the first may be followed by a mark, so a joiner after a virama and before a letter stays). Three cases are written as numbers although a word may need them: a joiner at the end of a word or after a virama with no letter after it, an ideographic variation selector and a Mongolian selector. One case is accepted as it falls: a joiner between two letters of those scripts stays, and a joiner in each gap of a word can carry one bit per gap, which no test can tell from a Persian or Hindi word. An `@` that starts a word of a ticked line is sent as `\@`, since the terminal's `@` expands a file; an `@` inside a word (an address) is left alone. A line break in a ticked item's text becomes a blank. In a code span the bot draws, a line break or another control character is written `\n` or `\u{..}`, so a folder named with a real line break and one named with a backslash and an `n` look alike (accepted). A message that starts with `/` or `!` and has a ticked item is refused.

### An image a tool returns (a `Read` of a PNG, a browser screenshot)

The app draws a thumbnail of each image under the call's line (inside the summary line once the call has ended), at most 160 points high, in a row that wraps to a new line when they do not fit the column, and a click shows it in the viewer, which draws it under a name: the last part of the path when the call read one image from a path ending in `.png`, `.jpg`, `.jpeg`, `.gif` or `.webp`, else `image-<n>.<ext>`. Each image is one sealed file on the relay for as long as the relay keeps files, whatever the file's use, and the owner's other devices and every member of the channel fetch and decode it when the line comes on screen (a thumbnail streams its blob and new messages still reach the app ahead of its next chunk). An image a subagent's call returned is not sent. An image over 30 MB and one the relay refuses are not sent either, and the bot logs them. A restart of the bot while an image is sealed and not yet appended loses that image and leaves the line; a blob the relay no longer has draws the file's card (name and size), and the viewer reads `This file can no longer be read.`.

### A file card's preview

A card shows an icon, the file's name and its size. A `.txt`, `.md` or `.csv` file of UTF-8 text, up to 20 MiB, from an active device of your own account, your bots included, also shows up to 12 of its first lines. Every other file keeps the icon, a PDF and a Word file included, as does a file of another member's bot or device

### A file a call named, opened from its line

The line carries the path as the agent wrote it (`Read`, `Edit`, `Write`, `NotebookEdit`), and the app shows the file in the viewer from a click on the path in the line's title or, on a row with a preview, on the `Open file` under it. A click opens only a file that a call of the session read, created or changed, or one inside the session's folder; any other path, `..` out of the folder included, is refused with a sentence. A call of a subagent has no line and no link, but `/open <path>` typed with that path opens it. A path is left out of its line when it is over 4096 bytes (measured escaped, as written in the message) or when the line cannot fit the message with it. The link is drawn only on a finished call (`complete`) of one of your own bots: a running, failed or denied call, and another person's bot's line, show the path as text. Each click asks the bot again and reads the file as it is then; the viewer shows one file at a time over the conversation, and `Open in a window` opens one window per path and thread; it says `Changed after this call` when the file's change time is later than the end of the line you clicked (both times are the bot's clock), draws a `.md` file of up to 256,000 bytes as Markdown and any other text as monospace text, and draws PNG, JPEG, GIF and WebP bytes as images. Any other file (a PDF, an Office file, a zip) is shown by name, type and size, and for the extensions [the viewer lists](../features/desktop-files.md) `Quick Look` opens macOS's panel on a temporary copy in the user's temporary folder (`<bundle id>-viewer/`, readable by the user alone, removed when the last view that shows the file, the viewer or a window, is closed, when the tab that opened the panel moves to another window, or the app quits, and swept at launch; a crash leaves it until the next launch). Every file can be saved (`Save…`, `⌘S`), with no exec bit (a replaced file keeps its other mode bits). What Quick Look draws for a type it has no generator for (a zip) is not measured. A viewer or window whose file the connection could not fetch (no link, the history not read yet) asks again every 3 seconds while it is open. A click while the bot is offline waits for it: the viewer says `Waiting for <bot>…`. While a file downloads, new messages still reach the app: the relay sends them ahead of the file's next chunk (issue #154)

## Messages and replies in rare cases

Accepted as they are:

- `/context` or `/usage` with text after it goes to the agent as a message.
- The thread's `Stop` button shows no answer of its own.
- Deleting a report that is still being written does not stop the session behind it; the rest of its text is dropped. A report that waits for your approval or answer is stopped with its session.
- A finished thread where only tools ran shows no reply count, and a click on the picture of a bot that has a description opens its card in place of the thread.
- A decision you take as the bot stops or restarts can be lost: the request is withdrawn.
- If the relay refuses the message that closes a turn, the turn ends as failed: the text already shown stays, and a text that was only in that message is lost. If the relay refuses that ending too, the turn looks open until the bot sends it again, at its next restart at the latest.
- If the relay refuses the message that opens a turn of yours, or the one saying your message was not run, the bot sends it again only at its next restart, and the turn looks open until then.
- A turn taken up after a restart that holds a piece the bot cannot open ends with no closing message: the pieces already shown stay.
- If the relay refuses a thread's first message, a channel's name or a device's name, it can be lost, or leave a reply with no first message.
- A sidebar change a Mac sends late, a profile change in flight behind a rename, or a change still unsent in an old copy of an app's data can replace a newer sidebar, profile or picture.
- A panel, a commit, an item card, an update or a usage read cut by a restart is not always asked again: open it or press it again.
