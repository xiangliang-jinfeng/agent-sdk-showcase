# Architecture

Qogo is a single Go program: package `main` in `cmd/qogo` draws the windows with MyGo's native UI, and the packages in
`internal` do the rest. Several come from [Mayoi](https://github.com/sorrycc/Mayoi): `git`, `linediff`, `highlight`
and `cli`.

## The agent

**`internal/agent`.** A chat's agent is a `qodercli` process, started as the Qoder Agent SDK's process transport starts
it:

```
qodercli --print --input-format stream-json --output-format stream-json \
         --include-partial-messages --permission-prompt-tool stdio \
         [--session-id <new id> | --resume <id>] [--model <model>]
```

Both ways carry a JSON object a line. Qogo writes the user's messages (`{"type":"user",...}`) and control requests
(`initialize`, `interrupt`, `set_model`, `set_permission_mode`), each with a `request_id` its `control_response`
answers. The CLI writes the conversation — `stream_event` deltas as blocks stream, then each block whole as an
`assistant` message, tool results as `user` messages, and a `result` that ends the turn — and control requests of its
own: `can_use_tool` asks whether a tool may run, and Qogo answers `{"behavior":"allow"|"deny", ...}` when the user
chooses, with `updatedPermissions` from the request's suggestions for "always". Other requests of the CLI are declined.

`Session` keeps the process for the chat's life, so turns after the first start at once. Its events reach the app in
order through one callback, on the reader's goroutine; the app posts them to the main thread. `Parse` decodes a line
on its own, which the tests use to replay recordings of the real CLI (`internal/agent/testdata`), and
`DecodeMessage` reads a transcript's lines as well as the stream's. `DecodeRead`, `DecodeTaskCreate` and `DecodeTaskUpdate` read
the results of the tools the app shows as what they are, a file read and the agent's task list, from a message's
structured result, else from its text; `testdata/tasks.jsonl` is a session's task tools, as qodercli wrote them.

The test binary is also a fake `qodercli`: with `QOGO_FAKE_CLI` set to a recording it answers `initialize` and replays
the conversation, waiting at each permission request for Qogo's answer. `TestRealCLI` runs a turn with the real one.

`Find` looks for `qodercli` on the login shell's `PATH`, read once with `$SHELL -ilc`, since an app opened from the
Finder does not inherit it; the agent runs with that `PATH` too, so its commands find what a terminal would.

## Conversations

**`internal/transcript`.** A transcript is the items a chat shows: the user's messages, the assistant's text and
thinking, tool calls with their results, notices, errors and the end of each turn. The same `Apply` follows a live
session — a block streams into an item, and the whole message that follows completes that item rather than adding
another — and `AddMessage` reads one from disk. A subagent's messages count as steps of its `Agent` call. Each item
counts its changes in `Rev`, by which the view keeps the Markdown it parsed. `Prompt` reads a user's prompt as typed: a slash command's markup as the command, and blocks in tags, as a `<linked_note>`, apart.

**`internal/sessions`.** qodercli keeps a folder's sessions in `~/.qoder/projects/<slug>/<id>.jsonl`, the slug being
the folder's path with every character but a letter or digit a dash. `List` titles each as qodercli does (a custom
title, the AI's, a summary, the first prompt), and `Load` reads one into a transcript. `List` keeps the titles it read by each file's size and time, so listing again reads only the sessions that changed.

**`internal/markdown`.** goldmark, with GitHub's extensions, parses the agent's text into blocks of styled spans, which
`mdview.go` lays out with `ui.RichText`, code highlighted by `internal/highlight`. Text cut off as it streams, as an
open code block, parses as far as it goes. A `Doc` parses text that grows: the blocks before the last blank line that
surely ends them are kept, and only the text after is parsed again.

## The window

**`main.go`.** One Qogo runs, with one window; a second started with folders hands them over, and they become
projects. The window comes back at the next start with its projects and the chat it showed (`internal/settings`,
`state.json`); the windows of an older Qogo become projects once. `state.go` keeps in it, each second it changes and as
the app quits, what each chat would lose — its draft, its images (as files of `attachments` beside it), its queue, its
model and mode, its marks, and the items opened and at the top of its list, by their index — of the 200 chats changed
last, with the history and each project's view; a turn running as the app quits is cut off, which its chat then says.
On a Mac, closing the window hides it, the agents and terminals running; quitting while a turn runs asks first. What the CLI offers — its models, its commands and the account — is kept in `catalog.json` beside the settings (`catalog.go`), so the next start shows them before qodercli has started, and the first answer of this run refreshes it.

**`app.go`, `project.go`, `chat.go`.** An `app` is the window's state: its projects, and the chat shown, whose project
is the one the card's header and the panel show. A `project` is a folder with its sessions on disk, its Git state and its
terminals, and what the settings keep of it: pinned, collapsed, its chats pinned and archived. Its chats are those
open in memory: a session read from disk, one whose agent runs in the project's folder, or a new one not yet sent to,
which gets its ID before it starts so that qodercli writes it under that ID. A rename appends a `custom-title` line to
the transcript, as qodercli's does, once no turn runs; an archive only hides the session in Qogo. Sending starts the agent off the main thread the first time, resuming the session when qodercli has it. A
message sent while a turn runs waits in the chat's queue and goes when the turn's result comes. The agent runs behind
the `runner` interface, which tests replace with a fake that records what it is asked and sends the events a test
gives it.

**`view.go`, `sidebar.go`, `chatview.go`, `composer.go`.** The window is Qoder's frame: the sidebar, under the window
controls and the Back and Forward arrows, on the window's material where it has one, beside a card holding the chat's
header, the chat and the panel. The sidebar is one `ui.List` of rows: the pinned chats, then each project's header and
its chats, ten at a time, the projects' entries kept until their sessions or open chats change. The chat is its
transcript in a `ui.List` that follows its end, laid out as Qoder's (`activity.go`): the agent's steps between what it
says, tool calls and thinking, fold into a group whose line opens to a row per step, open while the agent works in it; the agent's questions, the queue and the composer. The sidebar and
the panel open and close by an animated width (`Animate`) times the width they keep, so that a drag resizes them at
once. `history.go` keeps the chats shown for Back and Forward. The
composer takes Enter with `HandleInput`, before the text area would start a new line, except while an input method
composes. `tasks.go` follows the agent's `TaskCreate` and `TaskUpdate` calls into its task list,
which the tray over the composer shows, with the messages queued, while the turn works through it.

**`motion.go`.** The window's small motions, on MyGo's: a press scales a button by a pose, which only paints;
what comes into view rises with `Keyframes`, which play from the frame an element is first built; a mark that should
pop only as its state changes springs a value on an element that stays (`AnimateTo` starts at its first target, so a
row scrolled back into view does not play it again); and the fill marking a chosen item slides with a transition's
`Match`, under the item in the same cell of a grid, since an absolute element paints over its siblings. The items of
a transcript that come while the chat shows are kept in `chat.arriving`, and rise in from the frame they first show
in, so that a chat opened shows its history still. What loops while the agent works only paints, so that it does not
build the view each frame: the light sweeping across a line that works (`glint`) is a `ui.Effect` of our own, which
reads the painter's clock and hands a ColorEffect shader where the band is, and the ring turning around Stop is a
`Draw` stroking a conic gradient turned by the clock.

**`commandbar.go`, `settingsview.go`, `slash.go`.** Overlays over the window: ⌘K's bar, which scores the chats of every
project and the commands against what is typed (`fuzzy`), keeping the chats matched until the query or a project's entries change, and runs the one chosen; the settings dialog, which writes
each change to the settings as it is made; and the menu of qodercli's commands (from `initialize`) over the composer
while a draft is a `/` and a command's name. The appearance goes through `host`, as the native theme waits for the app.

**`changes.go`, `panel.go`.** The panel's Changes tab reads the project's `git status` in the background after each turn
and every few seconds while it shows, and diffs the chosen file against HEAD with `internal/linediff`, three lines around each
change. Each file's lines added and removed come from `git diff --numstat` (`git.NumStat`), an untracked
file's counted whole, read again only once the files' sizes, times or states, or HEAD, change. The diff is a `ui.List`, which builds only the lines in view. The Terminal tab holds MyGo's terminal plugin.
