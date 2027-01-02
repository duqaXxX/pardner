# The Electron app: the message search

Back to [Features](../features.md).

The search of the Electron app's main window (`app/pages/shell/search/`, `app/pages/shell/bar/`,
`app/pages/shell/results/`): the bar across the top of the window with its field, the full list of results and
the way a result opens, and the thread panel's own search (`app/pages/thread/`). The search reads the messages
this Mac can open through the app's link, which matches them, and writes nothing to disk.

What this page describes appears only once a Mac is [paired](desktop-pairing.md) by the Electron app's own link. A
result opens in [the conversation](desktop-conversation.md) or in [the thread column](desktop-thread.md). The limits
of the search, such as what it cannot find and what the match ignores, are in
[Limits of the relay chat: the message search](../limits/relay-chat-search.md).

The functions of this page:

- [The Electron app searches the messages of every channel, one channel or one thread from a bar across its window, and opens a result at its message](#the-electron-app-searches-the-messages-of-every-channel-one-channel-or-one-thread-from-a-bar-across-its-window-and-opens-a-result-at-its-message)
- [The Electron app searches one thread from its panel](#the-electron-app-searches-one-thread-from-its-panel)

## The Electron app searches the messages of every channel, one channel or one thread from a bar across its window, and opens a result at its message

- Test suite: `test/desktop/link/search-hit.test.ts`, `test/desktop/search/field.test.ts`, `test/desktop/search/match.test.ts`, `test/desktop/search/model.test.ts`, `test/desktop/search/opening.test.ts`, `test/desktop/search/results.test.ts`, `test/desktop/search/title-stub-bot.test.ts`, `test/desktop/search/words.test.ts`, `test/protocol/app-link-search.test.ts`, `test/desktop/column/reveal.test.ts`, `test/desktop/column/reader-input.test.ts`, `test/desktop/conversation/thread-choice.test.ts`, `test/desktop/app-menu.test.ts`, `test/desktop/window/bar.window.ts`, `test/desktop/window/results.window.ts`, `test/desktop/window/opening.window.ts`, `test/desktop/window/app-menu.window.ts`, `test/desktop/window/frame.window.ts`
- Probe: n/a: the search rides the app's existing protocol and link messages and does not use the SDK
- Rests on:
- By hand: a press on a dropdown row, on a chip's menu and outside both, over the bar and the channel header's strip, which a window test's synthetic input does not send through a drag region; the bar and the strip moving the window again once the dropdown has closed; a double click on the bar zooming the window; an input method composing in the field; none has been tried yet

### Details

The bar and the field

- A bar 56 points high spans the top of the window. After 80 points for the traffic lights it holds the logo,
  `Pardner` and the connection dot, and the search field centred. The sidebar starts under the bar, and the channel's
  header and the columns start 110 points from the top.
- The field is at most 620 points wide, with the placeholder `Search Pardner` and the hint `⌘F`. In a narrow window it
  shrinks, down to 502 points at the least window width, and it drops the hint when it is 560 points wide or less. The
  window opens with the keyboard out of the field.
- The part of the bar that no control covers moves the window. The logo group, the field and the dropdown do not.
  While the dropdown or a chip's menu is open, the bar and the channel header's strip move nothing, so that a press
  outside them reaches the page and closes it.
- `Find…` in the Edit menu (Command-F) brings the main window forward and gives the keyboard to the field. With the
  main window closed it only shows the window, and a card over the window (the file viewer, a commit or an item card)
  makes the page ignore it. The item stays on whatever the pairing: before the Mac is paired it brings the window
  forward and does nothing else.
- The channel's header has no search button. A search of one channel starts from the dropdown's row
  `Search in #<channel> for: <q>`, which shows that channel's list under the chip `in: #<channel>`.

The dropdown

- Two characters, not counting the spaces at the ends, and 250 ms without a key start a run and open a dropdown under
  the field. A key typed meanwhile starts the wait again, and an input method that is composing starts nothing.
- It holds the scope rows when more than one scope applies: `Search everywhere for: <q>`,
  `Search in #<channel> for: <q>` while a channel is shown, and `Search in this thread for: <q>` while the column
  shows a thread. Under them stand `Top matches <scope>, newest first`, the newest
  five messages that match, each with its sender, place, date and time and a line around the match with the match
  marked, then `Show all <n> results <scope>`. While nothing matches yet it says `Searching…`, and when the run has
  ended without a match, `No message says “<q>” <scope>.` The dropdown looks only in the
  [copy on this Mac](desktop-conversation.md#the-electron-app-shows-the-last-90-days-of-the-conversation-at-once-also-with-no-connection),
  so its results and its count leave out the older threads, which the full list looks in.
- The arrows move the selection and the keyboard stays in the field. Return on a result opens it. Return on a scope
  row, on the last row, or with no row selected shows the full list of the scope the dropdown shows.
  Escape closes the dropdown, a second Escape clears the field and ends the search, and a third gives the
  keyboard back to the page.
- A click on a result, ⌘F or the thread's magnifier within 250 ms of a key leaves the dropdown closed until the next key. A
  press outside the field, or the keyboard leaving it, closes the dropdown. A click on the field, or the keyboard
  coming back, opens it again over the same search.

What is searched

- The messages of the conversation: your texts and prompts, the bots' texts and replies, the titles of requests, the
  names of files, and the title of each call line (the command or the action). A step of the bot's own (a message
  between agents, an agent's end) is searched with its output too. The details and output of a call, the session's
  state, profiles, names, changes to a written item and the question of a held message are not searched. The session's footer, a
  scheduled run's line, and what the app sends for its own controls with the bot's answers to them are never drawn
  as rows, so they are not searched either. A reply is searched once its turn ends: the texts it shows while the turn
  runs are not.
- A thread's title, the session title the bot sends, is searched too: the words of the title find the thread in every
  scope. The result reads `Thread in #channel` as for any message of the thread, shows the title with the match marked,
  and carries the date the bot sent that title. No row of the thread draws the title, so a click opens the thread from
  its start, with nothing marked. Only a thread's newest title is searched: after the title changes, the old words no
  longer find the thread. Only a title sent by the bot that the thread's opening prompt names counts.
- Case and accents are ignored: `citta` finds `città` and the reverse. The text and the query are compared after
  each character is decomposed, its marks dropped and its letters lowercased, which is not the comparison of macOS's
  own search in every script; the differences are in the limits page.
- A search everywhere covers every conversation channel. A search in a channel covers it with its threads. A search in
  a thread covers the thread's own messages.
- A search looks first in the copy on this Mac ([what the copy holds](desktop-conversation.md#the-electron-app-shows-the-last-90-days-of-the-conversation-at-once-also-with-no-connection)).
  This needs no connection and asks the relay for nothing. Once the full list is shown, the search goes on over the
  older threads: it asks the relay for them whole, newest first, about 256 messages at a time, and
  opens them on this Mac. With the Date filter it skips the older threads that have nothing in those days.
- The texts of the older threads stay in memory until the search closes or a deletion takes them, so a changed filter
  or word does not ask for them again. A thread that gained a message, or whose missing key arrived, is asked again, as
  are a channel's threads after the relay refused a deletion there. A deletion takes what it covers out of the shown
  results, and a deleted message is never found.

The full list

- Return, or a click on a scope row or on `Show all`, replaces the centre column's messages and composer with the list
  of the run, newest first, filling as the run goes. The header strip then shows `Results for: <q>`, the scope chip
  with its cross, the From and Date chips and a `Close the search` button.
- The From chip's menu lists `Anyone`, `You` (when you have devices) and each of your bots by name. The Date chip's
  menu lists `Any`, `Last 7 days` and `Last 30 days`. Each menu has the checked choice marked, takes the arrows, Home,
  End, Return and Space, and closes on Escape or a press outside it. A choice starts the run again with the new
  filter, which narrows what the app opens and not only what it shows. Typing in the field under the list keeps both
  filters, and the scope chip's cross runs the same text and filters everywhere.
- A card shows the sender, `#<channel>` or `Thread in #<channel>`, the date and time and the line around the match with
  the match marked. The matches of the copy come first. Above the cards a line says `Searching older messages…` with a
  bar of the share of the messages searched, the copy's included, then `Searched all messages · <n> results`, and
  `<k> messages could not be searched` when some could not be opened. When the app could not read a channel the search covers, because a message in it is not one Pardner can
  handle, a line `<c> channels could not be searched` (`1 channel could not be searched` for one) follows it, in a
  search of one channel and in one of a thread too. The line appears even when no message was listed. An empty list says `No message says “<q>” <scope>.`, and a list the history changed under says
  `The search stopped because the history changed. Search again.`
- With no connection the list shows the matches of the copy, and `Searching older messages…` stays until there is a
  connection.
- The list and the dropdown move once for each batch of messages.
- A new run, from a filter or a refinement typed under the list, starts its list at the top.

Opening a result

- A click on a card, or Return on a result of the dropdown, shows the result's channel, loads its older pages until the
  message is held, brings the message's row to the top of the list and marks it with a tint for 1.4 s. A message taller
  than the list opens at its start. Under Reduce Motion the tint holds for the 1.4 s and does not fade.
- A result inside a thread opens the thread in the side column, with the row brought to the top and marked. A thread
  of the copy opens at once, also with no connection, and an older one when the relay has given it. When the relay
  then gives the rest of a thread of the copy, its rows change: the message stays at the top of the list, until you
  scroll, press or type. A step that sits in a closed summary line opens that line, also when the line comes only
  then. When the row holds words of the search that its closed step hides, the step opens too, with its `Show more`
  and a long code block's folded lines where the words are past the cut, and the words are marked until you click the
  step's row or its summary line. A result in a typed word's thread opens in the conversation, at the word's block. An
  answer opens at the segment that holds the match. A thread with [its own
  window](desktop-thread.md#the-electron-app-gives-a-thread-a-window-of-its-own) has its window raised and scrolled to
  the row, in place of the side column.
- A message the page draws no row for (a text a later message withdrew) opens
  at the nearest row drawn before it, and when none comes before it at the first row after it, with no mark.
- The opening gives up when you scroll, press or type before the row lands, when you open another result, when the
  search closes, and when the list is shown again. Closing the search takes the mark off.
- `← Results` stands before the channel's name while the list waits. It brings back the same run, filters, results and
  scroll position, with the keyboard on the card that was at the top. A result chosen in the dropdown has the
  list of its run behind `← Results` too. A choice of another channel in the sidebar leaves the list behind it, and
  the sessions board has no channel header, so there the list waits with no way back until a channel is shown.
- `Close the search`, or Escape twice in the field, ends the run, empties the field and drops the list. The window
  closing ends the search with its page.

## The Electron app searches one thread from its panel

- Test suite: `test/desktop/search/thread-search.test.ts`, `test/desktop/search/thread-place.test.ts`, `test/desktop/search/thread-opening.test.ts`, `test/desktop/search/copy-then-whole.test.ts`, `test/desktop/window/thread-search.window.ts`
- Probe: n/a: the search rides the app's existing protocol and link messages and does not use the SDK
- Rests on:
- By hand: the thread's dropdown rows with a real pointer over the panel, as for the bar's field; none has been tried yet

### Details

- The magnifier `Search in this thread` stands in the head of the thread's column, before the other icons, and reads
  as pressed while the search's row is open. Over Files or the Git view a press goes back to the conversation and opens
  the row. A view with no thread open has none.
- A press opens a row under the head with a field that has the chip `in this thread` (with no cross), the placeholder
  `Search`, no `⌘F` hint and the keyboard. A `Close the search` button ends it.
- The field is the bar's field with one scope: it offers no scope row. Its dropdown stands over the thread's rows with
  the newest five matches and `Show all <n> results in this thread`; the keys are the bar's.
- Return, or a click on `Show all`, replaces the thread's rows with the list of the run in the panel: `<n> results in this
  thread`, counted as the run goes, above `Searching older messages…` and its bar. The list has no From or Date
  chip. The same words as the full list say what a run could not search, and the count reads `<n> results in this thread`.
- A click on a card brings the thread's rows back, with the row of the message at the top of the list and marked. The
  row and the field keep their text, there is no `← Results`, and Return in the field shows the list again.
- The top bar's dropdown offers `Search in this thread for: <q>` while the column shows the thread, its Git view
  included, and choosing it draws the list in the panel, leaving the Git view; under Files the thread has no
  such row. One search serves both
  fields: a run started in one makes the other leave (the bar's field empties and its dropdown closes, or the row
  closes). ⌘F goes to the bar's field alone.
- The thread's search ends with its close button, with Escape (the first closes the dropdown, the next the row), when
  another thread opens, when the panel closes, when the channel changes, when the Git view opens, when Files takes the
  thread's place, and when the window closes. A card over the window does not end it.
- A search started from the bar with the scope `in this thread` ends with the thread too: when the thread's search ends
  by its close button or by any of the changes above, the bar's field empties and its list goes. A bar search of a
  channel or of everywhere stays. Escape in the thread's row takes the bar's list out of the panel and leaves the bar's
  text in its field.
- A result of the thread's list opens in the panel it is in. On the sessions board it shows the result's channel and
  leaves the board.
