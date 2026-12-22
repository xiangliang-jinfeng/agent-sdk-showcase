// Package transcript is a conversation with the agent as Qogo shows it:
// the user's messages, the assistant's text and thinking, and the tools it
// called with their results. The same items come from a session's events
// as they stream and from its transcript on disk.
package transcript

import (
	"encoding/json"
	"strings"

	"qogo/internal/agent"
)

// Kind is what an item shows.
type Kind int

const (
	User     Kind = iota // a message of the user's
	Text                 // the assistant's text
	Thinking             // the assistant's thinking
	Tool                 // a tool's call and its result
	Notice               // what happened, as an interruption or a retry
	Error                // a turn that failed
	Done                 // the end of a turn, with its cost
)

// Item is a part of the conversation.
type Item struct {
	Kind Kind
	Text string
	// Attached are what a user's message attached in tags, as a note.
	Attached []string
	// Images are the images a user's message sent.
	Images []agent.ImageSource

	// A tool's: its call's ID and name, its arguments (InputJSON as they
	// stream, Input once whole), and its result.
	ToolID    string
	ToolName  string
	InputJSON string
	Input     map[string]any
	Output    string
	IsError   bool
	// Structured is the tool's result as the CLI has it, as a command's
	// exit code or an edit's diff.
	Structured json.RawMessage
	// Finished is set once the tool's result came; Steps counts the
	// tools a subagent's call ran, Activity the last.
	Finished bool
	Steps    int
	Activity string

	// Result is a Done's or an Error's.
	Result *agent.Result

	// Streaming is set while text or thinking streams.
	Streaming bool
	// Rev counts the item's changes, by which views keep what they made
	// of it.
	Rev int

	msgID string
	index int
}

func (it *Item) changed() { it.Rev++ }

// Transcript is a conversation. It is not safe for concurrent use: the
// app changes it on the main thread.
type Transcript struct {
	Items []*Item
	// Running is set from a message sent until its turn's result.
	Running bool
	// Retry is the API's last failure while it is retried, nil once the
	// stream goes on.
	Retry *agent.Retry
	// Rev counts the changes.
	Rev int

	tools map[string]*Item
	live  map[liveKey]*Item
	// curMsg is the assistant message that streams.
	curMsg string
}

type liveKey struct {
	msg   string
	index int
}

// New returns an empty transcript.
func New() *Transcript {
	return &Transcript{tools: map[string]*Item{}, live: map[liveKey]*Item{}}
}

func (t *Transcript) add(it *Item) *Item {
	t.Items = append(t.Items, it)
	return it
}

// AddNotice adds a notice of what happened, as a turn cut off.
func (t *Transcript) AddNotice(text string) {
	t.add(&Item{Kind: Notice, Text: text})
	t.Rev++
}

// AddUser adds a message the user sent, which starts a turn.
func (t *Transcript) AddUser(text string, images ...agent.ImageSource) {
	t.add(&Item{Kind: User, Text: text, Images: images})
	t.Running = true
	t.Rev++
}

// Apply follows an event of the session.
func (t *Transcript) Apply(e agent.Event) {
	t.Rev++
	switch e := e.(type) {
	case agent.MessageStart:
		if e.Parent == "" {
			t.Retry = nil
			t.live = map[liveKey]*Item{}
			t.curMsg = e.ID
		}
	case agent.BlockStart:
		if e.Parent != "" {
			return
		}
		key := liveKey{t.curMsg, e.Index}
		switch e.Kind {
		case "text":
			t.live[key] = t.add(&Item{Kind: Text, Streaming: true, msgID: t.curMsg, index: e.Index})
		case "thinking":
			t.live[key] = t.add(&Item{Kind: Thinking, Streaming: true, msgID: t.curMsg, index: e.Index})
		case "tool_use":
			it := t.tool(e.ToolID, e.ToolName)
			t.live[key] = it
		}
	case agent.BlockDelta:
		if e.Parent != "" {
			return
		}
		it := t.live[liveKey{t.curMsg, e.Index}]
		if it == nil {
			return
		}
		if e.Kind == "input" {
			it.InputJSON += e.Text
		} else {
			it.Text += e.Text
		}
		it.changed()
	case agent.MessageEvent:
		t.AddMessage(e.Message)
	case agent.Result:
		t.endTurn(e)
	case agent.Retry:
		r := e
		t.Retry = &r
	case agent.Compacted:
		t.add(&Item{Kind: Notice, Text: "Conversation compacted"})
	case agent.Exit:
		if t.Running {
			t.Running = false
			msg := "The agent stopped"
			if s := lastLine(e.Stderr); s != "" {
				// The CLI's "Error: " says again what the notice says.
				if len(s) > 7 && strings.EqualFold(s[:7], "error: ") {
					s = s[7:]
				}
				msg += ": " + s
			} else if e.Err != nil {
				msg += ": " + e.Err.Error()
			}
			t.add(&Item{Kind: Error, Text: msg})
		}
		t.finishStreaming()
	}
}

