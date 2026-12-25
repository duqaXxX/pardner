# Architecture: the owner and attached files

Back to [Architecture](../architecture.md).

## Who may talk to it

The chat provider checks that it was the owner on every inbound path that acts (a message,
including a `/word`, a button, a form), each path on its own, before it calls `ChatInbound`: the
core is never told of an act of anyone else, and the chat conformance suite holds that for every
provider (a message, a click and a form from someone else, and from the owner's own user id in
another tenant of the chat, never arrive). What "the owner" is, and what else a provider refuses
before it calls the core, is the provider's.

Where the daemon's own answers go is decided in `words.wordFlow`. A word typed at the top
level, or in a thread that holds no session, acts as a top-level word: its answer is a normal post
in the channel (`Talk.inChannel`, or `Talk.say` with no thread), which is neither ephemeral
nor a thread reply, so it stays after a reload and never notifies. Three words are the exception in
a thread that holds no session, where a word reads as being about that thread: `/stop`, `/resume`
and `/bind` with a folder act on the whole channel, so there they change nothing and say where to
send them, for the owner alone (`texts.STOP_OUTSIDE_SESSION`, `texts.WORD_IN_THREAD`). A word typed
inside a session's thread is answered by `Talk.tell` or by `Talk.say`, a line for the owner alone
under the owner's message, which a chat may drop on reload; `/bypass-permissions` adds `Talk.acknowledge` (a
chat with `acknowledgement`: a mark on the word, which stays); `/stop` there is answered by a post in
the thread, which stays: `texts.STOPPED_THREAD` when it stopped something,
`texts.NOTHING_TO_STOP_THREAD` when nothing runs; `/open <path>` shares the file into the thread.
`messages.messages` chooses the same place for a word's failure, and `Talk.replyOnFailure` logs
a report that itself fails instead of letting it throw, since a throw would reach the
message flow's own failure path, which posts `texts.failureReply` (the line follows `ChatError.failure`) threaded under the word. The old-folder
notice (`texts.OLD_THREAD_FOLDER`, shown on a prompt sent in a thread whose folder differs from the
channel's current one) and `Not sent.` are lines for the owner alone as well. A Resume button carries
`<session id>@<thread id>`, the thread of the owner's `/resume` message (resume.parseResumeValue);
the click is checked like any other inbound path, and a value in any other shape answers
`texts.RESUME_STALE`.

## Attached files

A provider that takes files hands the core the message at once as an `InboundMessage` whose
`content` downloads, checks and saves the files and makes the prompt; the message flow reads it when
the message's turn among its thread's comes, so nothing of the files reaches the agent before that.
A refused file or a failed download sends nothing: `content` answers null after the provider told the
owner which file and why. 

Prompts, messages with files and the agent's commands enter the queue in the order
they were sent, although downloads take a while: the provider hands the messages of a thread over in the order
its listeners were called (see the provider's listeners), and the arrival lock of `messages.messages` keeps that order from
there. A message that waited on its
files is submitted to the thread's session as it is then; if that session closed meanwhile (an idle
close, most likely), the submit is retried once against a freshly looked-up session for the same
thread.
