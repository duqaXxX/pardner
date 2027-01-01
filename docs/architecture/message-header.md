# Architecture: the message header

Back to [Architecture](../architecture.md).

A message's header travels in clear, under the sender's signature (`src/protocol/messages.ts`). Beside
the channel, the sender, the message's name and the items it names (`to`, `re`, `thread`), it gives a
`type` (`message`, `approval` or `info`), a `topic` and `closes`, which says that the item ends the one
its `re` names. The field table (`src/protocol/table.ts`) says for each type and topic who writes the
item, where it goes and which of those fields it takes. A device that reads an item whole refuses one
that breaks its row, and acts on none of a type or topic the table does not hold. A deletion still
follows the header of a refused item, since the relay, which reads no row, covers what is linked
through it.

The relay reads no type and no topic. It checks the signature, that the epoch is the channel's and the
sender one of its devices, the counter, that a `to` names a bot, and that no deletion covers the
message, which reaches what names a deleted item inside that item's own thread.

A deletion is judged inside its channel. It covers what names a deleted item inside that item's thread,
which is its `thread`, else its `re`, else its own name (`src/protocol/deletion.ts`).
