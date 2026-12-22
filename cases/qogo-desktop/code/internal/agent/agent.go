// Package agent drives qodercli through its stream-json protocol, as the
// Qoder Agent SDK's process transport does: one process for a session,
// which takes the user's messages and control requests on stdin and writes
// the conversation, its own control requests and their answers on stdout,
// a JSON object a line.
package agent

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strconv"
	"sync"
	"time"
)

// Options start a session.
type Options struct {
	// Path is the qodercli executable.
	Path string
	// Dir is the folder the agent works in.
	Dir string
	// SessionID names a new session; Resume is the session to go on with.
	SessionID string
	Resume    string
	// Model and PermissionMode are the session's at the start, "" for the
	// CLI's own.
	Model          string
	PermissionMode string
	// Env is the environment, nil for this process's own.
	Env []string
	// Args are more arguments.
	Args []string
}

// requestTimeout is how long a control request waits for its answer.
var requestTimeout = 60 * time.Second

// Session is a running qodercli. Its methods are safe from any goroutine.
type Session struct {
	cmd    *exec.Cmd
	stdin  io.WriteCloser
	handle func(Event)
	stderr *tail

	wmu sync.Mutex // writes to stdin

	mu      sync.Mutex
	next    int
	pending map[string]chan reply
	closed  bool
	done    chan struct{}
}

type reply struct {
	data json.RawMessage
	err  error
}

// Args are the arguments that start a session of opts.
func Args(opts Options) []string {
	args := []string{"--print", "--output-format", "stream-json", "--input-format", "stream-json",
		"--include-partial-messages", "--permission-prompt-tool", "stdio"}
	switch {
	case opts.Resume != "":
		args = append(args, "--resume", opts.Resume)
	case opts.SessionID != "":
		args = append(args, "--session-id", opts.SessionID)
	}
	if opts.Model != "" {
		args = append(args, "--model", opts.Model)
	}
	return append(args, opts.Args...)
}

// Start starts a session. handle gets its events one at a time, on a
// goroutine of the session's, the last an Exit.
func Start(opts Options, handle func(Event)) (*Session, error) {
	if opts.Path == "" {
		return nil, errors.New("qodercli was not found")
	}
	cmd := exec.Command(opts.Path, Args(opts)...)
	cmd.Dir = opts.Dir
	cmd.Env = opts.Env
	if cmd.Env == nil {
		cmd.Env = os.Environ()
	}
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	s := &Session{cmd: cmd, stdin: stdin, handle: handle, stderr: &tail{max: 8 << 10},
		pending: map[string]chan reply{}, done: make(chan struct{})}
	cmd.Stderr = s.stderr
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	go s.read(stdout)
	go s.initialize(opts)
	return s, nil
}

// initialize sends the session's settings and reports what the CLI
// answers.
func (s *Session) initialize(opts Options) {
	req := map[string]any{"subtype": "initialize"}
	if opts.PermissionMode != "" {
		req["permissionMode"] = opts.PermissionMode
	}
	data, err := s.request(req)
	r := Ready{Err: err}
	if err == nil {
		var v struct {
			Models   []json.RawMessage `json:"models"`
			Commands []Skill           `json:"commands"`
			Skills   []Skill           `json:"skills"`
			Account  Account           `json:"account"`
		}
		json.Unmarshal(data, &v)
		for _, raw := range v.Models {
			var m Model
			if json.Unmarshal(raw, &m) == nil && m.Value != "" {
				var e struct {
					Efforts []json.RawMessage `json:"efforts"`
				}
				json.Unmarshal(raw, &e)
				for _, x := range e.Efforts {
					var name string
					if json.Unmarshal(x, &name) != nil {
						var o struct {
							Value string `json:"value"`
						}
						json.Unmarshal(x, &o)
						name = o.Value
					}
					if name != "" {
						m.Efforts = append(m.Efforts, name)
					}
				}
				r.Models = append(r.Models, m)
			}
		}
		// The commands include the CLI's own; only the skills are offered,
		// with the argument hints the commands give them.
		hints := map[string]string{}
		for _, c := range v.Commands {
			hints[c.Name] = c.ArgumentHint
		}
		for _, sk := range v.Skills {
			if sk.Name != "" {
				sk.ArgumentHint = hints[sk.Name]
				r.Skills = append(r.Skills, sk)
			}
		}
		r.Account = v.Account
	}
	s.emit(r)
}

