package sessions

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"qogo/internal/transcript"
)

func TestSlug(t *testing.T) {
	for dir, want := range map[string]string{
		"/Users/a/Projects/notes":     "-Users-a-Projects-notes",
		"/private/tmp/x-1/.treehouse": "-private-tmp-x-1--treehouse",
		"/Users/a/My Project/v1.2_ok": "-Users-a-My-Project-v1-2-ok",
		"/Users/a/文档":                 "-Users-a---",
	} {
		if got := Slug(dir); got != want {
			t.Errorf("Slug(%q) = %q, want %q", dir, got, want)
		}
	}
}

func write(t *testing.T, root, dir, id string, mod time.Time, lines ...string) string {
	t.Helper()
	folder := Dir(root, dir)
	os.MkdirAll(folder, 0o755)
	p := filepath.Join(folder, id+".jsonl")
	if err := os.WriteFile(p, []byte(strings.Join(lines, "\n")+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	os.Chtimes(p, mod, mod)
	return p
}

// Sessions list the one changed last first, titled as qodercli titles
// them, without those the user never typed in.
func TestList(t *testing.T) {
	root, dir := t.TempDir(), "/work/app"
	now := time.Now()
	user := func(text string) string {
		return `{"type":"user","message":{"role":"user","content":[{"type":"text","text":"x"}]},"humanInput":{"text":"` + text + `"}}`
	}
	write(t, root, dir, "old", now.Add(-time.Hour), user("first prompt"), `{"type":"last-prompt","lastPrompt":"second prompt"}`)
	write(t, root, dir, "titled", now, user("q"), `{"type":"ai-title","aiTitle":"AI title"}`, `{"type":"custom-title","customTitle":"Mine"}`)
	write(t, root, dir, "ai", now.Add(-time.Minute), user("q"), `{"type":"ai-title","aiTitle":"Fix   the\nbug"}`)
	write(t, root, dir, "empty", now, `{"type":"runtime-config"}`)
	write(t, root, "/work/other", "elsewhere", now, user("other"))
	got := List(root, dir)
	var ids, titles []string
	for _, s := range got {
		ids = append(ids, s.ID)
		titles = append(titles, s.Title)
	}
	if strings.Join(ids, ",") != "titled,ai,old" || strings.Join(titles, "|") != "Mine|Fix the bug|first prompt" {
		t.Errorf("ids %q titles %q", ids, titles)
	}
	if List(root, "/nowhere") != nil {
		t.Error("sessions of a folder without any")
	}
}

// A transcript loads as the stream shows it, its tools ended.
func TestLoad(t *testing.T) {
	root := t.TempDir()
	p := write(t, root, "/w", "s", time.Now(),
		`{"type":"workspace-directories","directories":["/w"]}`,
		`{"type":"user","message":{"role":"user","content":[{"type":"text","text":"<system-reminder>r</system-reminder>"}]},"humanInput":{"text":"list files"}}`,
		`{"type":"assistant","message":{"id":"m1","role":"assistant","content":[{"type":"thinking","thinking":"hmm"}]}}`,
		`{"type":"assistant","message":{"id":"m1","role":"assistant","content":[{"type":"tool_use","id":"t1","name":"Bash","input":{"command":"ls"}}]}}`,
		`{"type":"user","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"t1","content":"a.txt"}]},"toolUseResult":{"stdout":"a.txt"}}`,
		`{"type":"assistant","isSidechain":true,"message":{"id":"x","role":"assistant","content":[{"type":"text","text":"side"}]}}`,
		`{"type":"assistant","message":{"id":"m2","role":"assistant","content":[{"type":"text","text":"One file."}]}}`,
		`{"type":"assistant","message":{"id":"m3","role":"assistant","content":[{"type":"tool_use","id":"t2","name":"Read","input":{}}]}}`,
		`not json`,
	)
	tr, err := Load(p)
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, it := range tr.Items {
		got = append(got, it.Text+it.ToolName+it.Output)
	}
	if strings.Join(got, "|") != "list files|hmm|Basha.txt|One file.|Read|" {
		t.Errorf("items %q", got)
	}
	if tool := tr.Items[len(tr.Items)-2]; tool.Kind != transcript.Tool || !tool.Finished {
		t.Errorf("a tool cut short is not ended: %+v", tool)
	}
	if tr.Last().Kind != transcript.Done {
		t.Errorf("the turn does not end: %+v", tr.Last())
	}
	if tr.Running {
		t.Error("a loaded transcript runs")
	}
}

// A rename titles the session before its AI's title.
func TestRename(t *testing.T) {
	root, dir := t.TempDir(), "/w"
	p := write(t, root, dir, "s", time.Now(),
		`{"type":"user","message":{"role":"user","content":"hi"},"humanInput":{"text":"hi"}}`,
		`{"type":"ai-title","aiTitle":"Greeting"}`)
	if err := Rename(p, "s", "My title"); err != nil {
		t.Fatal(err)
	}
	list := List(root, dir)
	if len(list) != 1 || list[0].Title != "My title" {
		t.Errorf("list %+v", list)
	}
	data, _ := os.ReadFile(p)
	if !strings.HasSuffix(string(data), `{"type":"custom-title","sessionId":"s","customTitle":"My title"}`+"\n") {
		t.Errorf("transcript %s", data)
	}
}

// Lines longer than the reader's buffer title the session as short ones
// do, those passed over and those read; a line whose type is not first
// is still read for a title.
func TestListLongLines(t *testing.T) {
	root, dir := t.TempDir(), "/w"
	big := strings.Repeat("x", 200<<10)
	write(t, root, dir, "long", time.Now(),
		`{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"`+big+` \"type\":\"ai-title\""}]}}`,
		`{"type":"user","message":{"role":"user","content":"x"},"humanInput":{"text":"first `+big[:70<<10]+`"}}`,
		`{"aiTitle":"Out of order","type":"ai-title"}`,
		`{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"`+big+`"}]}}`,
	)
	list := List(root, dir)
	if len(list) != 1 || list[0].Title != "Out of order" {
		t.Errorf("list %+v", list)
	}
	write(t, root, dir, "long", time.Now().Add(time.Second),
		`{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"`+big+`"}]}}`,
		`{"type":"user","message":{"role":"user","content":"x"},"humanInput":{"text":"first `+big[:70<<10]+`"}}`,
	)
	if list := List(root, dir); len(list) != 1 || !strings.HasPrefix(list[0].Title, "first xxx") {
		t.Errorf("a long first message does not title it: %+v", list)
	}
}

// go test -run '^$' -bench List ./internal/sessions
// BenchmarkList lists the sessions of a folder of long transcripts, none
// of their titles kept.
func BenchmarkList(b *testing.B) {
	root, dir := b.TempDir(), "/w"
	out := strings.Repeat("output of a tool ", 4<<10)
	t := &testing.T{}
	for i := range 50 {
		lines := []string{`{"type":"user","message":{"role":"user","content":"x"},"humanInput":{"text":"prompt"}}`}
		for range 40 {
			lines = append(lines,
				`{"type":"assistant","message":{"role":"assistant","content":[{"type":"tool_use","id":"t","name":"Bash","input":{}}]}}`,
				`{"type":"user","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"t","content":"`+out+`"}]}}`)
		}
		lines = append(lines, `{"type":"ai-title","aiTitle":"Title"}`)
		write(t, root, dir, fmt.Sprint("s", i), time.Now(), lines...)
	}
	b.ReportAllocs()
	for b.Loop() {
		titles.m = nil
		List(root, dir)
	}
}