// endTurn ends the turn that runs with its result.
func (t *Transcript) endTurn(r agent.Result) {
	t.Running = false
	t.Retry = nil
	t.finishStreaming()
	// Tools without a result were cut short.
	for _, it := range t.Items {
		if it.Kind == Tool && !it.Finished {
			it.Finished = true
			if r.IsError {
				it.IsError, it.Output = true, "Interrupted"
			}
			it.changed()
		}
	}
	switch {
	case r.Subtype == "error_during_execution" && len(r.Errors) == 0:
		t.add(&Item{Kind: Notice, Text: "Interrupted", Result: &r})
	case r.IsError:
		msg := r.Text
		if len(r.Errors) > 0 {
			msg = strings.Join(r.Errors, "\n")
		}
		if msg == "" {
			msg = "The turn failed (" + r.Subtype + ")"
		}
		t.add(&Item{Kind: Error, Text: msg, Result: &r})
	default:
		t.add(&Item{Kind: Done, Result: &r})
	}
}

func (t *Transcript) finishStreaming() {
	for _, it := range t.live {
		if it.Streaming {
			it.Streaming = false
			it.changed()
		}
	}
	t.live = map[liveKey]*Item{}
}

// tool returns the item of a tool call, added when it is new.
func (t *Transcript) tool(id, name string) *Item {
	if it := t.tools[id]; it != nil {
		return it
	}
	it := t.add(&Item{Kind: Tool, ToolID: id, ToolName: name})
	if id != "" {
		t.tools[id] = it
	}
	return it
}

// AddMessage adds a whole message: a block of the assistant's that
// completes one that streamed, or one read from a transcript, or a user
// message with tools' results.
func (t *Transcript) AddMessage(m agent.Message) {
	t.Rev++
	if m.Sidechain {
		return
	}
	if m.Parent != "" {
		// A subagent's: its steps count on the tool call that runs it.
		if p := t.tools[m.Parent]; p != nil {
			for _, b := range m.Content {
				if b.Type == "tool_use" {
					p.Steps++
					p.Activity = b.Name
					p.changed()
				}
			}
		}
		return
	}
	if m.Role == "user" {
		t.addUserMessage(m)
		return
	}
	for _, b := range m.Content {
		switch b.Type {
		case "text", "thinking":
			kind, text := Text, b.Text
			if b.Type == "thinking" {
				kind, text = Thinking, b.Thinking
			}
			if it := t.streamed(m.ID, kind); it != nil {
				it.Text, it.Streaming = text, false
				it.changed()
				continue
			}
			if strings.TrimSpace(text) != "" {
				t.add(&Item{Kind: kind, Text: text, msgID: m.ID})
			}
		case "tool_use":
			it := t.tool(b.ID, b.Name)
			it.Input = b.InputMap()
			it.InputJSON = string(b.Input)
			it.changed()
		}
	}
}

// streamed returns the item of kind of message id that streams, the
// first: the blocks of a message complete in their order.
func (t *Transcript) streamed(id string, kind Kind) (first *Item) {
	if id == "" {
		return nil
	}
	for _, it := range t.live {
		if it.msgID == id && it.Kind == kind && it.Streaming && (first == nil || it.index < first.index) {
			first = it
		}
	}
	return first
}

func (t *Transcript) addUserMessage(m agent.Message) {
	for _, b := range m.Content {
		if b.Type != "tool_result" {
			continue
		}
		it := t.tools[b.ToolUseID]
		if it == nil {
			continue
		}
		it.Output, it.IsError, it.Finished = b.ResultText(), b.IsError, true
		it.Structured = m.ToolUseResult
		it.changed()
	}
	if m.Synthetic {
		return
	}
	text := m.Human
	if text == "" {
		for _, b := range m.Content {
			if b.Type == "text" && !isMeta(b.Text) {
				text = strings.TrimSpace(strings.Join([]string{text, b.Text}, "\n"))
			}
		}
	}
	var images []agent.ImageSource
	for _, b := range m.Content {
		if b.Type == "image" && b.Source != nil {
			images = append(images, *b.Source)
		}
	}
	text, attached := Prompt(text)
	if text != "" || len(attached) > 0 || len(images) > 0 {
		t.add(&Item{Kind: User, Text: text, Attached: attached, Images: images})
	}
}

// isMeta reports whether a user message's text is the CLI's own, as a
// reminder or a command's output, rather than what the user typed.
func isMeta(s string) bool {
	s = strings.TrimSpace(s)
	if strings.HasPrefix(s, "<command-message>") || strings.HasPrefix(s, "<command-name>") {
		// A slash command the user typed.
		return false
	}
	for _, p := range []string{"<system-reminder>", "<command-", "<local-command", "Caveat:", "[Request interrupted"} {
		if strings.HasPrefix(s, p) {
			return true
		}
	}
	return false
}

// Last returns the last item, nil for none.
func (t *Transcript) Last() *Item {
	if len(t.Items) == 0 {
		return nil
	}
	return t.Items[len(t.Items)-1]
}

func lastLine(s string) string {
	lines := strings.Split(strings.TrimSpace(s), "\n")
	return strings.TrimSpace(lines[len(lines)-1])
}

// EndTurns ends each turn read from disk, which has no result, with a
// Done item after the assistant's reply to it, as a live turn ends: a
// turn with some text, and not interrupted, as a Notice at its end says.
func (t *Transcript) EndTurns() {
	out := make([]*Item, 0, len(t.Items)+len(t.Items)/8)
	reply := false // the turn has text, and no end
	end := func() {
		if reply && len(out) > 0 && out[len(out)-1].Kind != Notice {
			out = append(out, &Item{Kind: Done})
		}
		reply = false
	}
	for _, it := range t.Items {
		switch it.Kind {
		case User:
			end()
		case Done, Error:
			reply = false
		case Text:
			reply = true
		}
		out = append(out, it)
	}
	end()
	t.Items = out
}
