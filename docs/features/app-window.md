# The app: the window

Back to [Features](../features.md).

The functions of this page:

- [The app's main window once paired: the channels, messages, threads and sessions the link delivers, drawn in the link's order and read again from the start at each new connection; an erase of the pairing empties it; an empty window says the next step](#the-apps-main-window-once-paired-the-channels-messages-threads-and-sessions-the-link-delivers-drawn-in-the-links-order-and-read-again-from-the-start-at-each-new-connection-an-erase-of-the-pairing-empties-it-an-empty-window-says-the-next-step)
- [The app's sidebar: a channel's row shows `#` and its name, tints under the pointer, and carries the count of its threads that wait for you in a pill; the foot has your name with your mark and a gear button for Settings…](#the-apps-sidebar-a-channels-row-shows--and-its-name-tints-under-the-pointer-and-carries-the-count-of-its-threads-that-wait-for-you-in-a-pill-the-foot-has-your-name-with-your-mark-and-a-gear-button-for-settings)
- [The app's connection light: a dot after `Pardner` in the sidebar's header: green connected, amber connecting, red when the relay cannot be reached, answers with another key or the connection ended; hover shows `Connected`, `Reconnecting…`, `Not connected` or `Other relay key`](#the-apps-connection-light-a-dot-after-pardner-in-the-sidebars-header-green-connected-amber-connecting-red-when-the-relay-cannot-be-reached-answers-with-another-key-or-the-connection-ended-hover-shows-connected-reconnecting-not-connected-or-other-relay-key)
- [The app shows the pointing hand over everything that can be clicked (buttons, rows, tabs, menus, pickers, toggles, links, thumbnails); a disabled element or a tool drawn dimmed keeps the arrow, a text field keeps the text cursor](#the-app-shows-the-pointing-hand-over-everything-that-can-be-clicked-buttons-rows-tabs-menus-pickers-toggles-links-thumbnails-a-disabled-element-or-a-tool-drawn-dimmed-keeps-the-arrow-a-text-field-keeps-the-text-cursor)
- [The app's main window columns resize: drag the divider beside the sidebar (200 to 360 points) or beside the thread panel (from 320, until the conversation is at its least, 420); a double click restores 248 or 560; the widths are kept across launches and the window's least width follows from them](#the-apps-main-window-columns-resize-drag-the-divider-beside-the-sidebar-200-to-360-points-or-beside-the-thread-panel-from-320-until-the-conversation-is-at-its-least-420-a-double-click-restores-248-or-560-the-widths-are-kept-across-launches-and-the-windows-least-width-follows-from-them)
- [The app's main window has no title bar, and Esc closes the open thread panel](#the-apps-main-window-has-no-title-bar-and-esc-closes-the-open-thread-panel)
- [The app creates a channel from its name: New channel (`+` in the sidebar) asks for the name alone, which is required, and makes the channel with no bot and no folder; the channel shows as `Creating…`, then by its name (its short id until it has one)](#the-app-creates-a-channel-from-its-name-new-channel--in-the-sidebar-asks-for-the-name-alone-which-is-required-and-makes-the-channel-with-no-bot-and-no-folder-the-channel-shows-as-creating-then-by-its-name-its-short-id-until-it-has-one)
- [The app's sidebar sections: grouped channels, a section's menu (Rename…, Remove after an alert), a channel's `…` button, a name field that commits on a click elsewhere, a fold with a count, the drag of channels and of headers, and the lines that say why the commands are off](#the-apps-sidebar-sections-grouped-channels-a-sections-menu-rename-remove-after-an-alert-a-channels--button-a-name-field-that-commits-on-a-click-elsewhere-a-fold-with-a-count-the-drag-of-channels-and-of-headers-and-the-lines-that-say-why-the-commands-are-off)
- [Nested sections in the sidebar: a section holds subsections, drawn after its channels and indented, its channels one step deeper than its header; a fold hides the subsections and counts their waiting sessions; a dragged header nests by bands or on an empty section's row](#nested-sections-in-the-sidebar-a-section-holds-subsections-drawn-after-its-channels-and-indented-its-channels-one-step-deeper-than-its-header-a-fold-hides-the-subsections-and-counts-their-waiting-sessions-a-dragged-header-nests-by-bands-or-on-an-empty-sections-row)
- [The app's start cover: the logo over the window until the first page of the channel shown is read, or the start is read with no page due, or the connection ends for good or never reaches the relay; once per launch](#the-apps-start-cover-the-logo-over-the-window-until-the-first-page-of-the-channel-shown-is-read-or-the-start-is-read-with-no-page-due-or-the-connection-ends-for-good-or-never-reaches-the-relay-once-per-launch)
- [The app's names: a channel's, the person's and each device's name replace the short ids; the first device's form and a new channel's form ask for a name; Rename… sets them from a channel's menu, the sidebar's foot and this Mac's row in Devices, in a form window with no Cancel button](#the-apps-names-a-channels-the-persons-and-each-devices-name-replace-the-short-ids-the-first-devices-form-and-a-new-channels-form-ask-for-a-name-rename-sets-them-from-a-channels-menu-the-sidebars-foot-and-this-macs-row-in-devices-in-a-form-window-with-no-cancel-button)
- [The app's other-key notice: while a relay answers with another key, a bar at the top of the main window, `Your relay answered with another key`, offers `Pair again…`; an alert asks first and Cancel is its default; the controller checks again before it erases](#the-apps-other-key-notice-while-a-relay-answers-with-another-key-a-bar-at-the-top-of-the-main-window-your-relay-answered-with-another-key-offers-pair-again-an-alert-asks-first-and-cancel-is-its-default-the-controller-checks-again-before-it-erases)

## The app's main window once paired: the channels, messages, threads and sessions the link delivers, drawn in the link's order and read again from the start at each new connection; an erase of the pairing empties it; an empty window says the next step

- Test suite: `test/protocol/jsc.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: The test file runs the app's Swift suites (`ConversationModelTests`, `ConversationTests`, `PairingControllerTests` under `app/Tests/`). Not run in the built app against a real relay with a real bot: the conversation, its threads and its sessions have only been drawn from synthetic messages

## The app's sidebar: a channel's row shows `#` and its name, tints under the pointer, and carries the count of its threads that wait for you in a pill; the foot has your name with your mark and a gear button for Settings…

- Test suite: `test/protocol/jsc.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: The test file runs the app's Swift suites (`SidebarTests` under `app/Tests/`): the bare name and the count. The hover and the drawing are checked in the offscreen render and not in the built app

## The app's connection light: a dot after `Pardner` in the sidebar's header: green connected, amber connecting, red when the relay cannot be reached, answers with another key or the connection ended; hover shows `Connected`, `Reconnecting…`, `Not connected` or `Other relay key`

- Test suite: `test/protocol/jsc.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: The test file runs the app's Swift suites (`PairingControllerTests`, `LinkModelTests`, `DesignSystemTests`): each event's state, red holding through the back-off, the end states, the dot's words and colours and the header's room at the sidebar's least width. A relay whose key is not the pinned one is told by the app's connection (`testAWrongPinIsRefusedBeforeAnyFrame` in `RelayConnectionTests`, run by `test/protocol/app-relay.test.ts`). Not run in the built app yet: Wi-Fi off and on, a relay stopped, a relay unreachable. After a connection drops the dot stays green until its next dial (up to about a second), and a link that dies silently stays green until the app's keepalive or its next probe finds it

## The app shows the pointing hand over everything that can be clicked (buttons, rows, tabs, menus, pickers, toggles, links, thumbnails); a disabled element or a tool drawn dimmed keeps the arrow, a text field keeps the text cursor

- Test suite: `test/protocol/jsc.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: The test file runs the app's Swift suite `ClickableTests` under `app/Tests/`, which reads the screens' sources: no plain button style, no pointer set outside the one shared style, and every menu, picker and toggle carrying it. The hand itself is not driven in a test and is checked by hand in the built app

## The app's main window columns resize: drag the divider beside the sidebar (200 to 360 points) or beside the thread panel (from 320, until the conversation is at its least, 420); a double click restores 248 or 560; the widths are kept across launches and the window's least width follows from them

- Test suite: `test/protocol/jsc.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: The pointer shows the resize cursor on a divider and two points either side of it as soon as it is there, with no click first. The panel opens at 560 points, and an install that kept 380 opens it at 560 once (a width you dragged stays). The panel's divider is dragged from below the channel header: the header is one block across the conversation and the panel, and the divider does not reach into it. The test file runs the app's Swift suites (the split's limits, first-launch widths and saved widths are driven in an offscreen window in `ScreensTests`; the CI job `App on macOS 15` runs them on the app's floor). Not checked: a drag and the cursor on hover in the real window (the tests call the split's cursor update and read its tracking areas; no event moves a real pointer), and the macOS 15 run by hand

## The app's main window has no title bar, and Esc closes the open thread panel

- Test suite: `test/protocol/jsc.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: No Swift suite covers Esc in the main window. Esc closes it unless something nearer takes the key: a focused request card's second button, a card's Other field (Esc leaves the field) or the composer's `@` list; a card that is sending or ended, and the setup card, leave it to the thread. The traffic lights sit over the sidebar's top. Not run in the built app: the hidden title bar (traffic lights clear of the header, dragging, a double click on a header zooming the window, resizing) and the order of Esc between card, field, composer and panel are checked by hand

## The app creates a channel from its name: New channel (`+` in the sidebar) asks for the name alone, which is required, and makes the channel with no bot and no folder; the channel shows as `Creating…`, then by its name (its short id until it has one)

- Test suite: `test/protocol/jsc.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: The test file runs the app's Swift suites (`ChannelsModelTests` and the `PairingController` and `RelayConnection` tests under `app/Tests/`). Create needs a name, and a refusal of the name shows the name rule. The window says that bots join when you first mention them in the channel; its fields for a bot and a folder are gone, and a channel's menu has no Bind to a folder…. Not run against a real relay with a real bot yet: create a channel by its name, then mention a bot in it

## The app's sidebar sections: grouped channels, a section's menu (Rename…, Remove after an alert), a channel's `…` button, a name field that commits on a click elsewhere, a fold with a count, the drag of channels and of headers, and the lines that say why the commands are off

- Test suite: `test/protocol/jsc.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: The test file runs the app's Swift suites (`SectionsModelTests`, `SidebarSectionsTests`, `SidebarDragTests` under `app/Tests/`). The screens are rendered offscreen by `screens-snapshot` (`SNAPSHOT_ONLY=sections`) and judged by eye. Not run in the built app against a real relay: the menus, the name field and the hover button have not been used by hand. The `Channels` header's `+` opens a menu with New Channel… and New Section…; a channel dropped on an empty section's `No channels` row goes into that section. The rule of a drop (which act, which `before`) is tested; the drag itself, its insertion line and the half of a row where a drop lands are not rendered offscreen and are checked by hand

## Nested sections in the sidebar: a section holds subsections, drawn after its channels and indented, its channels one step deeper than its header; a fold hides the subsections and counts their waiting sessions; a dragged header nests by bands or on an empty section's row

- Test suite: `test/protocol/jsc.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: The test file runs the app's Swift suites (`SectionsModelTests` for the drawn order, the folds and the acts with their `parent`, `SidebarSectionsTests` for the removal alert's words, the name field's commit on a lost focus and the waiting count, `SidebarDragTests` for the bands and the refusal of a drop onto the section itself or one of its descendants (a `No channels` row included), `OutboxCallTests` for the act as the link reads it). `screens-snapshot` (`SNAPSHOT_ONLY=sections`) renders a subsection with a channel and an empty one inside it, judged by eye. Not run in the built app against a real relay: the menus, the `…` button on a channel's row, the name field's commit on a click elsewhere and the drag have not been used by hand. Whether `onDrop` reports the pointer finely enough for three bands on a header about 28 points high is not known; the insertion line and the outline of a drop are not rendered offscreen. A section or channel moved into a folded section is out of view on that Mac until the section is unfolded

## The app's start cover: the logo over the window until the first page of the channel shown is read, or the start is read with no page due, or the connection ends for good or never reaches the relay; once per launch

- Test suite: `test/protocol/jsc.test.ts`, `app/Tests/ScreensTests/HistoryModelTests.swift`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: `HistoryModelTests` checks the three conditions that end it. No test renders it: `screens-snapshot` draws `MainWindow`, not the live window that holds the cover. Not seen by hand in the built app yet

## The app's names: a channel's, the person's and each device's name replace the short ids; the first device's form and a new channel's form ask for a name; Rename… sets them from a channel's menu, the sidebar's foot and this Mac's row in Devices, in a form window with no Cancel button

- Test suite: `test/protocol/jsc.test.ts`, `test/protocol/app-link.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: The first test file runs the app's Swift suites (`ChannelsModelTests`, `ConversationTests`, the `PairingController` and `PairingStore` tests). Not run against a real relay by eye: rename the channel, yourself and this Mac, and read them on a second Mac

## The app's other-key notice: while a relay answers with another key, a bar at the top of the main window, `Your relay answered with another key`, offers `Pair again…`; an alert asks first and Cancel is its default; the controller checks again before it erases

- Test suite: `test/protocol/jsc.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: The test file runs the app's Swift suites: `PairingControllerTests` (`testPairAgainFromPaired…`, `testPairAgainThatWaitedForTheGate…`: a relay that answered with the pinned key meanwhile erases nothing) and `LinkModelTests` (the bar shows only while `asksPairAgain`). `PairAgainAlertTests` pins the alert in a hosted window: Return is Cancel and Escape does nothing in it (the owner's choice, so a keystroke in haste erases nothing). Run in the built app on 2026-12-04: the bar under the title bar's strip, and the alert's Return and Escape