func (s *Session) emit(e Event) {
	if s.handle != nil {
		s.handle(e)
	}
}

// Send sends a message of the user's, which starts a turn, or waits for
// the one running to end.
func (s *Session) Send(text string, images ...ImageSource) error {
	blocks := []Block{}
	for i := range images {
		blocks = append(blocks, Block{Type: "image", Source: &images[i]})
	}
	blocks = append(blocks, Block{Type: "text", Text: text})
	return s.write(map[string]any{
		"type":               "user",
		"message":            map[string]any{"role": "user", "content": blocks},
		"parent_tool_use_id": nil,
		"session_id":         "",
	})
}

// Interrupt stops the turn that runs.
func (s *Session) Interrupt() error {
	_, err := s.request(map[string]any{"subtype": "interrupt"})
	return err
}

// SetModel changes the model of the next request to it.
func (s *Session) SetModel(model string) error {
	_, err := s.request(map[string]any{"subtype": "set_model", "model": model})
	return err
}

// SetPermissionMode changes how tools are allowed: "default",
// "acceptEdits", "plan" or "bypassPermissions".
func (s *Session) SetPermissionMode(mode string) error {
	_, err := s.request(map[string]any{"subtype": "set_permission_mode", "mode": mode})
	return err
}

// Decision answers a permission request.
type Decision struct {
	Allow bool
	// Scope is "" for this call, "session" for the rest of the session or
	// "persist" for the future too, with the request's suggestions.
	Scope string
	// Input replaces the call's arguments, as the answers of
	// AskUserQuestion; nil keeps them.
	Input map[string]any
	// Message tells the model why it was denied.
	Message string
}

// Answer answers a permission request.
func (s *Session) Answer(p *Permission, d Decision) error {
	var res map[string]any
	if d.Allow {
		input := d.Input
		if input == nil {
			input = p.InputMap()
		}
		res = map[string]any{"behavior": "allow", "updatedInput": input, "toolUseID": p.ToolUseID}
		if d.Scope != "" {
			res["permissionScope"] = d.Scope
			if ups := suggestions(p.Suggestions, d.Scope); len(ups) > 0 {
				res["updatedPermissions"] = ups
			}
		}
	} else {
		msg := d.Message
		if msg == "" {
			msg = "The user doesn't want to proceed with this tool use."
		}
		res = map[string]any{"behavior": "deny", "message": msg, "toolUseID": p.ToolUseID}
	}
	return s.write(map[string]any{
		"type": "control_response",
		"response": map[string]any{
			"subtype": "success", "request_id": p.RequestID, "response": res,
		},
	})
}

// suggestions are the permission updates a request suggests, for the
// session alone when scope is "session".
func suggestions(raw json.RawMessage, scope string) []map[string]any {
	var ups []map[string]any
	if json.Unmarshal(raw, &ups) != nil {
		return nil
	}
	if scope == "session" {
		for _, u := range ups {
			if _, ok := u["destination"]; ok {
				u["destination"] = "session"
			}
		}
	}
	return ups
}

// request sends a control request and waits for its answer.
func (s *Session) request(req map[string]any) (json.RawMessage, error) {
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return nil, errClosed
	}
	s.next++
	id := "qogo-" + strconv.Itoa(s.next)
	ch := make(chan reply, 1)
	s.pending[id] = ch
	s.mu.Unlock()
	if err := s.write(map[string]any{"type": "control_request", "request_id": id, "request": req}); err != nil {
		s.forget(id)
		return nil, err
	}
	select {
	case r := <-ch:
		return r.data, r.err
	case <-time.After(requestTimeout):
		s.forget(id)
		return nil, fmt.Errorf("%v timed out", req["subtype"])
	case <-s.done:
		return nil, errClosed
	}
}

func (s *Session) forget(id string) {
	s.mu.Lock()
	delete(s.pending, id)
	s.mu.Unlock()
}

var errClosed = errors.New("the agent is not running")

func (s *Session) write(v any) error {
	data, err := json.Marshal(v)
	if err != nil {
		return err
	}
	s.wmu.Lock()
	defer s.wmu.Unlock()
	select {
	case <-s.done:
		return errClosed
	default:
	}
	_, err = s.stdin.Write(append(data, '\n'))
	return err
}

