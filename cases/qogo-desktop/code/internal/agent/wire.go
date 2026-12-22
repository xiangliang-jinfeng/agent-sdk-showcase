package agent

import (
	"encoding/json"
	"strings"
)

// Block is a block of a message's content: text, thinking, a tool's call
// or its result, or an image.
type Block struct {
	Type     string `json:"type"`
	Text     string `json:"text,omitempty"`
	Thinking string `json:"thinking,omitempty"`
	// ID and Name are a tool call's, Input its arguments.
	ID    string          `json:"id,omitempty"`
	Name  string          `json:"name,omitempty"`
	Input json.RawMessage `json:"input,omitempty"`
	// ToolUseID is the call a tool result answers, Content the result,
	// a string or blocks.
	ToolUseID string          `json:"tool_use_id,omitempty"`
	Content   json.RawMessage `json:"content,omitempty"`
	IsError   bool            `json:"is_error,omitempty"`
	Source    *ImageSource    `json:"source,omitempty"`
}

// ImageSource is an image of a message: in base64, or, as qodercli keeps
// the images the user sent in its transcripts, at a URL, of type "url",
// that expires.
type ImageSource struct {
	Type      string `json:"type"`
	MediaType string `json:"media_type"`
	Data      string `json:"data"`
	URL       string `json:"url,omitempty"`
}

// ResultText is the text of a tool result: its content as a string, or
// the text of its blocks.
func (b Block) ResultText() string {
	if len(b.Content) == 0 {
		return ""
	}
	var s string
	if json.Unmarshal(b.Content, &s) == nil {
		return s
	}
	var blocks []Block
	if json.Unmarshal(b.Content, &blocks) != nil {
		return ""
	}
	var parts []string
	for _, c := range blocks {
		switch c.Type {
		case "text":
			parts = append(parts, c.Text)
		case "image":
			parts = append(parts, "[image]")
		}
	}
	return strings.Join(parts, "\n")
}

// InputMap is a tool call's arguments as a map, empty when they are not
// an object.
func (b Block) InputMap() map[string]any {
	var m map[string]any
	if len(b.Input) > 0 {
		json.Unmarshal(b.Input, &m)
	}
	if m == nil {
		m = map[string]any{}
	}
	return m
}

// content is a message's content, which is a string or blocks.
type content []Block

func (c *content) UnmarshalJSON(data []byte) error {
	var s string
	if json.Unmarshal(data, &s) == nil {
		*c = content{{Type: "text", Text: s}}
		return nil
	}
	var blocks []Block
	if err := json.Unmarshal(data, &blocks); err != nil {
		return err
	}
	*c = blocks
	return nil
}

// Message is a message of the conversation, the user's or the
// assistant's, as the stream and the session's transcript have it. A
// tool's result comes as a user message.
type Message struct {
	Role string
	// ID is the assistant message's, which its blocks share as they come
	// one by one; UUID the entry's own.
	ID   string
	UUID string
	// Parent is the tool call of the subagent that wrote it, "" for the
	// main conversation.
	Parent  string
	Content []Block
	// Synthetic is set for what the CLI wrote in the user's place, as a
	// reminder or a command's output.
	Synthetic bool
	// Human is the text the user typed, when the transcript keeps it.
	Human string
	// ToolUseResult is the structured result of a tool, as the CLI has
	// it beside the text the model sees.
	ToolUseResult json.RawMessage
	Model         string
	// Sidechain is set for a transcript's entries of a subagent.
	Sidechain bool
}

// Text is the message's text blocks, joined.
func (m Message) Text() string {
	var parts []string
	for _, b := range m.Content {
		if b.Type == "text" {
			parts = append(parts, b.Text)
		}
	}
	return strings.Join(parts, "\n")
}

// wireMessage is a user or assistant line, of the stream or of a
// transcript, which name some fields differently.
type wireMessage struct {
	Type    string `json:"type"`
	Message struct {
		ID      string  `json:"id"`
		Role    string  `json:"role"`
		Model   string  `json:"model"`
		Content content `json:"content"`
	} `json:"message"`
	UUID          string          `json:"uuid"`
	Parent        *string         `json:"parent_tool_use_id"`
	IsSidechain   bool            `json:"isSidechain"`
	IsSynthetic   bool            `json:"isSynthetic"`
	IsMeta        bool            `json:"isMeta"`
	ToolUseResult json.RawMessage `json:"tool_use_result"`
	ToolResult2   json.RawMessage `json:"toolUseResult"`
	HumanInput    *struct {
		Text string `json:"text"`
	} `json:"humanInput"`
	Origin *struct {
		Kind string `json:"kind"`
	} `json:"origin"`
}

// DecodeMessage reads a user or assistant line, of the stream or of a
// transcript.
func DecodeMessage(line []byte) (Message, bool) {
	var w wireMessage
	if json.Unmarshal(line, &w) != nil || (w.Type != "user" && w.Type != "assistant") {
		return Message{}, false
	}
	m := Message{
		Role: w.Type, ID: w.Message.ID, UUID: w.UUID, Content: w.Message.Content, Model: w.Message.Model,
		Synthetic: w.IsSynthetic || w.IsMeta, ToolUseResult: w.ToolUseResult, Sidechain: w.IsSidechain,
	}
	if len(m.ToolUseResult) == 0 {
		m.ToolUseResult = w.ToolResult2
	}
	if w.Parent != nil {
		m.Parent = *w.Parent
	}
	if w.HumanInput != nil {
		m.Human = w.HumanInput.Text
	}
	if w.Origin != nil && w.Origin.Kind != "" && w.Origin.Kind != "human" {
		m.Synthetic = true
	}
	return m, true
}

// Usage is the tokens of a turn.
type Usage struct {
	InputTokens       int     `json:"input_tokens"`
	OutputTokens      int     `json:"output_tokens"`
	CacheReadTokens   int     `json:"cache_read_input_tokens"`
	CacheCreateTokens int     `json:"cache_creation_input_tokens"`
	ContextRatio      float64 `json:"context_usage_ratio"`
}

// Model is a model the CLI offers.
type Model struct {
	Value       string   `json:"value"`
	DisplayName string   `json:"displayName"`
	Description string   `json:"description"`
	IsDefault   bool     `json:"isDefault"`
	IsEnabled   *bool    `json:"isEnabled"`
	IsReasoning bool     `json:"isReasoning"`
	PriceFactor float64  `json:"priceFactor"`
	Efforts     []string `json:"-"`
}

// Enabled reports whether the model can be chosen.
func (m Model) Enabled() bool { return m.IsEnabled == nil || *m.IsEnabled }

// Name is the model's name to show.
func (m Model) Name() string {
	if m.DisplayName != "" {
		return m.DisplayName
	}
	return m.Value
}

// Skill is a skill the CLI offers, run as a slash command by its name.
type Skill struct {
	Name         string `json:"name"`
	Description  string `json:"description"`
	ArgumentHint string `json:"argumentHint"`
}

// Account is who the CLI is logged in as.
type Account struct {
	Name             string `json:"name"`
	Email            string `json:"email"`
	OrganizationName string `json:"organizationName"`
	SubscriptionType string `json:"subscriptionType"`
}

// Option is a choice a permission request offers, as "Allow once".
type Option struct {
	Outcome string `json:"outcome"`
	Name    string `json:"name"`
	Allowed bool   `json:"allowed"`
}
