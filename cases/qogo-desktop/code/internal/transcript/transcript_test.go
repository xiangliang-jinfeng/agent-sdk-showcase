package transcript

import (
	"os"
	"slices"
	"strings"
	"testing"

	"qogo/internal/agent"
)

// replay applies the events of a recording of qodercli's stream.
func replay(t *testing.T, tr *Transcript, name string) {
	t.Helper()
	data, err := os.ReadFile("../agent/testdata/" + name)
	if err != nil {
		t.Fatal(err)
	}
	for _, l := range strings.Split(strings.TrimSpace(string(data)), "\n") {
		if e := agent.Parse([]byte(l)); e != nil {
			tr.Apply(e)
		}
	}
}

func kinds(tr *Transcript) string {
	names := map[Kind]string{User: "user", Text: "text", Thinking: "thinking", Tool: "tool", Notice: "notice", Error: "error", Done: "done"}
	var out []string
	for _, it := range tr.Items {
		out = append(out, names[it.Kind])
	}
	return strings.Join(out, ",")
}

// A turn as it streams: the thinking, two tools with their results, and
// the answer, each once, though each block comes as deltas and again
// whole.
func TestStreamedTurn(t *testing.T) {
	tr := New()
	tr.AddUser("go")
	if !tr.Running {
		t.Fatal("not running after a message")
	}
	replay(t, tr, "run1.jsonl")
	if got := kinds(tr); got != "user,thinking,tool,tool,text,done" {
		t.Fatalf("items %s", got)
	}
	if tr.Running {
		t.Error("still running after the result")
	}
	bash, write := tr.Items[2], tr.Items[3]
	if bash.ToolName != "Bash" || bash.Input["command"] != "echo hi" || bash.Output != "hi" || !bash.Finished || len(bash.Structured) == 0 {
		t.Errorf("bash %+v", bash)
	}
	if write.ToolName != "Write" || !write.Finished || write.IsError {
		t.Errorf("write %+v", write)
	}
	text := tr.Items[4]
	if text.Streaming || text.Text != "`echo hi` printed `hi`; created b.txt with `ok`." {
		t.Errorf("text %+v", text)
	}
	if tr.Items[1].Streaming || !strings.HasPrefix(tr.Items[1].Text, "The user wants") {
		t.Errorf("thinking %+v", tr.Items[1])
	}
	if d := tr.Last(); d.Result == nil || d.Result.NumTurns != 2 {
		t.Errorf("done %+v", d)
	}
}

// Text shows as it streams, before its message completes it.
func TestStreaming(t *testing.T) {
	tr := New()
	tr.AddUser("hi")
	tr.Apply(agent.MessageStart{ID: "m"})
	tr.Apply(agent.BlockStart{Index: 0, Kind: "text"})
	tr.Apply(agent.BlockDelta{Index: 0, Kind: "text", Text: "Hel"})
	tr.Apply(agent.BlockDelta{Index: 0, Kind: "text", Text: "lo"})
	it := tr.Last()
	if it.Kind != Text || it.Text != "Hello" || !it.Streaming {
		t.Fatalf("streaming %+v", it)
	}
	rev := it.Rev
	tr.Apply(agent.MessageEvent{Message: agent.Message{Role: "assistant", ID: "m", Content: []agent.Block{{Type: "text", Text: "Hello!"}}}})
	if len(tr.Items) != 2 || it.Text != "Hello!" || it.Streaming || it.Rev == rev {
		t.Errorf("completed %+v, %d items", it, len(tr.Items))
	}
}

// A subagent's steps count on its call rather than showing as items, and
// its stream is not the main conversation's.
func TestSubagent(t *testing.T) {
	tr := New()
	tr.AddMessage(agent.Message{Role: "assistant", ID: "m", Content: []agent.Block{{Type: "tool_use", ID: "t1", Name: "Agent"}}})
	tr.Apply(agent.BlockStart{Parent: "t1", Index: 0, Kind: "text"})
	tr.AddMessage(agent.Message{Role: "assistant", Parent: "t1", Content: []agent.Block{{Type: "tool_use", ID: "s1", Name: "Grep"}}})
	tr.AddMessage(agent.Message{Role: "assistant", Parent: "t1", Content: []agent.Block{{Type: "tool_use", ID: "s2", Name: "Read"}}})
	if len(tr.Items) != 1 || tr.Items[0].Steps != 2 || tr.Items[0].Activity != "Read" {
		t.Errorf("items %+v", tr.Items)
	}
}

