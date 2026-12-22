package agent

import (
	"bufio"
	"os"
	"testing"
)

// results are the tool results of a recording, by the name of the tool
// called.
func results(t *testing.T, recording string) (byTool map[string][]Block, structured map[string][]Message) {
	t.Helper()
	f, err := os.Open("testdata/" + recording)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	names := map[string]string{}
	byTool, structured = map[string][]Block{}, map[string][]Message{}
	sc := bufio.NewScanner(f)
	sc.Buffer(nil, 1<<24)
	for sc.Scan() {
		m, ok := DecodeMessage(sc.Bytes())
		if !ok {
			continue
		}
		for _, b := range m.Content {
			switch b.Type {
			case "tool_use":
				names[b.ID] = b.Name
			case "tool_result":
				name := names[b.ToolUseID]
				byTool[name] = append(byTool[name], b)
				structured[name] = append(structured[name], m)
			}
		}
	}
	return byTool, structured
}

// A Read's result, recorded, reads as the file, from its structured
// result and from its text alike.
func TestDecodeRead(t *testing.T) {
	byTool, msgs := results(t, "run2.jsonl")
	if len(byTool["Read"]) == 0 {
		t.Fatal("no Read in the recording")
	}
	b, m := byTool["Read"][0], msgs["Read"][0]
	r, ok := DecodeRead(m.ToolUseResult, b.ResultText())
	if !ok || r.Path != "a.txt" || r.Content != "hello\n" || r.StartLine != 1 || r.TotalLines != 2 || !r.Whole() {
		t.Errorf("structured: %+v %v", r, ok)
	}
	r, ok = DecodeRead(nil, b.ResultText())
	if !ok || r.Content != "hello\n" || r.StartLine != 1 {
		t.Errorf("text: %+v %v", r, ok)
	}
	if r, ok := DecodeRead(nil, "    10\tfunc a() {\n    11\t}"); !ok || r.StartLine != 10 || r.Content != "func a() {\n}" || r.Whole() {
		t.Errorf("numbered from 10: %+v %v", r, ok)
	}
	if r := (ReadResult{StartLine: 1, NumLines: 50, TotalLines: 120}); r.Whole() {
		t.Error("50 lines of 120 read whole")
	}
	if _, ok := DecodeRead(nil, "File does not exist."); ok {
		t.Error("an error read as a file")
	}
}

// TaskCreate and TaskUpdate, as a session recorded them, give the tasks
// made and what became of them.
func TestDecodeTasks(t *testing.T) {
	byTool, msgs := results(t, "tasks.jsonl")
	var made []TaskCreated
	for i, b := range byTool["TaskCreate"] {
		c, ok := DecodeTaskCreate(msgs["TaskCreate"][i].ToolUseResult, b.ResultText())
		if !ok {
			t.Fatalf("TaskCreate %d: %s", i, b.ResultText())
		}
		if text, _ := DecodeTaskCreate(nil, b.ResultText()); text != c {
			t.Errorf("from its text %+v, structured %+v", text, c)
		}
		made = append(made, c)
	}
	if len(made) != 2 || made[0].ID != "1" || made[1].ID != "2" ||
		made[1].Subject != "Verify rendering and animation in a browser" {
		t.Errorf("made %+v", made)
	}
	var got []TaskUpdated
	for i, b := range byTool["TaskUpdate"] {
		u, ok := DecodeTaskUpdate(msgs["TaskUpdate"][i].ToolUseResult, b.ResultText())
		if !ok {
			t.Fatalf("TaskUpdate %d: %s", i, b.ResultText())
		}
		got = append(got, u)
	}
	want := []TaskUpdated{{"2", "in_progress"}, {"1", "completed"}, {"2", "completed"}}
	if len(got) != len(want) {
		t.Fatalf("updates %+v", got)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("update %d: %+v, want %+v", i, got[i], want[i])
		}
	}
	if _, ok := DecodeTaskUpdate([]byte(`{"success":false,"taskId":"9"}`), ""); ok {
		t.Error("a failed update applies")
	}
}

// MCP tools, as sessions called them, by name or through mcp_call and
// mcp_get, read as their server and tool.
func TestMCPTools(t *testing.T) {
	f, err := os.Open("testdata/mcp.jsonl")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	type st struct{ server, tool string }
	var got []st
	sc := bufio.NewScanner(f)
	sc.Buffer(nil, 1<<24)
	for sc.Scan() {
		m, _ := DecodeMessage(sc.Bytes())
		for _, b := range m.Content {
			if b.Type != "tool_use" {
				continue
			}
			name := b.Name
			if callee, ok := MCPCallee(b.Name, b.InputMap()); ok {
				name = callee
			}
			server, tool, ok := MCPTool(name)
			if !ok {
				t.Errorf("%s: not an MCP tool", name)
			}
			got = append(got, st{server, tool})
		}
	}
	want := []st{{"computer-use", "get_app_state"}, {"computer-use", "list_apps"}, {"arena", "get_api_doc"},
		{"cua-driver", "list_apps"}, {"qoder-sites", "get_local_context"}}
	if len(got) != len(want) {
		t.Fatalf("got %v", got)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("%d: %v, want %v", i, got[i], want[i])
		}
	}
	for name, server := range map[string]string{"mcp__plugin_acme_my_server__x": "my_server", "mcp__plugin_solo__x": "solo"} {
		if s, _, _ := MCPTool(name); s != server {
			t.Errorf("MCPTool(%q) server %q, want %q", name, s, server)
		}
	}
	if _, _, ok := MCPTool("Bash"); ok {
		t.Error("Bash is an MCP tool")
	}
}
