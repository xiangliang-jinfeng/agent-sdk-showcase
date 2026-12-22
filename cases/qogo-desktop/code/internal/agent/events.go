package agent

import "encoding/json"

// Event is what a session reports, in the order the CLI writes it.
type Event interface{ event() }

// Init is the CLI's announcement of the session it runs.
type Init struct {
	SessionID      string
	Model          string
	PermissionMode string
	Cwd            string
	Version        string
}

// Ready is the answer to the session's initialization: the models and
// skills the CLI offers, and who it is logged in as. Err is set when it
// failed.
type Ready struct {
	Models  []Model
	Skills  []Skill
	Account Account
	Err     error
}

// BlockStart is the start of a block of an assistant message that
// streams: Kind is "text", "thinking" or "tool_use", with the tool call's
// ID and Name.
type BlockStart struct {
	MessageID string
	Parent    string
	Index     int
	Kind      string
	ToolID    string
	ToolName  string
}

// BlockDelta is more of a streaming block: Kind is "text", "thinking" or
// "input", the JSON of a tool call's arguments as they come.
type BlockDelta struct {
	MessageID string
	Parent    string
	Index     int
	Kind      string
	Text      string
}

// MessageStart is the start of an assistant message that streams.
type MessageStart struct {
	ID     string
	Parent string
}

// MessageEvent is a whole message: a block of the assistant's as it
// completes, or the user's, which carries the results of tools.
type MessageEvent struct{ Message Message }

// Result ends a turn.
type Result struct {
	Subtype    string
	IsError    bool
	Text       string
	StopReason string
	DurationMS int
	NumTurns   int
	Credits    float64
	CostUSD    float64
	Usage      Usage
	Errors     []string
}

// Permission asks whether a tool may run, or, for AskUserQuestion and
// ExitPlanMode, what the user answers. Answer it with Session.Answer.
type Permission struct {
	RequestID      string
	ToolName       string
	ToolUseID      string
	Title          string
	DisplayName    string
	Description    string
	DecisionReason string
	Input          json.RawMessage
	Options        []Option
	// Suggestions are the rules that would allow it from now on, which an
	// answer of "always" takes.
	Suggestions json.RawMessage
	Details     json.RawMessage
	// AgentID is the subagent's that asks, "" for the main conversation.
	AgentID string
}

// InputMap is the tool call's arguments as a map.
func (p *Permission) InputMap() map[string]any { return Block{Input: p.Input}.InputMap() }

// Canceled withdraws a permission request the CLI no longer waits for.
type Canceled struct{ RequestID string }

// Retry reports that the model's API failed and is tried again.
type Retry struct {
	Attempt, Max int
	Status       int
	Error        string
}

// Title is the session's title, as the CLI names it.
type Title struct{ Title string }

// Compacted reports that the conversation was summarized.
type Compacted struct{}

// Exit reports that the CLI ended: Err is why, with the end of what it
// wrote to stderr.
type Exit struct {
	Err    error
	Stderr string
}

func (Init) event()         {}
func (Ready) event()        {}
func (BlockStart) event()   {}
func (BlockDelta) event()   {}
func (MessageStart) event() {}
func (MessageEvent) event() {}
func (Result) event()       {}
func (*Permission) event()  {}
func (Canceled) event()     {}
func (Retry) event()        {}
func (Title) event()        {}
func (Compacted) event()    {}
func (Exit) event()         {}
