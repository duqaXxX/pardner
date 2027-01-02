# The Electron app: the composer

Back to [Features](../features.md).

The card under the conversation and under the thread in the Electron app (`app/pages/composer/`): the field you
type in and its buttons, the bot list, the files of the message, the messages on their way and `Stop`.

What this page describes appears only once a Mac is
[paired](desktop-pairing.md) by the Electron app's own link. The composer at the Files panel's foot is described in
[files](desktop-files.md), and the one at the GitHub view's foot in [GitHub](desktop-github.md).

The functions of this page:

- [The Electron app's composer takes your text and sends it with Return](#the-electron-apps-composer-takes-your-text-and-sends-it-with-return)
- [The Electron app's composer opens a window of its own for a long text](#the-electron-apps-composer-opens-a-window-of-its-own-for-a-long-text)
- [The Electron app's composer hands a task to a bot you mention](#the-electron-apps-composer-hands-a-task-to-a-bot-you-mention)
- [The Electron app's composer takes the bot's guess at your next message](#the-electron-apps-composer-takes-the-bots-guess-at-your-next-message)
- [The Electron app's composer formats your text](#the-electron-apps-composer-formats-your-text)
- [The Electron app's composer attaches files and pictures](#the-electron-apps-composer-attaches-files-and-pictures)
- [The Electron app's composer shows what stops a message and where its send stands](#the-electron-apps-composer-shows-what-stops-a-message-and-where-its-send-stands)
- [The Electron app's composer sets a session's model, effort and mode, and stops it](#the-electron-apps-composer-sets-a-sessions-model-effort-and-mode-and-stops-it)
- [The Electron app's composer shows the answers to `/status`, `/model`, `/bind` and other words in a card only you see](#the-electron-apps-composer-shows-the-answers-to-status-model-bind-and-other-words-in-a-card-only-you-see)

## The Electron app's composer takes your text and sends it with Return

- Test suite: `test/desktop/composer/part.test.ts`, `test/desktop/composer/card-controller.test.ts`, `test/desktop/composer/send.test.ts`, `test/desktop/composer/card.window.ts`, `test/desktop/window/thread-page.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: typing with a real input method, Command-V, X and Z through the menu, and the emoji panel, once at the end of the Electron app's work

### Details

- An empty composer is one line: `+`, the field, `Formatting`, `@`, `Commands`, `Session settings` in a session's
  thread, and `Send`. In a thread `@` is plain text, so its button is off there. A text that needs a second line takes
  the card's width, with the buttons under it, and stays so until the field is empty. The field grows to eight lines and
  then scrolls. A long text with no break wraps, so no horizontal scroll bar appears.
- The card is drawn dimmed, and the field takes no text, until the draft is read from the main process. It is also
  dimmed while the device list or the thread is being read and when the thread's bot was removed from your devices; a
  line above the card says which.
- The empty field says `Message #channel`, with `, or type @ to hand a task to a bot` while no bot is named and you
  have one, `Reply to <bot>` in a session's thread, or `Reply in the thread` while the thread's bot is not known. The
  words stay on one line and are cut at the field's end where there is no room for them.
- Return sends. Shift-Return makes a new line. A held Return sends once. While an input method holds uncommitted
  text, Return belongs to the input method and `Send` is off.
- Tab in a field with no bot list and no guess leaves the field for the next control and types no tab.
- Control-T and Control-Y do nothing (a macOS text view transposes characters and pastes its kill buffer with
  them); the bot's label at the start of the field has no light dot; a file you paste or drop that is named exactly
  `image` followed by an extension is taken for a picture from the clipboard and renamed `image-N` with the extension
  of the picture it ends up as; a screen reader does not announce the bot list or its current bot.
- `+` opens a menu: `Attach a file`, `Emoji`, which puts the caret in the field and opens the system's emoji panel,
  `Record a video`, `Record an audio message` and, under a line, `Write in a window`. The arrows, Home and End move
  through it, Escape closes it, and so does the composer when it stops taking text. Recording and the list of
  `Commands` are not available yet: their entries and button
  are drawn like the others, and each says so in its tooltip. A button that cannot be used keeps its colour and gives
  the reason the same way, such as `@` in a thread. Pointing at `Send` shows `Return to send`.
- A picture is not in the text, so a refusal of a picture that comes during an input method's composition touches
  nothing of what you composed.
- The draft is limited by its length as typed: a paste or a drop is refused when the text and the pasted text together
  pass 4,194,304 characters, and a text whose Markdown comes out longer than that (a text made of `*`) can be refused
  by the main process after it was typed, so that a very long draft may not be saved. Typed text is not checked at the
  field.
- The window of a thread whose channel or first message the app no longer has stays off, with `Reading this thread…`, until you close it; the window of a channel that was removed opens normally with an empty draft.
- Pasted text is plain text: the formatting of what you copy is dropped. A text with a character that carries more
  than 30 combining marks is not added, and the card says so. A character you cannot see (a zero-width space, a
  bidirectional control, a tag character) is written in the draft as its number, `[U+200B]`, so that what you read is what is sent;
  a joiner or a variation selector inside an emoji or inside an Arabic, Syriac or Indic word stays as it is.
- A notice above the field says why the last action did not go; the next edit takes it away, and its `Close` button
  does too.
- What you type is kept in the Electron app's main process, in memory only and never on disk, so the draft is still
  there when you move to another channel and back. It is gone when the app quits.

## The Electron app's composer opens a window of its own for a long text

- Test suite: `test/desktop/composer/window.test.ts`, `test/desktop/composer/part.test.ts`, `test/desktop/composer/window.window.ts`, `test/desktop/composer/shell.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: the window's position over the main window and its closing at a send, once at the end of the Electron app's work

### Details

- `Write in a window` in the `+` menu, and Control-G in the field, open the place's composer in a window of its own,
  60% of the main window's width and height, over its centre (over the centre of a thread's own window when asked
  from one). A place has one window: asking again raises it.
- The window holds the same draft as the small composer, with its files and its tools. Return makes a new line and
  Command-Return sends (the hint says `⌘Return to send`); there is no window button in it. Its title is `Message` and
  the channel's name, `Message in thread`, or, for a composer of the Files panel or the
  `GitHub` tab, `Message to` and the bot's name.
- While the window is open the small composer shows `Writing in a window.` and `Show`, which raises the window, also
  in a main window opened later. When the window closes, the small composer shows what was written in it.
- Closing the window by hand keeps the draft. A send closes the window.
- A paste or a drop that would take the draft past 4,194,304 characters is refused whole with `This message is too long to send.`

## The Electron app's composer hands a task to a bot you mention

- Test suite: `test/desktop/composer/bots.test.ts`, `test/desktop/composer/mention-field.test.ts`, `test/desktop/composer/field/editor.test.ts`, `test/desktop/composer/card.window.ts`, `test/desktop/composer/part.test.ts`, `test/desktop/composer/card-controller.test.ts`, `test/desktop/composer/send.test.ts`, `test/desktop/composer/settings-window.test.ts`, `test/desktop/composer/start-flow.test.ts`, `test/desktop/composer/pipe.test.ts`, `test/desktop/sidebar/open-sent.test.ts`, `test/desktop/composer/shell.window.ts`, `test/desktop/composer/setup.test.ts`, `test/desktop/requests/start-model.test.ts`, `test/desktop/requests/start-page.window.ts`, `test/desktop/requests/start-window.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- In a channel, an `@` that starts a word opens a list of your active bots that match what you typed after it, up to
  the caret, the names that start with it first. It can be the first character of the text or come after a space or a
  line break, anywhere in the text, so a text that is already written takes a mention too. An `@` inside a word, as in an
  email address, is plain text. A bot with a display name also matches by its handle. In a thread `@` is plain text.
- Up and Down move through the list without wrapping, Return or Tab picks the highlighted bot, Escape closes the list
  and keeps the text, and a click picks. Right arrow never picks. The list follows the caret: it closes when the caret
  leaves the word, and it opens for no `@` while you hold a selection, write in a code block or after a code span, or an
  input method holds uncommitted text. Text inside a code span is never read as a name.
- Escape on the `@` that starts the text keeps the list closed until the text stops starting with `@` or its first
  line becomes a lone `@` that it was not before (select all and type `@`, or Backspace down to `@`). Fixing a letter of
  the name does not reopen it. Escape on any other `@` keeps the list closed for that `@` until the caret is in another
  `@word` or in none, or a new `@` follows a longer word; an `@` in a list item or in a bold word counts as any other `@`.
- A pick (Return, Tab, a click) or a Space after a whole bot name becomes a label in front of the field. Space picks only
  while the list shows the name and the caret is at its end: `fix @mini` and Space gives the label `mini` and the text
  `fix `, with no space typed. Two bots with the same name, and a name that starts a longer one (`mini` while a bot is
  called `mini dev`), make no pick, and the Space is typed. Shift+Space is a plain space. A typed whole name that is not
  followed by Space stays text (`@mini,` or `@mini.`), and so does a pasted `@mini ` in the middle of a text. Shift+Return
  after a name in the middle of a text makes a new line and no label.
  Return picks only what the list shows, which can be another bot than the one you typed.
- The `@word` leaves the text where it stood, with one space after it, so the words around it stay and none is doubled:
  `fix @mi it` becomes `fix it`, with the caret where the mention was. When the caret is inside a word the cut goes on
  past the caret only if the whole `@word` is the picked bot's name or handle: `fix @st|udio it` with a bot `studio`
  gives `fix it`, while `@mi|fix` with no bot `mifix` gives `fix`, and `fix @st|udio, now` gives `fix udio, now`. At the
  end of a text the space before the name stays, so you can go on writing. The message then goes to that bot as a
  prompt. Backspace at the start of the text takes the label away.
- Undo after a pick gives the `@mini` back as text and keeps the label, with the list open for it. The next Space picks
  it again; Escape, then Space, keeps `@mini` as text and types the space.
- At the start of the text a whole name followed by a space also becomes the label, whatever the way it got there (typing,
  a paste, an input method). `@mini`, Shift+Return and `fix it` gives the label `mini` and the text `fix it`: a line
  break ends the name there, so a name with a space in it cannot be typed over two lines. This happens only in the first
  line, and not after an Escape on that `@`.
- A second mention while a bot is named replaces the label, by a pick or a Space; a name typed at the start does not
  replace it. The composer of the Files panel and of the GitHub view for a new thread keeps its own bot.
- `Mention a bot` in the tools' row types an `@` at the caret, with a space before it when the character before the
  caret is not a space, so inside a word (`fi|x`) it splits the word. It is off in a thread, with a selection, in a code
  block or while an input method composes, and when you have no bot. It is on with a text and with a bot named.
- A send with a label for a bot that is not set up asks for its set-up first and holds the message until it is done.
  While it is held the composer says `Your message will be sent when the set-up is done.`; the message goes when the
  set-up is done, and comes back into the field if the set-up fails or its window is closed first. When it goes, a composer
  that has its own window closes, as after any send, unless you have typed, ticked or attached
  something new in it meanwhile.
- A message that mentions a bot already set up in the channel, and so opens a thread, is not sent at once. A window
  opens first, `Send Message`, titled `Send to mini`, with `Send with` over the same controls as the set-up window:
  Model, Effort, Mode (`Default` or `Plan`) and Bypass permissions (`Off` or `On`). They open on the channel's
  defaults for that bot, read once when the window opens: a change of the defaults while the window is open is not
  followed. What they say holds for the thread the message opens. `The channel's defaults stay.` stands beside the
  buttons, and nothing the window changes touches the channel's defaults.
- `Send` sends the message with the four values, whether or not one was changed, and ends the window and the composer's
  own window. Return presses `Send` wherever the focus is, on a button, a radio or a picker as well, except in a picker's
  open menu, which keeps its own; a Return held down in the composer, whose repeats reach the new window, sends nothing. `Cancel`, Escape and the window's
  red button close it and send nothing: the text, its formatting, its files and its pictures stay in the composer.
- The window opens for any message the bot reads as a prompt. A text that starts with `/` followed by a character, or
  with `!` (after any blanks), is a word or a shell command and goes as it did; `/` alone and `/` followed by a blank,
  as in `/ fix it`, are prompts (a prompt takes ticked items), and so is any message with files, whatever its text, since the bot never reads such a
  message as a word. A word or a shell command with a ticked item is refused with `A command takes no ticked items`, also behind a blank. The window does not open for a text with no mention or for a message in a thread. A bot that
  needs its first set-up gets the set-up window alone. The window has a place of its own: a set-up or a channel's
  settings left open does not hold it back. A second send of the same channel and bot raises the open window, and its
  `Send` is from then on that composer's; a send for another channel or bot opens its window in place of the open one,
  whose message stays in its field. The composer of the Files panel and of the GitHub view, sending
  to `New thread`, gets the window too.
- A thread's composer that holds ticked items, in the main window or in that composer's own window, also has
  `Send in a new thread`. It sends the draft to a new thread of the bot the items came from, as a message to the channel
  would, so the bot's set-up or `Send Message` opens first where it would, and the window says
  `No item of mini is ticked anymore.` if you untick them meanwhile. A send that fails gives the text and
  the ticked items back to the thread's field when that field is empty; otherwise the message stays in its failed row,
  the items written as lines. A set-up that fails, or whose window you close, always gives them back, in front of what
  you typed since. A thread's own window has no such button.
- A bot that has not reported the channel's defaults shows the controls off with `mini has not reported this channel's
  defaults yet: the message is sent with them.`, and `Send` sends no start. A bot that is offline shows `mini is offline:
  the message is sent when it is back.` and `Send` stays on. If the draft no longer mentions the bot, or holds nothing to
  send, when `Send` is pressed, the window stays and says `The message no longer mentions mini.` or `There is no message to send.`
  A message that cannot go stays in the draft, and the window says why: `This message is too long to send.`, also when
  only the start chosen in the window makes it so, the composer's own line for too many images or files or too large ones, or `Another message is waiting for a set-up.
  Send this one when the set-up is done.` while the same composer holds a message for a bot being set up.
  If the draft was edited into a word or a shell command while the window was open, nothing is sent and the window says
  `The message is now a command: send it from the composer.`, since a word would change the channel and not this thread.
- The thread a mention or `Send in a new thread` opens comes up beside the conversation by itself, once your message is
  sent and read back, and takes the place of the thread that was open. The caret stays where it was. It also comes up after the bot's first
  set-up, and with the bot offline it shows your message waiting. A command of the agent's own, a skill and a
  `!command` open one too; a word the bot answers itself does not. Nothing opens when the send fails, when you have
  moved to another channel or to the sessions board, when the Files panel is open, or when, while the message
  is on its way, you open or close a thread yourself or press, type, scroll or drop something in the right column. A send
  to `New thread` from the Files panel or the GitHub view opens nothing.
  No setting turns this off.
- `@mini /bind` with no folder is not sent to the bot, whether or not the bot is set up in the channel. The composer opens
  `Channel Settings…`, the window the sidebar opens, where the bot's `Set up…` or `Change…` shows the folder list, and the
  field is emptied. When that window is open already it is raised. A composer that has its own window cannot open
  another window and says `Open Channel Settings from the sidebar to choose a folder.`, keeping the text. `@mini /bind demo`
  sends the folder to the bot and shows its answer in
  [a card only you see](#the-electron-apps-composer-shows-the-answers-to-status-model-bind-and-other-words-in-a-card-only-you-see), also for a bot not set up in the channel. A `/bind` with no bot is refused as any
  command with no bot, and a `/bind`, with a folder or without, in a session's thread shows `/bind works in the channel, not inside a thread.` and
  sends nothing.
- A word typed where it does not work, or with a value it does not take, is refused with a line and nothing is sent, for
  example `/open works inside a session's thread, not in the channel.`, `/open takes the path of a file: /open <path>.`,
  `/pardner update and /pardner restart work in the channel, not inside a thread.` or
  `Say update or restart after /pardner, or nothing.`. The composer reads the line as the bot does.

## The Electron app's composer takes the bot's guess at your next message

- Test suite: `test/desktop/composer/suggestion.test.ts`, `test/desktop/composer/part.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- In the empty field of a session's thread, the bot's guess at your next prompt shows in the placeholder's place, in
  italic, on one line that is cut at the field's end, followed by `⇥ Tab`.
- Tab, or the right arrow, puts the guess in the field as typed text; Return then sends it. A guess that begins with
  `/` or `!` is sent as a word of the daemon or as a shell command.
- No guess shows while a message of yours in the thread is still on its way, when the guess has a character with
  more than 30 combining marks, or when it holds a character you cannot see (see [pasted text](#the-electron-apps-composer-takes-your-text-and-sends-it-with-return)).

## The Electron app's composer formats your text

- Test suite: `test/desktop/composer/field/tools.test.ts`, `test/desktop/composer/field/ops.test.ts`, `test/desktop/composer/field/links.test.ts`, `test/desktop/composer/field/undo.test.ts`, `test/desktop/composer/part.test.ts`, `test/desktop/composer/field/input.window.ts`, `test/desktop/window/link-popover.window.ts`, `test/desktop/composer/window.window.ts`, `test/desktop/window/app-menu.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: Edit > Undo and Redo from the menu bar with the caret in the field; not tried yet

### Details

- `Formatting` in the tools' row shows or hides the formatting row above the field. It holds Bold, Italic,
  Strikethrough, Paragraph style (`Normal`, `Heading 1` to `Heading 3`), Link, Numbered list, Bulleted list, Quote,
  Code and Code block. The tools that are on at the caret or the selection are drawn chosen. The whole row is off
  while the card cannot take text or an input method composes.
- Command-B and Command-I make bold and italic. Command-Z and Shift-Command-Z undo and redo in the field's own
  history, as Edit > Undo and Redo do: a tool and a paste are a step each. `Remove` on a picture is not a step of that
  history: the picture is gone, and Undo does not bring it back.
- `Link` opens a popover with an address field, `Add link` and, with the caret in a link, `Remove link`. The address
  is a web address with `http` or `https` and a host (`example.com` becomes `https://example.com`); `Add link` is off
  for anything else. Return adds and Escape closes, and neither reaches the field.
- What is sent is the Markdown of the field. A draft that does not read back to the same text is given back as the
  text you typed, so its marks are lost; a draft of over 16,000 characters is read back that way.

## The Electron app's composer attaches files and pictures

- Test suite: `test/desktop/composer/part.test.ts`, `test/desktop/composer/attachments.test.ts`, `test/desktop/composer/rules.test.ts`, `test/desktop/composer/attachments.window.ts`, `test/desktop/composer/card.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: a file copied in Finder and pasted, and one dragged in, once at the end of the Electron app's work

### Details

- `Attach a file`, in the `+` menu, opens the system's panel for several files. The pictures are a row of thumbnails above the field,
  48 points high, in the order they were added. Each has its number (its place among the pictures, from 1), and a
  `Remove` button; the others follow in the same row as chips with the file's name and a `Remove` button. A picture
  shows a plain tile with its number, after the images held, from the moment it is dropped or pasted (for one picked with
  `Attach a file`, once the app has read the picked files), and the thumbnail takes its place when the picture is ready. One that has no thumbnail keeps its number on a plain
  tile. A picture over the limits is written again as a JPEG, and one the page cannot read (a TIFF or a HEIC, for one) is sent as a file.
- A paste or a drop of files does the same, for a picture as for any other file. A file dropped on the card, on the field
  or anywhere else on the composer's card (its padding and its rows of files and buttons), lands in the row
  and leaves the text and the caret as they were. Text dropped off the field
  is not taken, and a composer that cannot take text takes no file either. A copied picture with no name is named
  `image-N.png`, and a pasted PDF `Pasted.pdf`. Two files of one name are renamed when the message is sent.
- A picture has no mark in the text. The message carries the pictures in the order of the row, and the bot writes
  `[Image N]` before each, so the number on a thumbnail is the number the agent reads: `Remove` renumbers the ones
  that follow, and a message that says "the second image" means the second thumbnail. Copying or cutting a text never
  writes an image word.
- The limits are 10 pictures and 15 MiB of pictures to a message, a picture of 7,500,000 bytes and 8,000 pixels a
  side, a file of 100 MiB and 256 MiB to a message. A file past a limit is refused with its reason in the notice, and
  the others stay.
- The files of a draft are kept in the main process's memory until the message is sent, and are never written to
  disk. A file read from a paste is not kept by the page once the main process has it.

## The Electron app's composer shows what stops a message and where its send stands

- Test suite: `test/desktop/composer/card.window.ts`, `test/desktop/composer/card-controller.test.ts`, `test/desktop/versions.test.ts`, `test/desktop/composer/rows.test.ts`, `test/desktop/composer/send.test.ts`, `test/desktop/composer/pipe.test.ts`, `test/desktop/composer/shell.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- `Send` is on when Return would send something: text with a character that is not a blank, or a file, in a composer
  that is ready, with no file being read and no input method composing. A text that starts with `/` or `!` with no
  bot to take it is refused with a notice that says how to send it as text.
- A message on its way is a row at the end of its list, drawn as the arrived message is: your name and picture (`You`
  and a letter while the app knows neither), the time you pressed `Send`, the text as the thread reads it and its files by
  name. Under it, `Sending…` is the only difference, with the share sent while a file uploads. After a message of your
  own it stands under that head, where the arrived message would. A row the app rebuilds after a restart has no time and
  a head of its own. A failed send says `Not sent.` with its reason and
  `Dismiss`; one the relay refused says `Not delivered.`, also one the relay answers as deleted when the app cannot
  see the deletion's link to it. The text and the label of a failed message come back into an empty field, and never
  over what you typed meanwhile.
- A press on `Send` or Return sends once, also when the key is held or the button is pressed twice.
- The first message sent to a bot in a launch, when that bot can be updated, shows a notice over the field once the message
  has left: `<bot> runs pardner <version>, and <newer> is out. Update it in Settings, About.`, with the name the app shows for
  the bot. A message that opens a thread and one held while the bot is set up show it too. Typing leaves the notice in place.
  It goes with its `Close` button, which closes it in every window that shows that composer, or at your next message from
  there. It also goes once what it says is no longer true: the bot runs another version, a later version is out, the bot can
  no longer be updated from the app, or it has left your devices. An update under way leaves it, and so does closing the main
  window. The bot is not told of again in that launch. While the composer has to say why an action did not go, that notice
  covers it. It never delays or stops the send.
- A message from a typed word, a reply and a command do not come back to the field when they fail: a failed command
  is a row with `Dismiss`.

## The Electron app's composer sets a session's model, effort and mode, and stops it

- Test suite: `test/desktop/composer/stop.test.ts`, `test/desktop/composer/card.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- In a session's thread the card has a `Session settings` button that opens a popover with the model, the effort, `Mode`
  (`Default` or `Plan`) and `Bypass permissions` (`Off` or `On`). A pick sends the setting to the session's bot, not as a message:
  nothing is written in the thread, and the pickers show what the bot reported, never the value just sent. When the bot
  refuses a pick, its sentence shows under the pickers until the next pick. A pick that took shows nothing.
- `Mode` turns plan mode on or off and `Bypass permissions` turns bypass on or off: each pick moves its own switch. `Off` is
  sent also while the bot's last report already says off, so that it undoes an `On` the bot has not answered yet. A press on
  `Plan` does the same: it turns plan mode on whatever the last report says. Before the bot has reported the thread's settings,
  `Default` turns plan mode and bypass off together. With `Plan` and `On`, the thread runs in bypass once you approve its plan, or at once when you pick `Default`. A line
  under the two says what the reported pair does, and while the thread plans a second one says what can still run.
- The model and the effort are off until the bot has reported the thread's settings, with its first reply.
- `Stop` on the thread's activity row and on the sessions board asks the session's bot to stop, once for a press,
  and is off while the thread cannot take commands. A `/stop` that fails leaves a row with `Not sent.` and `Dismiss`
  in the thread.

## The Electron app's composer shows the answers to `/status`, `/model`, `/bind` and other words in a card only you see

- Test suite: `test/desktop/composer/send.test.ts`, `test/desktop/composer/answer.test.ts`, `test/desktop/composer/answer.window.ts`, `test/desktop/window/phone.window.ts`, `test/desktop/phone-main.test.ts`, `test/desktop/panels/agent.test.ts`, `test/chat/relay/panel-word.test.ts`, `test/chat/relay/outbox-files.test.ts`, `test/core/flows/word-panel.test.ts`, `test/daemon.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: not run yet: the card with a real bot, on a Mac and on an iPhone

### Details

- The words that only ask are `/status`, `/help` (with a word after it too), `/guide`, `/memory`, `/skills`, `/pardner`
  alone, `/context` alone and `/usage` alone (also typed as `/cost` or `/stats`). Typed where the text would be a prompt to your bot, they are not sent to the
  conversation: the app asks the bot in its Panels channel, which only you can read, and draws the answer in a card above the
  composer, in the main window, in a thread's own window and on the iPhone. `/pardner update` and `/pardner restart` go to the
  channel, and so does a message with files.
- The words that change a setting are `/bind <folder>`, `/unbind`, `/model`, `/effort`, `/plan` and `/bypass-permissions`
  (or `/bypass`). The composer sends what they set to the bot and draws its answer in the same card: nothing is written in the
  channel or the thread. `/model` or `/effort` alone sets nothing and asks the bot to answer. The composer refuses a word
  with a value it cannot take, and `/bind` or `/unbind` in a thread, with a line that says why, and sends nothing. `/stop`,
  `/compact` and `/clear` stay in the thread.
- The card shows the line you typed and the bot's name, and `Waiting for <bot>…` until the bot answers. The answer is the text
  the bot would have posted for that channel or thread. A new word takes the card's place, its close button removes it, and a
  composer that shows another channel or thread forgets it. The card is not kept anywhere.
- The request and the answer are deleted from the relay once the answer is read. Closing the card, or the thread's own
  window it is in, while the bot is offline deletes the request. When the app quits before it read the answer, both stay
  in the Panels channel until the next start of the app.
- A thread's own window and the iPhone make no Panels channel: while no Mac has made it, the card says
  `Open Pardner on your Mac once.` The composer's own window (⌃G) shows no card and says
  `Close this window and send it from the conversation: the answer shows there.`