// An interrupted turn notes it, and its tools without a result end.
func TestInterrupted(t *testing.T) {
	tr := New()
	tr.AddUser("go")
	tr.AddMessage(agent.Message{Role: "assistant", ID: "m", Content: []agent.Block{{Type: "tool_use", ID: "t1", Name: "Bash"}}})
	tr.Apply(agent.Result{Subtype: "error_during_execution", IsError: true})
	if got := kinds(tr); got != "user,tool,notice" {
		t.Fatalf("items %s", got)
	}
	if it := tr.Items[1]; !it.Finished || !it.IsError {
		t.Errorf("tool %+v", it)
	}
	if tr.Running {
		t.Error("still running")
	}
}

// A CLI that dies in a turn ends it with the last line it wrote.
func TestExit(t *testing.T) {
	tr := New()
	tr.AddUser("go")
	tr.Apply(agent.Exit{Stderr: "warming\nError: not logged in\n"})
	if it := tr.Last(); it.Kind != Error || it.Text != "The agent stopped: not logged in" || tr.Running {
		t.Errorf("last %+v", it)
	}
	tr.Apply(agent.Exit{})
	if len(tr.Items) != 2 {
		t.Errorf("an exit while idle added %+v", tr.Last())
	}
}

// What the user typed shows, rather than what the CLI wrapped it in or
// wrote in their place.
func TestUserMessages(t *testing.T) {
	tr := New()
	tr.AddMessage(agent.Message{Role: "user", Human: "typed", Content: []agent.Block{{Type: "text", Text: "<system-reminder>x</system-reminder>typed"}}})
	tr.AddMessage(agent.Message{Role: "user", Content: []agent.Block{{Type: "text", Text: "<system-reminder>only</system-reminder>"}}})
	tr.AddMessage(agent.Message{Role: "user", Synthetic: true, Content: []agent.Block{{Type: "text", Text: "synthetic"}}})
	tr.AddMessage(agent.Message{Role: "user", Content: []agent.Block{{Type: "text", Text: "plain"}}})
	var texts []string
	for _, it := range tr.Items {
		texts = append(texts, it.Text)
	}
	if strings.Join(texts, "|") != "typed|plain" {
		t.Errorf("texts %q", texts)
	}
}

// An image the user sent shows with their message, alone or with text.
func TestUserImages(t *testing.T) {
	tr := New()
	img := agent.ImageSource{Type: "base64", MediaType: "image/png", Data: "AAAA"}
	tr.AddMessage(agent.Message{Role: "user", Content: []agent.Block{{Type: "image", Source: &img}, {Type: "text", Text: "what is it"}}})
	tr.AddMessage(agent.Message{Role: "user", Content: []agent.Block{{Type: "image", Source: &img}}})
	if len(tr.Items) != 2 || tr.Items[0].Text != "what is it" || len(tr.Items[0].Images) != 1 ||
		tr.Items[1].Text != "" || len(tr.Items[1].Images) != 1 || tr.Items[1].Images[0] != img {
		t.Errorf("items %+v", tr.Items)
	}
	// As a transcript keeps it, at a URL.
	at := agent.ImageSource{Type: "url", URL: "https://example.com/a.png?Expires=1"}
	tr.AddMessage(agent.Message{Role: "user", Content: []agent.Block{{Type: "image", Source: &at}}})
	if it := tr.Items[len(tr.Items)-1]; len(it.Images) != 1 || it.Images[0] != at {
		t.Errorf("url image %+v", it)
	}
}

// Turns read from disk end after their reply: those with text, not
// interrupted.
func TestEndTurns(t *testing.T) {
	tr := New()
	for _, k := range []Kind{User, User, Text, Tool, User, Text, Done, User, Error, User, Text, Notice, User, Tool,
		User, Thinking, Text} {
		tr.Items = append(tr.Items, &Item{Kind: k})
	}
	tr.EndTurns()
	var got []Kind
	for _, it := range tr.Items {
		got = append(got, it.Kind)
	}
	want := []Kind{User, User, Text, Tool, Done, User, Text, Done, User, Error, User, Text, Notice, User, Tool,
		User, Thinking, Text, Done}
	if !slices.Equal(got, want) {
		t.Errorf("kinds %v, want %v", got, want)
	}
}
