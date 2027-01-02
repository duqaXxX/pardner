# Architecture

pardner is one Node process. It drives one agent from one chat: with the modules that ship, a
chat connection and one Claude Code process per live thread session, across every
bound channel, all on one event loop. The agent, the chat and the code host are modules (see "Modules"); the
rest of this page describes the agent that ships, `claude`, and the chat seam. The one chat, the
relay chat, has a page of its own, [relay-provider.md](relay-provider.md).

## Pages

- [Architecture: overview](architecture/overview.md)
- [Architecture: modules](architecture/modules.md)
- [Architecture: what an agent and a chat must do](architecture/module-contracts.md): What an agent must do that the types do not say; What a chat must do that the types do not say
- [Architecture: startup and shutdown](architecture/startup-and-shutdown.md)
- [Architecture: configuration and state](architecture/configuration-and-state.md): Configuration; State and the single-instance lock
- [Architecture: the owner and attached files](architecture/owner-and-attached-files.md): Who may talk to it; Attached files
- [Architecture: rendering and approvals](architecture/rendering-and-approvals.md): Rendering; Approvals
- [Architecture: the turn-end message](architecture/turn-end.md)
- [Architecture: sessions](architecture/sessions.md)
- [Architecture: turns, the title and bypass](architecture/turns.md): Turns and background tasks; A prompt taken into a running turn; Idle close; Scheduled runs and the loop card; Bypass; The title on the root
- [Architecture: the message header](architecture/message-header.md)
- [Architecture: a thread's field messages](architecture/field-messages.md)
- [Architecture: files and history](architecture/files-and-history.md): The files of a folder; Claude sharing a file, `DaemonActions`; The suggested next prompt
- [Architecture: updating pardner](architecture/updating.md)
- [Architecture: measured platform behaviour](architecture/measured.md)