// Close ends the session: its input closes, and the CLI is killed when it
// has not ended a moment later.
func (s *Session) Close() {
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return
	}
	s.closed = true
	s.mu.Unlock()
	s.stdin.Close()
	select {
	case <-s.done:
	case <-time.After(2 * time.Second):
		s.cmd.Process.Kill()
	}
}

// Done is closed once the CLI ended.
func (s *Session) Done() <-chan struct{} { return s.done }

// read reads the CLI's lines until it ends.
func (s *Session) read(stdout io.Reader) {
	r := bufio.NewReaderSize(stdout, 1<<16)
	for {
		line, err := r.ReadBytes('\n')
		if len(bytes.TrimSpace(line)) > 0 {
			s.dispatch(line)
		}
		if err != nil {
			break
		}
	}
	werr := s.cmd.Wait()
	s.mu.Lock()
	s.closed = true
	for id, ch := range s.pending {
		ch <- reply{err: errClosed}
		delete(s.pending, id)
	}
	s.mu.Unlock()
	close(s.done)
	s.emit(Exit{Err: werr, Stderr: s.stderr.String()})
}

// line is the fields of a line of the stream that tell what it is.
type line struct {
	Type      string          `json:"type"`
	Subtype   string          `json:"subtype"`
	RequestID string          `json:"request_id"`
	Request   json.RawMessage `json:"request"`
	Response  *struct {
		Subtype   string          `json:"subtype"`
		RequestID string          `json:"request_id"`
		Response  json.RawMessage `json:"response"`
		Error     string          `json:"error"`
	} `json:"response"`
	Event     json.RawMessage `json:"event"`
	Parent    *string         `json:"parent_tool_use_id"`
	SessionID string          `json:"session_id"`
}

// dispatch handles a line of the CLI's.
func (s *Session) dispatch(data []byte) {
	var l line
	if json.Unmarshal(data, &l) != nil {
		return
	}
	switch l.Type {
	case "control_response":
		if l.Response == nil {
			return
		}
		s.mu.Lock()
		ch := s.pending[l.Response.RequestID]
		delete(s.pending, l.Response.RequestID)
		s.mu.Unlock()
		if ch != nil {
			r := reply{data: l.Response.Response}
			if l.Response.Subtype == "error" {
				r.err = errors.New(l.Response.Error)
			}
			ch <- r
		}
	case "control_request":
		s.controlRequest(l.RequestID, l.Request)
	case "control_cancel_request", "control_cancel":
		s.emit(Canceled{RequestID: l.RequestID})
	default:
		if e := Parse(data); e != nil {
			s.emit(e)
		}
	}
}

// Parse reads a line of the stream that is not a control message: the
// conversation, the session's announcements and the turn's result. It
// returns nil for a line Qogo has no use for.
func Parse(data []byte) Event {
	var l line
	if json.Unmarshal(data, &l) != nil {
		return nil
	}
	parent := ""
	if l.Parent != nil {
		parent = *l.Parent
	}
	switch l.Type {
	case "system":
		return system(l.Subtype, data)
	case "stream_event":
		return streamEvent(l.Event, parent)
	case "user", "assistant":
		if m, ok := DecodeMessage(data); ok {
			return MessageEvent{Message: m}
		}
	case "result":
		var r struct {
			Subtype      string   `json:"subtype"`
			IsError      bool     `json:"is_error"`
			Result       string   `json:"result"`
			StopReason   string   `json:"stop_reason"`
			DurationMS   int      `json:"duration_ms"`
			NumTurns     int      `json:"num_turns"`
			TotalCredits float64  `json:"total_credits"`
			TotalCost    float64  `json:"total_cost_usd"`
			Usage        Usage    `json:"usage"`
			Errors       []string `json:"errors"`
		}
		json.Unmarshal(data, &r)
		return Result{Subtype: r.Subtype, IsError: r.IsError, Text: r.Result, StopReason: r.StopReason,
			DurationMS: r.DurationMS, NumTurns: r.NumTurns, Credits: r.TotalCredits, CostUSD: r.TotalCost,
			Usage: r.Usage, Errors: r.Errors}
	}
	return nil
}

