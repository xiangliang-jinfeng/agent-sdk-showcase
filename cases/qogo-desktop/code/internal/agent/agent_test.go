package agent

import (
	"bufio"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

// The test binary is also a fake qodercli: with QOGO_FAKE_CLI set to a
// recording of the real one, it answers initialize with the recording's
// answer, and once a message comes replays the conversation, waiting at
// each permission request for its answer, which it writes to
// QOGO_FAKE_LOG.
func TestMain(m *testing.M) {
	if script := os.Getenv("QOGO_FAKE_CLI"); script != "" {
		fakeCLI(script, os.Getenv("QOGO_FAKE_LOG"))
		os.Exit(0)
	}
	os.Exit(m.Run())
}

func fakeCLI(script, logPath string) {
	data, err := os.ReadFile(script)
	if err != nil {
		os.Exit(2)
	}
	lines := strings.Split(strings.TrimSpace(string(data)), "\n")
	var initAnswer json.RawMessage
	// boot is what the CLI wrote before a message came, around its answer
	// to initialize (""), in a recording marked where the message was sent.
	var boot, convo []string
	for _, l := range lines {
		var v struct {
			Type     string `json:"type"`
			Response struct {
				Response json.RawMessage `json:"response"`
			} `json:"response"`
		}
		json.Unmarshal([]byte(l), &v)
		switch v.Type {
		case "control_response":
			initAnswer = v.Response.Response
			convo = append(convo, "")
		case "qogo_message_sent":
			boot, convo = convo, nil
		default:
			convo = append(convo, l)
		}
	}
	convo = slices.DeleteFunc(convo, func(l string) bool { return l == "" })
	logf, _ := os.Create(logPath)
	defer logf.Close()
	out := bufio.NewWriter(os.Stdout)
	write := func(s string) { out.WriteString(s + "\n"); out.Flush() }
	in := bufio.NewScanner(os.Stdin)
	in.Buffer(nil, 1<<24)
	next := func() map[string]any {
		if !in.Scan() {
			os.Exit(0)
		}
		var m map[string]any
		json.Unmarshal(in.Bytes(), &m)
		return m
	}
	for {
		m := next()
		if m["type"] == "control_request" {
			id := m["request_id"]
			req := m["request"].(map[string]any)
			switch req["subtype"] {
			case "initialize":
				r, _ := json.Marshal(map[string]any{"type": "control_response", "response": map[string]any{
					"subtype": "success", "request_id": id, "response": initAnswer}})
				if boot == nil {
					write(string(r))
				}
				for _, l := range boot {
					if l == "" {
						l = string(r)
					}
					write(l)
				}
			case "interrupt":
				r, _ := json.Marshal(map[string]any{"type": "control_response", "response": map[string]any{
					"subtype": "success", "request_id": id, "response": map[string]any{"still_queued": []string{}}}})
				write(string(r))
				write(`{"type":"result","subtype":"error_during_execution","is_error":true,"result":""}`)
			}
			continue
		}
		if m["type"] != "user" {
			continue
		}
		if b, err := json.Marshal(m); err == nil {
			f, _ := os.OpenFile(logPath+".user", os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
			fmt.Fprintln(f, string(b))
			f.Close()
		}
		if c, _ := json.Marshal(m["message"]); strings.Contains(string(c), "interrupt me") {
			write(`{"type":"stream_event","event":{"type":"message_start","message":{"id":"m1"}},"parent_tool_use_id":null}`)
			continue
		}
		for _, l := range convo {
			write(l)
			if strings.Contains(l, `"can_use_tool"`) {
				for {
					a := next()
					if a["type"] == "control_response" {
						b, _ := json.Marshal(a)
						fmt.Fprintln(logf, string(b))
						break
					}
				}
			}
		}
	}
}

// fake starts a session of the fake CLI replaying a recording, and
// returns its events as they come, and the file of its answers.
func fake(t *testing.T, recording string, answer func(*Session, *Permission)) (*Session, <-chan Event, string) {
	t.Helper()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	logPath := filepath.Join(t.TempDir(), "answers.jsonl")
	script, _ := filepath.Abs(filepath.Join("testdata", recording))
	events := make(chan Event, 4096)
	var s *Session
	var mu sync.Mutex
	s, err = Start(Options{Path: exe, Dir: t.TempDir(),
		Env: append(os.Environ(), "QOGO_FAKE_CLI="+script, "QOGO_FAKE_LOG="+logPath)},
		func(e Event) {
			if p, ok := e.(*Permission); ok && answer != nil {
				mu.Lock()
				ss := s
				mu.Unlock()
				go answer(ss, p)
			}
			events <- e
		})
	if err != nil {
		t.Fatal(err)
	}
	mu.Lock()
	mu.Unlock()
	t.Cleanup(s.Close)
	return s, events, logPath
}

// until collects events until one of type T, which it returns too.
func until[T Event](t *testing.T, events <-chan Event) (T, []Event) {
	t.Helper()
	var seen []Event
	timeout := time.After(10 * time.Second)
	for {
		select {
		case e := <-events:
			seen = append(seen, e)
			if v, ok := e.(T); ok {
				return v, seen
			}
		case <-timeout:
			var zero T
			t.Fatalf("no %T among %d events", zero, len(seen))
			return zero, seen
		}
	}
}

// A turn streams its blocks, completes them as messages, and ends with a
// result; initialize reports the models.
func TestTurn(t *testing.T) {
	s, events, _ := fake(t, "run1.jsonl", nil)
	ready, _ := until[Ready](t, events)
	if ready.Err != nil || len(ready.Models) == 0 || ready.Models[0].Value != "auto" || ready.Account.Email == "" {
		t.Fatalf("ready = %+v", ready)
	}
	if err := s.Send("hello"); err != nil {
		t.Fatal(err)
	}
	res, seen := until[Result](t, events)
	if res.IsError || res.Text == "" || res.NumTurns != 2 {
		t.Errorf("result = %+v", res)
	}
	var text strings.Builder
	var tools, results []string
	var init *Init
	for _, e := range seen {
		switch e := e.(type) {
		case BlockDelta:
			if e.Kind == "text" {
				text.WriteString(e.Text)
			}
		case MessageEvent:
			for _, b := range e.Message.Content {
				switch b.Type {
				case "tool_use":
					tools = append(tools, b.Name)
				case "tool_result":
					results = append(results, b.ResultText())
				}
			}
		case Init:
			init = &e
		}
	}
	if init == nil || init.SessionID == "" {
		t.Errorf("no init: %+v", init)
	}
	if text.String() != res.Text {
		t.Errorf("streamed %q, result %q", text.String(), res.Text)
	}
	if strings.Join(tools, ",") != "Bash,Write" || len(results) != 2 || results[0] != "hi" {
		t.Errorf("tools %q, results %q", tools, results)
	}
}

// A session started ahead of a message announces itself and runs its
// SessionStart hooks, then waits; the message, sent later, starts the turn
// at once. Qogo starts a chat's agent as the chat shows, for that.
func TestWarmStart(t *testing.T) {
	s, events, _ := fake(t, "warm.jsonl", nil)
	ready, before := until[Ready](t, events)
	if ready.Err != nil || len(ready.Models) == 0 {
		t.Fatalf("ready = %+v", ready)
	}
	// Only the skills of the commands are offered, with their hints.
	if len(ready.Skills) != 2 || ready.Skills[0].Name != "simplify" || ready.Skills[0].ArgumentHint != "[<target>]" ||
		ready.Skills[1].Name != "teach" || ready.Skills[1].Description == "" {
		t.Errorf("skills = %+v", ready.Skills)
	}
	if len(before) != 2 {
		t.Fatalf("before ready: %+v", before)
	}
	if init, ok := before[0].(Init); !ok || init.SessionID == "" || init.Cwd != "/work" {
		t.Errorf("no init before a message: %+v", before[0])
	}
	// The hooks it runs as it waits are none of Qogo's business.
	select {
	case e := <-events:
		t.Fatalf("event before a message: %#v", e)
	case <-time.After(200 * time.Millisecond):
	}
	if err := s.Send("hihi"); err != nil {
		t.Fatal(err)
	}
	res, _ := until[Result](t, events)
	if res.IsError || res.Text != "Hi! What can I help you with today?" {
		t.Errorf("result = %+v", res)
	}
}

// An image goes with a message as a block before its text, as qodercli
// takes one, and the model sees it.
func TestImage(t *testing.T) {
	s, events, logPath := fake(t, "image.jsonl", nil)
	until[Ready](t, events)
	img := ImageSource{Type: "base64", MediaType: "image/png", Data: "iVBORw0KGgo="}
	if err := s.Send("What color is this image? Answer in one word.", img); err != nil {
		t.Fatal(err)
	}
	res, _ := until[Result](t, events)
	if res.IsError || res.Text != "Red" {
		t.Errorf("result = %+v", res)
	}
	data, err := os.ReadFile(logPath + ".user")
	if err != nil {
		t.Fatal(err)
	}
	var m struct {
		Message struct {
			Content []Block `json:"content"`
		} `json:"message"`
	}
	json.Unmarshal(data, &m)
	c := m.Message.Content
	if len(c) != 2 || c[0].Type != "image" || c[0].Source == nil || *c[0].Source != img || c[1].Type != "text" {
		t.Errorf("sent %s", data)
	}
}

// A permission request reaches the app, and its answer goes back to the
// CLI: allowed with the call's input, or for the session with the
// request's suggestions for the session alone.
func TestPermission(t *testing.T) {
	n := 0
	var mu sync.Mutex
	s, events, logPath := fake(t, "run2.jsonl", func(s *Session, p *Permission) {
		mu.Lock()
		n++
		first := n == 1
		mu.Unlock()
		if first {
			s.Answer(p, Decision{Allow: true, Scope: "session"})
		} else {
			s.Answer(p, Decision{Allow: false})
		}
	})
	until[Ready](t, events)
	s.Send("go")
	_, seen := until[Result](t, events)
	var perms []*Permission
	for _, e := range seen {
		if p, ok := e.(*Permission); ok {
			perms = append(perms, p)
		}
	}
	if len(perms) != 2 || perms[0].ToolName != "Bash" || len(perms[0].Options) != 3 || perms[1].ToolName != "Edit" {
		t.Fatalf("permissions %+v", perms)
	}
	data, _ := os.ReadFile(logPath)
	answers := strings.Split(strings.TrimSpace(string(data)), "\n")
	if len(answers) != 2 {
		t.Fatalf("answers %q", answers)
	}
	var a struct {
		Response struct {
			RequestID string `json:"request_id"`
			Response  struct {
				Behavior           string           `json:"behavior"`
				UpdatedInput       map[string]any   `json:"updatedInput"`
				PermissionScope    string           `json:"permissionScope"`
				UpdatedPermissions []map[string]any `json:"updatedPermissions"`
				Message            string           `json:"message"`
			} `json:"response"`
		} `json:"response"`
	}
	json.Unmarshal([]byte(answers[0]), &a)
	r := a.Response.Response
	if a.Response.RequestID != perms[0].RequestID || r.Behavior != "allow" || r.UpdatedInput["command"] != "touch c.txt" ||
		r.PermissionScope != "session" || len(r.UpdatedPermissions) != 1 || r.UpdatedPermissions[0]["destination"] != "session" {
		t.Errorf("first answer %s", answers[0])
	}
	json.Unmarshal([]byte(answers[1]), &a)
	if a.Response.Response.Behavior != "deny" || a.Response.Response.Message == "" {
		t.Errorf("second answer %s", answers[1])
	}
}

// Interrupt waits for the CLI's receipt, and the turn ends.
func TestInterrupt(t *testing.T) {
	s, events, _ := fake(t, "run1.jsonl", nil)
	until[Ready](t, events)
	s.Send("interrupt me")
	until[MessageStart](t, events)
	if err := s.Interrupt(); err != nil {
		t.Fatal(err)
	}
	if res, _ := until[Result](t, events); !res.IsError {
		t.Errorf("result %+v", res)
	}
}

// Closing the session ends the CLI and reports its exit; requests after
// fail rather than wait.
func TestClose(t *testing.T) {
	s, events, _ := fake(t, "run1.jsonl", nil)
	until[Ready](t, events)
	s.Close()
	until[Exit](t, events)
	if err := s.Interrupt(); err == nil {
		t.Error("interrupt of a closed session did not fail")
	}
	if err := s.Send("x"); err == nil {
		t.Error("send to a closed session did not fail")
	}
}

// A CLI that is not there fails to start.
func TestStartMissing(t *testing.T) {
	if _, err := Start(Options{Path: filepath.Join(t.TempDir(), "nope")}, nil); err == nil {
		t.Error("started a missing CLI")
	}
	if _, err := Start(Options{}, nil); err == nil {
		t.Error("started without a path")
	}
}

// Transcript lines decode as the stream's do, with what the user typed.
func TestDecodeTranscript(t *testing.T) {
	user := `{"type":"user","uuid":"u1","message":{"role":"user","content":[{"type":"text","text":"<reminder>"}]},"humanInput":{"text":"fix it"},"origin":{"kind":"human"}}`
	m, ok := DecodeMessage([]byte(user))
	if !ok || m.Human != "fix it" || m.Role != "user" || m.Synthetic {
		t.Errorf("user %+v", m)
	}
	str := `{"type":"user","message":{"role":"user","content":"plain"}}`
	if m, _ := DecodeMessage([]byte(str)); m.Text() != "plain" {
		t.Errorf("string content %+v", m)
	}
	res := `{"type":"user","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"t","content":[{"type":"text","text":"a"},{"type":"text","text":"b"}]}]},"toolUseResult":{"stdout":"a"}}`
	if m, _ := DecodeMessage([]byte(res)); m.Content[0].ResultText() != "a\nb" || len(m.ToolUseResult) == 0 {
		t.Errorf("result %+v", m)
	}
	if _, ok := DecodeMessage([]byte(`{"type":"last-prompt"}`)); ok {
		t.Error("decoded a line that is no message")
	}
}

// An image the user sent is kept in a transcript at a URL, which qodercli
// uploaded it to, rather than in base64.
func TestDecodeTranscriptImage(t *testing.T) {
	line, err := os.ReadFile(filepath.Join("testdata", "transcript-image.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	m, ok := DecodeMessage(line)
	if !ok || len(m.Content) != 2 || m.Human != "content of image in zh" {
		t.Fatalf("message %+v", m)
	}
	src := m.Content[0].Source
	if m.Content[0].Type != "image" || src == nil || src.Type != "url" || src.Data != "" ||
		!strings.HasPrefix(src.URL, "https://") || !strings.Contains(src.URL, "_1792151127136.png?Expires=") {
		t.Errorf("image %+v", src)
	}
}

// Args resume a session, or name a new one.
func TestArgs(t *testing.T) {
	a := strings.Join(Args(Options{Resume: "r", SessionID: "s", Model: "m"}), " ")
	if !strings.Contains(a, "--resume r") || strings.Contains(a, "--session-id") || !strings.Contains(a, "--model m") ||
		!strings.Contains(a, "--input-format stream-json") {
		t.Errorf("args %s", a)
	}
	if a := strings.Join(Args(Options{SessionID: "s"}), " "); !strings.Contains(a, "--session-id s") {
		t.Errorf("args %s", a)
	}
}

// Find takes the path it is given, and only an executable.
func TestFindOverride(t *testing.T) {
	dir := t.TempDir()
	p := filepath.Join(dir, "qodercli")
	os.WriteFile(p, []byte("#!/bin/sh\n"), 0o755)
	if got := Find(p); got != p {
		t.Errorf("Find(%q) = %q", p, got)
	}
	os.Chmod(p, 0o644)
	if got := Find(p); got != "" {
		t.Errorf("Find of a file that is not executable = %q", got)
	}
}

// TestRealCLI runs a turn with the qodercli installed, logged in, when
// QOGO_REAL_CLI is set: go test -run RealCLI ./internal/agent.
func TestRealCLI(t *testing.T) {
	if os.Getenv("QOGO_REAL_CLI") == "" {
		t.Skip("set QOGO_REAL_CLI to run a turn with the real qodercli")
	}
	path := Find("")
	if path == "" {
		t.Fatal("qodercli not found")
	}
	events := make(chan Event, 4096)
	s, err := Start(Options{Path: path, Dir: t.TempDir(), Env: Env(), PermissionMode: "default"}, func(e Event) { events <- e })
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if err := s.Send("Reply with exactly the word pong and nothing else. Use no tools."); err != nil {
		t.Fatal(err)
	}
	var ready *Ready
	timeout := time.After(5 * time.Minute)
	for {
		select {
		case e := <-events:
			switch e := e.(type) {
			case Ready:
				ready = &e
			case *Permission:
				s.Answer(e, Decision{Allow: false, Message: "no tools in this test"})
			case Result:
				if e.IsError || !strings.Contains(strings.ToLower(e.Text), "pong") {
					t.Errorf("result %+v", e)
				}
				if ready == nil || ready.Err != nil || len(ready.Models) == 0 {
					t.Errorf("ready %+v", ready)
				}
				return
			case Exit:
				t.Fatalf("exited: %v %s", e.Err, e.Stderr)
			}
		case <-timeout:
			t.Fatal("no result in 5 minutes")
		}
	}
}
