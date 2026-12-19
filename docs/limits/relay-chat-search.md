# Limits of the relay chat: the message search

Back to [Limits](../limits.md).

What the Electron app's message search does not find or does differently from what you would expect. What it does is
on [The Electron app: the message search](../features/desktop-search.md). The search is not a terminal feature,
so the second column says what you would expect.

## The rows

| What differs | What you would expect | From the relay chat | Looked into |
|---|---|---|---|
| The first search after a restart | A second search is as quick as the first, whenever it is made | The opened texts stay in memory only: they go 10 minutes after the search closes, when the history changes under it, when the window closes and at quit. The next search opens the messages again and takes as long as the first | none |
| Messages that arrive while a list is shown | The list grows with them | The list is the run's: a message that arrives later is not in it. A new run, started by typing again or by a filter, finds it | none |
| A message this Mac cannot open | Every message is searched | A message this Mac holds no key for, or whose body does not open, is not searched. The list ends with `<k> messages could not be searched` | none |
| A very long history searched everywhere | The list is complete at once | The app reads and opens the messages in batches of up to 256, newest first, and the list and its count move once for each batch. How long a long history takes through the link was not measured, and a batch's matches stay hidden until the whole batch is in | none |
| A very long list | Every result is listed | There is no cap: every card is in the page. One run by hand of 5,000 synthetic cards drew in 185 ms on 2026-12-15 with Electron 45.6.1 (no test keeps it), and no real list that long was tried | none |
| A call whose title was edited | The line's present title finds it | A later edit of a call line's title is not read: the search matches the title as first written | none |
| An answer too large for the relay | Every answer is searched | An answer the bot's outbox refused as too large has no message of its own, and its streamed parts are not stored, so the search cannot find it | none |
| A text the conversation hides because of another message | Only what the conversation draws is found | The bot's confirmation of a control word such as `/model`, what it writes after `/stop` and a text a later message withdrew are searched and listed. A click opens the thread or the channel at the nearest row drawn before it, with no mark | none |
| A prompt the search takes for a control word | Everything the conversation draws is found | A prompt that reads as a control word or `open` from a device the conversation does not trust, and a session title or footer written by a bot other than the session's, are drawn by the conversation and skipped by the search | none |
| A click on a result, ⌘F or the Thread tab's magnifier within 250 ms of a key | The dropdown opens when the wait ends | The wait is cancelled and the dropdown stays closed until the next key | none |
| Where the opened texts go inside the app | The text stays in the window that searches | The text of each message a search opens is published, as the other decrypted views are, to the seven kinds of window that hear the link's reading events: the main, Settings, form, New issue, composer, menu bar panel and thread windows. Its cost on the other six was not measured | none |
| What the match ignores | macOS's own search (`localizedStandardContains`), which the search was modelled on | The app decomposes each character, drops its marks and lowercases it. `citta` finds `città`, but `ß` is found by `ß` and not by `ss`, a ligature such as `ﬁ` is not `fi`, and a full-width letter is not its plain letter. The comparison was not run against Apple's | none |
| Greek, kana and Hangul in the match | macOS's own search | `οδος` does not find `ΟΔΟΣ`, because the capital `Σ` lowercases to `σ` and the final `ς` of the query stays `ς`. `か` and `が` find each other, since the dakuten is a mark. `하` finds `한국`, because the app compares the syllable's parts. Run on 2026-12-15 on Node 26.15.0's ICU; Electron's was not run | none |
| `Find…` while the main window is closed, still starting or covered | The field takes the keyboard | A closed main window is only shown, with no field to take the keyboard. A press in the first moments after the app starts, while the start cover is up, is dropped. A card over the window (the file viewer, a commit or an item card) makes the page ignore it, and the search's own controls too. Before the Mac is paired the item is on and brings the window forward | none |
| The sessions board | A result opens where it is | A result opened from a thread's list, or from the dropdown, while the sessions board is shown leaves the board for the result's channel. The board has no channel header, so `← Results` is not drawn there: the list waits, and showing a channel brings the way back | none |
| The thread scope under Files or GitHub | The thread is a scope while it is open | The top bar's dropdown offers `Search in this thread for: <q>` only while the Thread tab is on screen. Under Files or GitHub the thread is open but has no row | none |
| A card over the window and the thread's search | The search goes on | The page is inert under a viewer, a commit or an item card: nothing of the search answers a click or key until the card closes, and the thread's search stays open under it | none |
| The From chip after a device or a bot changes | The chip names the filter that is applied | With the search open, a device paired or removed, or a bot removed, can leave the chip at `From: Anyone` with nothing checked while the run still filters by the earlier senders | none |
| The Date chip with a search left open | The chip names the choice that was made | After 11.5 days with the search open `Date: Last 7 days` reads `Date: Last 30 days`. The filter is the one picked | none |
| Moving the window by the bar | The title bar moves the window | The bar's empty part moves it. The logo, `Pardner`, the connection dot, the field and the dropdown do not | none |
| A result card | A message's text can be selected and copied | A card has no context menu and its text cannot be selected | none |
| A result of a thread the app cannot load | A result opens | When the thread's messages do not come (a stuck or refused relay), the click opens nothing and says nothing | none |
