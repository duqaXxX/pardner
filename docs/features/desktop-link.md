# The Electron app: the link

Back to [Features](../features.md).

The link (`app/link/`) is the part of the Electron app that holds this Mac's keys and its connection to
the relay. It is a process of its own, which the app's main process starts and which has no window. It
tells the pages the pairing's phase, the connection light and what it reads, over the messages of
`app/host-interface.ts`. Each window's `window.host` holds the messages of its own kind of window and no
other, as that file lists them, and so does the iPhone app's page.

Of this page the Electron app's window shows the light and `Pair again…` for another relay key on a paired Mac
([the sidebar and the window](desktop-sidebar.md)), and the phases with the faults' sentences before it is paired
([pairing](desktop-pairing.md)).

The functions of this page:

- [The Electron app's link: the connection light is `connected`, `reconnecting`, `unreached`, `other-key` or `ended`](#the-electron-apps-link-the-connection-light-is-connected-reconnecting-unreached-other-key-or-ended)
- [The Electron app's link: each fault is a phase with its sentence, which Retry or Pair again may answer](#the-electron-apps-link-each-fault-is-a-phase-with-its-sentence-which-retry-or-pair-again-may-answer)
- [The Electron app's link process is started again when it ends, until 5 exits within 60 s leave a fault](#the-electron-apps-link-process-is-started-again-when-it-ends-until-5-exits-within-60-s-leave-a-fault)

## The Electron app's link: the connection light is `connected`, `reconnecting`, `unreached`, `other-key` or `ended`

- Test suite: `test/desktop/link/pairing-light.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

The light is the value of the `link:light` event.

| Value | When the link says it |
|---|---|
| `connected` | The connection came to rest with the relay. |
| `reconnecting` | A connection starts; a dial begins or reaches the relay, while the light is neither `unreached` nor `other-key`. |
| `unreached` | A dial ended without reaching the relay, the relay refused the connection (as it does while a joining Mac is not yet added), or the link stopped at a log entry this version cannot read. |
| `other-key` | The relay a dial reached did not prove the relay key that the pairing holds, so nothing was sent to it. |
| `ended` | The connection was stopped: this Mac was removed, a phase that ends the connection (`put-back`, `link-faulted`, a fault of the connection), a recovery's own stop (before its questions, and at a refusal), an erase, Retry, a change of the relay's address (before the new connection) or the quit. |

An `unreached` or `other-key` light stays through the later dials, until the connection comes to rest
or is stopped, or a later answer turns it into the other of the two. A launch that starts no connection and erases
nothing (an unpaired Mac, for one) also says `reconnecting`.

A relay that refuses this version of the app, and a log entry this version cannot read, are also said on `link:relay`: the app
shows `Update Pardner.` or `Update Pardner to go on.` until a connection comes to rest
([updating](../setup/updating.md#the-relay-refuses-a-bot-or-an-app-below-its-minimum)).

## The Electron app's link: each fault is a phase with its sentence, which Retry or Pair again may answer

- Test suite: `test/desktop/link/pairing-launch.test.ts`, `test/desktop/link/pairing-setup.test.ts`, `test/desktop/link/recovery.test.ts`, `test/desktop/link/connection.test.ts`, `test/desktop/link/problem.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

The phase is the value of the `link:phase` event, and a faulted one carries its sentence as `advice`.
Retry (`pairing:retry`) acts on a `fault` of kind `failed`. Pair again
(`pairing:pair-again`) erases this Mac's pairing; it acts on the phases marked below, on `removed` and
`keys-missing` (which carry no sentence), and on `paired` while the light is `other-key` and no dial has
reached the relay since.

| Phase and when | Sentence | Answered by |
|---|---|---|
| `fault`, `malformed-store`: the pairing file does not read. | `This Mac becomes a new device. Remove the old one from another of your devices.` | Pair again |
| `fault`, `newer-store`: a newer version wrote the pairing file. Nothing is erased. | `This Mac's pairing file was written by a newer version of Pardner. Update Pardner.` | neither |
| `fault`, `keys-without-store`: device keys and no pairing file. | `This Mac holds device keys that no pairing owns. Pair again makes it a new device; remove the old one from another device.` | Pair again |
| `fault`, `failed`: at launch or Retry, the keys of a device with an entry under way do not open. The phase carries `pairAgain`. | `Pardner could not read its pairing: <reason>. Retry, or quit Pardner and open it again.` | Retry, Pair again |
| `put-back`: the relay was put back from an older copy. | `This relay was put back. Set up a new relay with pardner relay init under a new --instance name, or after moving the old relay's folder away, then pair this Mac again.` | Pair again |
| `link-faulted`: what the relay sent fails the protocol's checks. | `The relay sent something that fails Pardner's checks. Set up a new relay with pardner relay init under a new --instance name, or after moving the old relay's folder away, then pair this Mac again.` | Pair again |
| `fault`, `failed`: the Mac has no Secure Enclave, so nothing pairs. | `Pardner cannot pair this computer: this Mac has no Secure Enclave.` | Retry, which says it again |
| `fault`, `failed`: a message to send could not be written to disk. | `Pardner could not save what it is sending (the disk may be full). Nothing was lost on the relay.` | Retry |
| `fault`, `failed`: the owner left a recovery that the relay no longer accepts. | `The recovery is paused. Your recovery key and this Mac's keys are kept. Pardner asks for your recovery key again when you press Retry or open it again. Quit Pardner to leave it for now.` | Retry |

A connection that cannot go on is a `fault` of kind `failed` with
`Pardner stopped its connection: Pardner's protocol code stopped (<why>). Retry, or quit Pardner and open it again.`,
where `<why>` is `it could not start`, `it could not go on`, or
`the link asked the store for <what> it cannot make: <reason>`.

The other `failed` faults are built as `<what failed>: <reason>. <next step>`. The next step is
`Retry, or quit Pardner and open it again.` unless the table gives another.

| What failed | When, and another next step |
|---|---|
| `Pardner could not open its stores` | At launch and at Retry. |
| `Pardner could not read its pairing` | At launch and at Retry, also when the connection cannot be made then. |
| `Pardner could not save the pairing` | A write of the pairing file after a connection started, as when this Mac becomes paired. |
| `Pardner could not erase the pairing` | Pair again, or the end of a setup or a join that was given up. |
| `Pardner could not erase the setup` | Cancel. |
| `Pardner could not erase the recovery` | The end of a recovery that was given up. |
| `Pardner could not connect to the relay` | A change of the relay's address. After a setup: `Retry: the setup goes on where it stopped.` After a join: `Retry: joining goes on where it stopped.` After a recovery's questions: `Retry: the recovery goes on where it stopped.` |
| `Pardner could not start the recovery` | The recovery key's entry. Before the reset is stored: `Retry starts the recovery over: type the recovery key again.` |
| `Pardner could not use that recovery key` | An earlier recovery key, typed to open the past. |

When another process holds one of the link's stores, the next step is
`Quit the other copy of Pardner, then open this one again.` and the reason is
`another copy of Pardner is running and holds the store`. Other reasons a store gives are
`the store's folder is a link, belongs to another owner or has permissions other than 0700` and
`the store's folder cannot be excluded from backup`. An error of a kind the link does not know is
`an unexpected error (<kind>)`, and no reason is a system error's message, which can hold a path. The
other reasons are in `app/link/problem.ts` and in the files of the stores.

## The Electron app's link process is started again when it ends, until 5 exits within 60 s leave a fault

- Test suite: `test/desktop/link/link-client.test.ts`, `test/desktop/link/link-main.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

When the link's process ends, the main process says the phase `starting` and the light
`reconnecting`, gives each pending request its answer for a link that is down (none is a success), and
starts a new process after 1 s, doubling to 30 s. After 5 exits within 60 s it starts none and says a `fault` of kind `failed` with
`Pardner's link stopped 5 times within a minute. Retry, or quit Pardner and open it again.`
Retry then starts a process at once, with a new count.

A Cancel asked while no process runs is answered as failed with
`Pardner could not cancel: its link is not running. Retry, or quit Pardner and open it again.`
