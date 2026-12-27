# The Electron app: pairing

Back to [Features](../features.md).

The screens the Electron app's main window (`desktop/`) shows until this Mac is paired. The
link behind them, with its phases and the sentences of its faults, is in [the link](desktop-link.md).

A Mac that starts the Electron app for the first time shows these screens. While the app holds another person,
they also show the person's row at the foot, whose menu [switches back to another](desktop-persons.md).

The functions of this page:

- [The Electron app's first screen offers a first device, a join and the recovery](#the-electron-apps-first-screen-offers-a-first-device-a-join-and-the-recovery)
- [The Electron app sets up a first device from a form, and asks a refused enrolment secret again](#the-electron-app-sets-up-a-first-device-from-a-form-and-asks-a-refused-enrolment-secret-again)
- [The Electron app shows the recovery key on a sheet and takes it typed back before the setup goes on](#the-electron-app-shows-the-recovery-key-on-a-sheet-and-takes-it-typed-back-before-the-setup-goes-on)
- [The Electron app's Mac joins devices already paired and shows its pairing string](#the-electron-apps-mac-joins-devices-already-paired-and-shows-its-pairing-string)
- [The Electron app recovers with the recovery key: the public part, the key typed and two questions](#the-electron-app-recovers-with-the-recovery-key-the-public-part-the-key-typed-and-two-questions)
- [The Electron app opens the history after a recovery, and says why one cannot go on](#the-electron-app-opens-the-history-after-a-recovery-and-says-why-one-cannot-go-on)
- [The Electron app says why a Mac cannot go on, with Pair again or Retry where the link allows](#the-electron-app-says-why-a-mac-cannot-go-on-with-pair-again-or-retry-where-the-link-allows)

## The Electron app's first screen offers a first device, a join and the recovery

- Test suite: `test/desktop/pairing/screen.test.ts`, `test/desktop/pairing/pairing.test.ts`, `test/desktop/pairing/screens.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- The title is `Pardner needs a relay of your own`, under the logo. The ways in are `This is my first device`,
  `I already use Pardner on another device` and `Recover with your recovery key`, each with a line that says
  what it needs.
- A note says why an attempt that stopped left nothing, when the link says so.
- `Back` on a form returns here and drops a typed enrolment secret. The other values stay in their fields.
- A form stays open and filled after a setup or a join that ended unpaired, and when the link starts again
  while no setup runs. The text of a form is gone once the Mac is paired.

## The Electron app sets up a first device from a form, and asks a refused enrolment secret again

- Test suite: `test/desktop/pairing/pairing.test.ts`, `test/desktop/pairing/screen.test.ts`, `test/desktop/pairing/screens.window.ts`, `test/desktop/link/page-first-device.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- `Your first device` asks `Relay address`, `Relay public key`, `Enrolment secret` and `Your name`. The name
  opens with the Mac user's full name, cut to 64 bytes. Return presses `Set up`.
- A refused field shows its sentence in place of its hint. A refusal of another field keeps the typed secret. A
  refusal of the secret, a setup that failed and one that ran empty it.
- While the keys are made the screen is `Setting up`, with `Cancel`.
- While the relay has not placed the first entry, the screen is `Waiting for your relay`. With no dial reaching
  the relay it names the address and what to check.
- A refused secret opens `The relay did not take the enrolment secret`, with a masked field and
  `Send the secret`.
- `Cancel` on the wait erases at once after a refusal. With a relay that can be reached it says to wait for the
  answer. With one that does not answer it asks `Keep waiting` or `Erase and cancel`. After the erase the first
  device's form is open with that relay's address and key filled.

## The Electron app shows the recovery key on a sheet and takes it typed back before the setup goes on

- Test suite: `test/desktop/pairing/secret.test.ts`, `test/desktop/pairing/sheet.window.ts`, `test/desktop/recovery-text.test.ts`, `test/desktop/link/page-first-device.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- `Write down your recovery key` opens over `Setting up` when the keys are made, inside the main window. Only
  `Cancel`, Escape and `Confirm` close it; `Cancel` and Escape decline the sheet. While it shows, the window
  does not close and is protected from capture ([limit](../limits/relay-chat-app.md#the-recovery-key-and-a-screen-capture)).
- Under `For your records (public, not secret)` are the person id, the relay's address and the relay key, with
  `Copy` and `Print`. A print holds those three lines alone: the key is taken out of the window before the
  print is asked, and comes back when the print ends or is cancelled. `Print` is off meanwhile.
- The key is drawn as a picture, 13 groups of four and a check symbol, seven groups a row. It cannot be
  selected or copied, and VoiceOver reads `Recovery key, shown on screen` with no value.
- `Type it back` takes one key at a time and shows a dot for each, never a character. Case, hyphens and spaces
  do not matter, I and L read as 1 and O as 0, Backspace removes one, and a paste does nothing. It takes the keys
  as the sheet opens, and a click elsewhere on the sheet does not take them from it.
- `Confirm`, also by Return, turns on when all 53 characters match. At 53 with a wrong one a line says to check
  them.
- A recovery's new key has the same sheet, which says that the key opens the history once the recovery is done
  and keeps `Keep every recovery key you have until Pardner says the recovery is done` beside the buttons.

## The Electron app's Mac joins devices already paired and shows its pairing string

- Test suite: `test/desktop/pairing/pairing.test.ts`, `test/desktop/pairing/screen.test.ts`, `test/desktop/pairing/screens.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- `Add this Mac to your devices` asks `Relay address`, `Relay public key`, `Person id` and `This Mac's name`,
  which opens with the computer's name. A name is 1 to 64 bytes.
- `Join` makes this Mac's keys, and then `Add this Mac from your other device` shows the pairing string with
  `Copy`, the name, the short form and whether the other device is waited for.
- `Cancel` on that screen erases at once.

## The Electron app recovers with the recovery key: the public part, the key typed and two questions

- Test suite: `test/desktop/pairing/recovery.test.ts`, `test/desktop/pairing/recovery.window.ts`, `test/desktop/link/page-first-device.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- `Recover with your recovery key` asks `Person id`, `Relay address` and `Relay public key`. Pasting what the
  sheet's `Copy` gave into any of the three fields fills all three. A pasted block of lines that does not hold
  them says so and changes nothing. There is no `Paste` button. From a removed Mac, or one
  whose keys are missing, a line says that `Continue` erases the old keys first.
- `Type your recovery key` takes the key as the sheet's `Type it back` does: dots, never a character, and no
  paste into the field. It has the focus as it appears and keeps it when you click elsewhere. `Use this key`,
  also by Return, turns on when the check symbol is right; at 53 characters with a wrong one a line says so.
  `Cancel` and Escape decline. The window is protected from capture meanwhile
  ([limit](../limits/relay-chat-app.md#the-recovery-key-and-a-screen-capture)).
- `Reading your devices` has a `Cancel`. Then `Could someone else have one of your devices?` takes `Yes`,
  which keeps this Mac alone, or `No`, which opens `Which of your devices do you still have?`: one row per
  active device of your log, with its kind, its short form and `entry N of L`, each with a box to tick.
  Every row starts ticked except this Mac's earlier keys, and every device left unticked is removed;
  `Continue` with no row ticked reads `Continue with this Mac alone`, and `Back` returns to the question.
  Then `Make a new recovery key?` takes a new key, shown on the sheet and typed back, or keeps the typed one.
- A paired Mac keeps the length of your device log and the id of its last entry, and updates them only when it
  reads a log that extends the one it kept. A recovery on that Mac, for the same person id, refuses a log that is shorter or that holds another entry at
  that position, and so does each connection that sends the recovery, against the log you answered on. The
  screen is `Your relay sent a different list of your devices`, with `Cancel` and `Nothing was sent.` before
  the recovery is sent, and `Quit recovery and keep this Mac as it is` after.

## The Electron app opens the history after a recovery, and says why one cannot go on

- Test suite: `test/desktop/pairing/recovery.test.ts`, `test/desktop/pairing/recovery.window.ts`, `test/desktop/link/page-first-device.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- `Recovering your devices` and `Opening your history` say to keep every recovery key until the recovery is
  done.
- Where part of the history is sealed to another recovery key, each key has a card with its first eight
  characters and the conversations it opens, by channel id and the dates of their messages. `Type the key`
  asks for it. For an earlier key, `I no longer have this key` says which conversations stay unreadable and
  asks again before it gives the key up.
- `The recovery is done` names the keys you can destroy and says when to keep the one you typed. `Done`, also
  by Return, opens the main window.
- A refusal has its own screen, with `Type the key`, `Cancel` or both. Where the relay no longer accepts the
  key or knows the person after the recovery was sent, `Quit recovery and keep this Mac as it is` erases
  nothing.

## The Electron app says why a Mac cannot go on, with Pair again or Retry where the link allows

- Test suite: `test/desktop/pairing/screen.test.ts`, `test/desktop/pairing/pairing.test.ts`, `test/desktop/pairing/screens.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

| Screen | Buttons |
|---|---|
| `This Mac was removed from your devices` | `Pair again`, `Recover with your recovery key` |
| `This Mac's keys are missing` | `Pair again`, `Recover with your recovery key` |
| `Your relay was put back` | `Pair again` |
| `The relay connection faulted` | `Pair again` |
| `The pairing file cannot be read` | `Pair again` |
| `Update Pardner` | none |
| `This Mac needs a new pairing` | `Pair again` |
| `This Mac cannot join yet` | `Pair again`, `Retry` |
| `Something went wrong` | `Retry` |

- `Pair again` erases this Mac's pairing at one press, with no question. When it does not, the screen says
  `Pardner could not pair this Mac again. Try again.`
- On a fault the screen shows the link's sentence alone: the line of a form's answer is not drawn.
