<h1 align="center">Qogo</h1>

<p align="center">A small, fast desktop app to work with the Qoder agent on a folder of code, written in Go. It draws a
native UI on the GPU with <a href="https://github.com/egoist/mygo">MyGo</a>, with no webview, no Electron and no Node.</p>

Qogo is the main loop of [Qoder](https://qoder.com)'s workbench — your projects, their chats with the agent, and what
the agent changed — as a single Go binary. It drives `qodercli` directly over its stream-json protocol.

## Features

- **Projects:** one window holds every folder you add; the sidebar groups the chats by project, the pinned projects
  first, then the one used last; a project folds away, shows ten chats and more on demand, and its header shows when a
  hidden chat runs or waits for you
- **Chats:** each chat is a qodercli session of its project, titled as qodercli titles them, with a mark for those
  running, waiting for you, or finished while you were away; pin one above the projects, rename it (written to its
  transcript, as qodercli renames), archive it (hidden in Qogo, still resumable), or rename one with a double click
- **Streaming:** the agent's text streams in as Markdown (headings, lists, tables, code highlighted with Chroma), and
  its steps fold as Qoder's: tool calls and thinking sum up in a line that opens to a step a line, each opening to
  what it ran, its diff for an edit, the file it read, its output
- **Tasks:** the agent's task list shows over the composer while it works through it, what is done struck through
- **Permissions:** a tool the agent wants to run asks first, with the options qodercli offers (once, for the chat, or
  always); AskUserQuestion shows its choices, and a plan from plan mode waits for approval
- **Go to anything:** ⌘K, or Search (⌘G), finds any chat of any project, or a command, by a few letters of its
  name; ⌘[ and ⌘] go back and forward through the chats shown
- **Composer:** `/` offers qodercli's commands, `@` the project's files, and images go with a message, pasted,
  dropped or chosen with +; Enter sends (⇧↵ for a new line, or ⌘↵ to send with `sendWithCmdEnter`), Esc or Stop interrupts, and
  messages sent while the agent works wait in a queue
- **Model and permission mode:** chosen per chat, from the models the CLI offers; new chats take the last choice
- **Resume:** any session of the folder, from Qogo or from `qodercli` in a terminal, goes on where it left off
- **Changes:** the Git changes of the chat's project against HEAD, with a highlighted diff of each file
- **Terminal:** Ghostty's emulator in the right panel, its terminals kept per project
- **Window:** one window, restored at the next start with its projects, its chats' drafts, queues, models and
  views, and the history; closing it on a Mac hides it with its agents still working, and quitting while one works
  asks first; a `qogo` shell command adds a folder to it

## Requirements

- macOS 13 or later (it also builds for Linux and Windows)
- Go 1.27 or later
- [`qodercli`](https://qoder.com/cli), logged in (`qodercli login`)

Qogo finds `qodercli` on your login shell's `PATH` (a program, not a shell function wrapping it), else in
`~/.qoder/bin`. Set `qodercliPath` in the settings to use another.

## Getting started

```sh
go run ./cmd/qogo ~/some/project    # add a folder to the projects
go tool mygo build                  # build build/darwin-arm64/Qogo.app and a .dmg
```

## Development

```sh
scripts/dev.sh                                      # run Qogo Dev with live reload, with its own settings
go test ./...                                       # unit and headless UI tests
QOGO_REAL_CLI=1 go test -run RealCLI ./internal/agent   # one turn with the real qodercli
```

`QOGO_SNAPSHOT=out.png` captures the window a moment after it opens and quits; `QOGO_SNAPSHOT_SEND` sends a message
first, and `QOGO_SNAPSHOT_WAIT` (a duration) is how long to wait before the capture.

## Settings

**File → Settings…** (⌘,) changes them in the app; they live in `settings.json` in the app's data folder, which you can
also edit, applied as you save it:

| Key | What |
|---|---|
| `fontSize` | the chat's text size |
| `codeFontFamily`, `codeFontSize` | code's font, in the chat, the diffs and the terminal |
| `appearance` | `"light"`, `"dark"`, or `""` for the system's |
| `qodercliPath` | the qodercli to run |
| `sendWithCmdEnter` | send with ⌘↵, Enter starting a new line |

## Keyboard shortcuts

| Shortcut | Action |
|---|---|
| ⌘K | Go to a chat or run a command |
| ⌘N | New chat |
| ⌘G | Search chats |
| ⌘[ / ⌘] | Back / forward |
| ⇧⌘] / ⇧⌘[ | Next / previous chat |
| ↵ / ⇧↵ | Send / new line |
| Esc | Stop the agent |
| ⌘O | Add project |
| ⌘B | Toggle sidebar |
| ⇧⌘G | Changes |
| ⌃\` / ⌃⇧\` | Terminal / new terminal |
| ⌘= / ⌘- / ⌘0 | Bigger / smaller / actual size text |
| ⌘, | Settings |

## Architecture

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## License

[MIT](LICENSE)