func system(subtype string, data []byte) Event {
	switch subtype {
	case "init":
		var v struct {
			SessionID      string `json:"session_id"`
			Model          string `json:"model"`
			PermissionMode string `json:"permissionMode"`
			Cwd            string `json:"cwd"`
			Version        string `json:"qodercli_version"`
		}
		json.Unmarshal(data, &v)
		return Init{SessionID: v.SessionID, Model: v.Model, PermissionMode: v.PermissionMode, Cwd: v.Cwd, Version: v.Version}
	case "api_retry":
		var v struct {
			Attempt    int    `json:"attempt"`
			MaxRetries int    `json:"max_retries"`
			Status     *int   `json:"error_status"`
			Error      any    `json:"error"`
			Message    string `json:"message"`
		}
		json.Unmarshal(data, &v)
		r := Retry{Attempt: v.Attempt, Max: v.MaxRetries}
		if v.Status != nil {
			r.Status = *v.Status
		}
		if e, ok := v.Error.(string); ok {
			r.Error = e
		}
		return r
	case "session_title_changed":
		var v struct {
			Title string `json:"title"`
		}
		json.Unmarshal(data, &v)
		if v.Title != "" {
			return Title{Title: v.Title}
		}
	case "compact_boundary":
		return Compacted{}
	}
	return nil
}

func streamEvent(raw json.RawMessage, parent string) Event {
	var ev struct {
		Type    string `json:"type"`
		Index   int    `json:"index"`
		Message struct {
			ID string `json:"id"`
		} `json:"message"`
		ContentBlock struct {
			Type string `json:"type"`
			ID   string `json:"id"`
			Name string `json:"name"`
		} `json:"content_block"`
		Delta struct {
			Type        string `json:"type"`
			Text        string `json:"text"`
			Thinking    string `json:"thinking"`
			PartialJSON string `json:"partial_json"`
		} `json:"delta"`
	}
	if json.Unmarshal(raw, &ev) != nil {
		return nil
	}
	switch ev.Type {
	case "message_start":
		return MessageStart{ID: ev.Message.ID, Parent: parent}
	case "content_block_start":
		return BlockStart{Parent: parent, Index: ev.Index, Kind: ev.ContentBlock.Type,
			ToolID: ev.ContentBlock.ID, ToolName: ev.ContentBlock.Name}
	case "content_block_delta":
		d := BlockDelta{Parent: parent, Index: ev.Index}
		switch ev.Delta.Type {
		case "text_delta":
			d.Kind, d.Text = "text", ev.Delta.Text
		case "thinking_delta":
			d.Kind, d.Text = "thinking", ev.Delta.Thinking
		case "input_json_delta":
			d.Kind, d.Text = "input", ev.Delta.PartialJSON
		default:
			return nil
		}
		return d
	}
	return nil
}

// controlRequest handles a request of the CLI's: it asks to use a tool,
// and other requests are declined.
func (s *Session) controlRequest(id string, raw json.RawMessage) {
	var r struct {
		Subtype        string          `json:"subtype"`
		ToolName       string          `json:"tool_name"`
		Input          json.RawMessage `json:"input"`
		ToolUseID      string          `json:"tool_use_id"`
		Title          string          `json:"title"`
		DisplayName    string          `json:"display_name"`
		Description    string          `json:"description"`
		DecisionReason string          `json:"decision_reason"`
		Options        []Option        `json:"options"`
		Suggestions    json.RawMessage `json:"permission_suggestions"`
		Details        json.RawMessage `json:"details"`
		AgentID        string          `json:"agent_id"`
	}
	json.Unmarshal(raw, &r)
	if r.Subtype != "can_use_tool" {
		s.write(map[string]any{
			"type": "control_response",
			"response": map[string]any{
				"subtype": "error", "request_id": id, "error": "Qogo does not handle " + r.Subtype,
			},
		})
		return
	}
	s.emit(&Permission{RequestID: id, ToolName: r.ToolName, ToolUseID: r.ToolUseID, Title: r.Title,
		DisplayName: r.DisplayName, Description: r.Description, DecisionReason: r.DecisionReason,
		Input: r.Input, Options: r.Options, Suggestions: r.Suggestions, Details: r.Details, AgentID: r.AgentID})
}

// tail keeps the end of what is written to it.
type tail struct {
	mu  sync.Mutex
	buf []byte
	max int
}

func (t *tail) Write(p []byte) (int, error) {
	t.mu.Lock()
	t.buf = append(t.buf, p...)
	if len(t.buf) > t.max {
		t.buf = t.buf[len(t.buf)-t.max:]
	}
	t.mu.Unlock()
	return len(p), nil
}

func (t *tail) String() string {
	t.mu.Lock()
	defer t.mu.Unlock()
	return string(t.buf)
}
