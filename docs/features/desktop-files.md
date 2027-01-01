# The Electron app: files

Back to [Features](../features.md).

The Files panel in the right column of the Electron app's main window (`app/pages/panels/files/`) and the file
viewer it opens (`app/pages/panels/viewer/`).

What this page describes appears only once a Mac is
[paired](desktop-pairing.md) by the Electron app's own link.

The functions of this page:

- [The Electron app lists the files of a channel's folder in the Files panel](#the-electron-app-lists-the-files-of-a-channels-folder-in-the-files-panel)
- [The Electron app's Files panel ticks files into a message](#the-electron-apps-files-panel-ticks-files-into-a-message)
- [The Electron app shows a file in a viewer over the window](#the-electron-app-shows-a-file-in-a-viewer-over-the-window)
- [The Electron app opens a file from a message or a call's line](#the-electron-app-opens-a-file-from-a-message-or-a-calls-line)

## The Electron app lists the files of a channel's folder in the Files panel

- Test suite: `test/desktop/panels/files.window.ts`, `test/desktop/panels/files.test.ts`, `test/desktop/panels/side.window.ts`, `test/desktop/panels/exchange.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- `Files on the bot machine`, in the channel's header and in the head of the main window's column, shows the panel,
  and a second press closes it. With a thread open the panel takes the thread's place under its head, whose title and
  data stay; the second press goes back to the conversation, and `Close the thread` and Esc close the panel and the
  thread. With no thread the head is `Files`, the icons and `Close the panel`. A thread's own window has no panel.
- The panel asks the open thread's bot, else the channel's first, and never on a timer: the first time it shows a
  place, when the channel, thread or bot changes, and at `Refresh`. A list that a restart of the bot cut before it
  came is asked again when the panel is shown again.
- Under the column's head the panel names the repository, else the folder, the bot's machine and the branch, and how
  old the list is, with `Refresh` at the right.
- Folders come first and start closed. `Filter files` keeps the files whose path holds what is typed, in any case,
  with their folders open.
- A changed file reads `Changed`, or `Changed in this thread` in a thread. A list the bot cut says so under its last
  row.
- The list, the filter and the open folders stay while the thread or another panel is shown. Another channel, thread
  or bot starts them again.
- The 20,000 files a list holds at most are all reached by scrolling; the page holds only the rows on screen and a
  few past them. A test draws such a list in under 5 s, a limit with room for a slow CI runner (51 ms on an Apple
  silicon Mac with Electron 45.6.1, 2026-12-10).

## The Electron app's Files panel ticks files into a message

- Test suite: `test/desktop/panels/files.window.ts`, `test/desktop/composer/ticks.test.ts`, `test/desktop/composer/panel.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- With one of the bot's sessions open, the composer at the panel's foot is that thread's own, and the ticks go into
  the reply you are writing there. With no thread open, or with a thread that is not the bot's, it is a draft of its
  own for that bot, and its message starts a new thread.
- A ticked file is a chip over the field, and its absolute path on the bot's machine goes under the message's text,
  as `Files: …`. A path is sent as it is on disk, except that a line break in it becomes a blank, a character you cannot see is written as its number, `[U+200B]`, and an `@` that starts a word is sent as `\@`. A message that starts with `/` or `!` takes no ticked file.
- A new thread's draft holds the ticks of one list, of one bot and one folder or repository. Showing the draft drops
  none: they stay as chips and go with the message. A list of another folder shows no row of them ticked, and a tick of
  one of its rows takes their place. A thread's composer keeps the ticks of every list of its bot.
- A thread's composer that holds ticked items also has `Send in a new thread`, which sends the draft to a new thread
  of the same bot, as a message to the channel would: the bot's set-up or the new thread's window opens first where it
  would ([composer](desktop-composer.md#the-electron-apps-composer-hands-a-task-to-a-bot-you-mention)). A thread's own
  window has no such button.
- What the panel sent and has not been delivered is listed at its foot.

## The Electron app shows a file in a viewer over the window

- Test suite: `test/desktop/panels/viewer.window.ts`, `test/desktop/panels/viewer.test.ts`, `test/desktop/panels/file-window.window.ts`, `test/desktop/panels/files.window.ts`, `test/desktop/previews.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- A click on a file's name asks the bot for the file and shows it in a card over the window. Inside a thread, a
  window wide enough has the thread on the card's right, with its composer. A thread with
  [its own window](desktop-thread.md#the-electron-app-gives-a-thread-a-window-of-its-own) is not shown beside the file, and in that window the card covers the thread.
- Its close button and Esc close it; `Save…` and Command-S save the file, with no exec bit.
- PNG, JPEG, GIF and WebP are drawn as images, with zoom; a `.md` or `.markdown` file of up to 256,000 bytes as
  Markdown; any other text as monospace, HTML and SVG included, with hidden and direction-changing characters and
  the blanks a shell does not split words on written as `[U+XXXX]`, the narrow no-break space of macOS file names
  apart (`Save…` writes the file's own bytes). A Markdown file of over 5,000 blocks (a table counts
  its cells), with a table of over 20 columns, or whose images' addresses, one per image, add up to over 256,000
  characters, is drawn as monospace text too.
- A Markdown file reads as it does on GitHub. A single line break inside a paragraph, a list item or a quote is a
  space, so the text fills the width, and a hard break (two spaces or a backslash at the end of the line) stays a
  break. HTML comments are not shown, except inside a code block or a code span, and a list item that holds only a
  comment stays as an empty item. A comment with no end that starts a line of its own hides the rest of the file, or
  of its quote or list item; one with no end later in a line, or inside another block of HTML, is shown as written.
  Other HTML stays text. A file that is not blank and draws nothing says `Nothing in this file shows in the preview.`.
  A table opened in its window from the file reads the same way, and `Save…` writes the file as it is. A message keeps
  its line breaks and shows its comments.
- Any other file shows its name, type and size. For the extensions `pdf`, `doc`, `docx`, `xls`, `xlsx`, `ppt`,
  `pptx`, `pages`, `numbers`, `key`, `zip`, `png`, `jpg`, `jpeg`, `gif`, `webp`, `bmp`, `tif`, `tiff`, `heic`,
  `heif`, `mp3`, `m4a`, `aac`, `wav`, `aif`, `aiff`, `mp4`, `m4v` and `mov`, in either case, `Quick Look` opens
  macOS's panel on a temporary copy; a file of any other name, with no extension included, has no such button.
- `Open in a window` opens the file in a window of its own, which closes when the Mac's pairing ends, with its
  Quick Look copy removed. Chosen again for a file whose window is open, it raises that window and draws the new copy
  there from its start, with an image fitted and an open Quick Look closed; a click that fetches the file again changes
  the viewer alone.

## The Electron app opens a file from a message or a call's line

- Test suite: `test/desktop/panels/openers.window.ts`, `test/desktop/panels/openers.test.ts`, `test/desktop/files/files.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- A click on a message's file card or image, or on an image a call returned, opens it in the viewer. In a thread, the
  arrows go through the thread's files.
- The path in the title of a finished call of one of the person's own bots is a link: the bot is asked for the file in
  the call's thread. A row with a preview has no link in its title: opened, its preview has `Open file` under it, also
  when it is short.
- A `.txt`, `.md` or `.csv` file of UTF-8 text, up to 20 MiB, sent by an active device of the person's own account, bots included,
  shows up to 12 of its first lines on its card, from the first time the card is in view. PDF and Word files keep the icon.
