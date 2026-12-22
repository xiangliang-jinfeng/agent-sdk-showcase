package main

import (
	"encoding/json"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/egoist/mygo/ui"

	"qogo/internal/agent"
	"qogo/internal/highlight"
	"qogo/internal/sessions"
	"qogo/internal/settings"
	"qogo/internal/transcript"
)

// fakeHost is the desktop of a window in tests.
type fakeHost struct {
	title    string
	folder   string // what the open dialog chooses
	revealed []string
	clip     []byte   // the image on the clipboard
	clipped  []string // the files on the clipboard
	copied   [][]byte // the images copied
	images   []string // what the open dialog chooses for images
	menus    int      // how many times the menu was built again
}

func (h *fakeHost) openFolder(done func(string)) { done(h.folder) }
func (h *fakeHost) setTitle(t string)            { h.title = t }
func (h *fakeHost) menuChanged()                 { h.menus++ }
func (h *fakeHost) clipboardFiles() []string     { return h.clipped }
func (h *fakeHost) copyImage(png []byte) error {
	h.copied = append(h.copied, png)
	return nil
}
func (h *fakeHost) setAppearance(string)   {}
func (h *fakeHost) reveal(p string)        { h.revealed = append(h.revealed, p) }
func (h *fakeHost) installCLI()            {}
func (h *fakeHost) clipboardImage() []byte { return h.clip }
func (h *fakeHost) openImages(done func([]string)) {
	if len(h.images) > 0 {
		done(h.images)
	}
}

// fakeRun is an agent in tests: it records what it is asked, and the
// test sends its events.
type fakeRun struct {
	mu      sync.Mutex
	opts    agent.Options
	images  [][]agent.ImageSource // the images of each message sent
	handle  func(agent.Event)
	sent    []string
	answers []agent.Decision
	stopped int
	models  []string
	modes   []string
	closed  bool
}

func (f *fakeRun) Send(text string, images ...agent.ImageSource) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.sent = append(f.sent, text)
	f.images = append(f.images, images)
	return nil
}
func (f *fakeRun) Interrupt() error {
	f.mu.Lock()
	f.stopped++
	f.mu.Unlock()
	f.handle(agent.Result{Subtype: "error_during_execution", IsError: true})
	return nil
}
func (f *fakeRun) SetModel(m string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.models = append(f.models, m)
	return nil
}
func (f *fakeRun) SetPermissionMode(m string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.modes = append(f.modes, m)
	return nil
}
func (f *fakeRun) Answer(_ *agent.Permission, d agent.Decision) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.answers = append(f.answers, d)
	return nil
}
func (f *fakeRun) Close() {
	f.mu.Lock()
	f.closed = true
	f.mu.Unlock()
}

func (f *fakeRun) sentCopy() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.sent...)
}

// harness is a window of the app in a tester, its agents fakes.
type harness struct {
	t    *testing.T
	a    *app
	h    *fakeHost
	tt   *ui.Tester
	mu   sync.Mutex
	runs []*fakeRun
}

func newHarness(t *testing.T, folder string, setup ...func(a *app)) *harness {
	t.Helper()
	s := settings.Load("")
	if folder != "" {
		s.AddProject(folder)
		s.Window.Folder = folder
	}
	h := &fakeHost{}
	cat := &catalog{probing: true, models: []agent.Model{
		{Value: "auto", DisplayName: "Auto", IsDefault: true},
		{Value: "ultimate", DisplayName: "Ultimate", PriceFactor: 2},
	}}
	a := newApp(h, s, cat)
	a.sessionsRoot = filepath.Join(t.TempDir(), "projects")
	a.findCLI = func(string) string { return "/fake/qodercli" }
	a.env = func() []string { return nil }
	for _, f := range setup {
		f(a)
	}
	hn := &harness{t: t, a: a, h: h}
	a.start = func(opts agent.Options, handle func(agent.Event)) (runner, error) {
		r := &fakeRun{opts: opts, handle: handle}
		hn.mu.Lock()
		hn.runs = append(hn.runs, r)
		hn.mu.Unlock()
		return r, nil
	}
	hn.tt = ui.NewTester(a.view, 1200, 800)
	// The panes open and close at once, as with Reduce Motion.
	hn.tt.SetPreferences(ui.Preferences{ReduceMotion: true, TextScale: 1})
	return hn
}

// until draws frames until ok, which the posts of goroutines may take.
func (hn *harness) until(what string, ok func() bool) {
	hn.t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for !ok() {
		if time.Now().After(deadline) {
			hn.t.Fatalf("timed out waiting for %s; texts %q", what, hn.tt.Texts())
		}
		time.Sleep(5 * time.Millisecond)
		// The Tester's clock stands still until moved, as the
		// animations waited for need it to.
		hn.tt.Advance(5 * time.Millisecond)
		hn.tt.Frame()
	}
}

func (hn *harness) run(i int) *fakeRun {
	hn.t.Helper()
	hn.until("an agent", func() bool {
		hn.mu.Lock()
		defer hn.mu.Unlock()
		return len(hn.runs) > i
	})
	hn.mu.Lock()
	defer hn.mu.Unlock()
	return hn.runs[i]
}

// curRun is the agent of the chat shown, once it runs.
func (hn *harness) curRun() *fakeRun {
	hn.t.Helper()
	hn.until("the chat's agent", func() bool { return hn.a.cur != nil && hn.a.cur.run != nil })
	return hn.a.cur.run.(*fakeRun)
}

// emit sends events of the agent, as it would, and draws them.
func (hn *harness) emit(r *fakeRun, events ...agent.Event) {
	for _, e := range events {
		r.handle(e)
	}
	hn.tt.Frame()
	hn.tt.Frame()
}

func (hn *harness) click(s string) {
	hn.t.Helper()
	if err := hn.tt.Click(s); err != nil {
		hn.t.Fatalf("click %q: %v; texts %q", s, err, hn.tt.Texts())
	}
	hn.tt.Frame()
}

// send types a message in the composer and presses Enter.
func (hn *harness) send(text string) {
	hn.t.Helper()
	hn.until("the composer", func() bool { return hn.a.cur != nil })
	hn.click("Message")
	hn.tt.Type(text)
	hn.tt.Key(0, ui.KeyEnter)
	hn.tt.Frame()
}

// A message starts the agent in the folder, as a new session of the
// chat's ID; what it streams shows, and the turn ends with what it took.
func TestSendStreams(t *testing.T) {
	dir := t.TempDir()
	hn := newHarness(t, dir)
	hn.tt.Frame()
	if !hn.tt.HasText("Explore, build and review " + filepath.Base(dir) + " with Qoder.") {
		t.Fatalf("no empty chat: %q", hn.tt.Texts())
	}
	// The agent starts with the chat shown, ahead of a message.
	r := hn.curRun()
	if len(r.sentCopy()) != 0 {
		t.Fatalf("sent %q", r.sentCopy())
	}
	hn.send("list the files")
	hn.until("the message sent", func() bool { return len(r.sentCopy()) == 1 })
	if r.opts.Dir != dir || r.opts.SessionID != hn.a.cur.id || r.opts.Resume != "" || r.opts.Path != "/fake/qodercli" {
		t.Errorf("options %+v", r.opts)
	}
	if got := r.sentCopy()[0]; got != "list the files" {
		t.Errorf("sent %q", got)
	}
	if hn.a.cur.draft != "" {
		t.Errorf("draft kept: %q", hn.a.cur.draft)
	}
	if !hn.tt.HasText("list the files") || !hn.tt.HasText("Working…") {
		t.Errorf("texts %q", hn.tt.Texts())
	}
	hn.emit(r,
		agent.Init{SessionID: hn.a.cur.id, Model: "auto"},
		agent.MessageStart{ID: "m1"},
		agent.BlockStart{Index: 0, Kind: "text"},
		agent.BlockDelta{Index: 0, Kind: "text", Text: "Two **files**"},
	)
	if !hn.tt.HasText("files") || !hn.tt.HasText("Two ") {
		t.Errorf("streamed text not shown: %q", hn.tt.Texts())
	}
	// What the turn took is counted from the message on, not by the CLI.
	hn.a.cur.turnAt = time.Now().Add(-2500 * time.Millisecond)
	hn.emit(r,
		agent.MessageEvent{Message: agent.Message{Role: "assistant", ID: "m1", Content: []agent.Block{{Type: "text", Text: "Two **files**: a and b."}}}},
		agent.Result{Subtype: "success", DurationMS: 900, Credits: 0.5},
	)
	if !hn.tt.HasText("Done in 2.5s · 0.50 credits") || hn.tt.HasText("Working…") {
		t.Errorf("texts %q", hn.tt.Texts())
	}
	// The chat is in the sidebar by its first message, and titles the
	// window.
	if !hn.tt.HasText("list the files") || !strings.HasPrefix(hn.h.title, "list the files") {
		t.Errorf("title %q", hn.h.title)
	}
}

// Shift+Enter starts a new line rather than sending.
func TestShiftEnter(t *testing.T) {
	hn := newHarness(t, t.TempDir())
	hn.tt.Frame()
	hn.until("the composer", func() bool { return hn.a.cur != nil })
	hn.click("Message")
	hn.tt.Type("one")
	hn.tt.Key(ui.Shift, ui.KeyEnter)
	hn.tt.Type("two")
	hn.tt.Frame()
	if hn.a.cur.draft != "one\ntwo" {
		t.Errorf("draft %q", hn.a.cur.draft)
	}
	if r := hn.curRun(); len(r.sentCopy()) != 0 {
		t.Error("Shift+Enter sent")
	}
}

func TestActionAndFunctionalContrast(t *testing.T) {
	linear := func(v uint8) float64 {
		x := float64(v) / 255
		if x <= 0.04045 {
			return x / 12.92
		}
		return math.Pow((x+0.055)/1.055, 2.4)
	}
	luminance := func(c ui.Color) float64 {
		return 0.2126*linear(c.R) + 0.7152*linear(c.G) + 0.0722*linear(c.B)
	}
	for _, p := range []*palette{lightPalette(), darkPalette()} {
		for _, pair := range []struct {
			name   string
			fg, bg ui.Color
		}{
			{"functional", p.functional, p.bg},
			{"functional on chrome", p.functional, p.chrome},
			{"functional on code", p.functional, p.code},
			{"functional on badge", p.functional, p.fill2},
			{"muted", p.muted, p.bg},
			{"muted on chrome", p.muted, p.chrome},
			{"faint", p.faint, p.bg},
			{"faint on chrome", p.faint, p.chrome},
			{"faint on code", p.faint, p.code},
			{"quiet", p.quiet, p.bg},
			{"quiet on tool output", p.quiet, p.fill3},
			{"link", p.link, p.bg},
			{"error label", p.danger, p.bg},
			{"faded failure label", p.danger.Alpha(0.85).Over(p.bg), p.bg},
			{"warning", p.warning, p.bg},
			{"success", p.success, p.bg},
			{"added", p.added, p.panel},
			{"removed", p.removed, p.panel},
			{"code comment", p.syntax[highlight.Comment], p.code},
			{"selected chat", p.text, p.active.Over(p.chrome)},
			{"selected chat metadata", p.faint, p.active.Over(p.chrome)},
			{"selected control", p.accent, p.active.Over(p.bg)},
			{"affirmative", p.fillText, p.fill},
			{"affirmative hover", p.fillText, p.fillHover},
			{"danger", p.danger, p.danger.Alpha(0.12).Over(p.surface)},
			{"danger hover", p.danger, p.danger.Alpha(0.2).Over(p.surface)},
		} {
			fg, bg := luminance(pair.fg), luminance(pair.bg)
			contrast := (max(fg, bg) + 0.05) / (min(fg, bg) + 0.05)
			if contrast < 4.5 {
				t.Errorf("%s dark=%v contrast %.2f, want at least 4.5", pair.name, p.dark, contrast)
			}
		}
		// Each tier of secondary text stays quieter than the one above it.
		bg := luminance(p.bg)
		contrast := func(c ui.Color) float64 {
			fg := luminance(c)
			return (max(fg, bg) + 0.05) / (min(fg, bg) + 0.05)
		}
		tiers := []struct {
			name string
			c    ui.Color
		}{{"text", p.text}, {"muted", p.muted}, {"functional", p.functional}, {"faint", p.faint}, {"quiet", p.quiet}}
		for i := 1; i < len(tiers); i++ {
			if hi, lo := contrast(tiers[i-1].c), contrast(tiers[i].c); hi <= lo {
				t.Errorf("dark=%v %s contrast %.2f is not above %s %.2f", p.dark, tiers[i-1].name, hi, tiers[i].name, lo)
			}
		}
	}
}

func TestPermissionActionTones(t *testing.T) {
	if got := optionTone(agent.Option{Allowed: true}, true); got != actionAffirmative {
		t.Errorf("primary approval tone = %v", got)
	}
	if got := optionTone(agent.Option{Allowed: true}, false); got != actionNeutral {
		t.Errorf("secondary approval tone = %v", got)
	}
	if got := optionTone(agent.Option{Outcome: "cancel"}, false); got != actionDanger {
		t.Errorf("rejection tone = %v", got)
	}
}

// A tool the agent asks to run waits for the user: the card shows the
// command and the request's options, and the choice goes back.
func TestPermission(t *testing.T) {
	hn := newHarness(t, t.TempDir())
	hn.tt.Frame()
	hn.send("make a file")
	r := hn.run(0)
	hn.until("sent", func() bool { return len(r.sentCopy()) == 1 })
	perm := &agent.Permission{RequestID: "p1", ToolName: "Bash", ToolUseID: "t1", Input: []byte(`{"command":"touch c.txt"}`),
		Description: "Create c.txt", Options: []agent.Option{
			{Outcome: "proceed_once", Name: "Allow once", Allowed: true},
			{Outcome: "proceed_always_and_save", Name: `Always allow "touch"`, Allowed: true},
			{Outcome: "cancel", Name: "No"},
		}}
	hn.emit(r, perm)
	if !hn.tt.HasText("Run this command?") || !hn.tt.HasText("touch c.txt") || !hn.tt.HasText("Waiting for you") {
		t.Fatalf("texts %q", hn.tt.Texts())
	}
	hn.click(`Always allow "touch"`)
	if len(r.answers) != 1 || !r.answers[0].Allow || r.answers[0].Scope != "persist" {
		t.Errorf("answers %+v", r.answers)
	}
	if hn.tt.HasText("Run this command?") {
		t.Error("the card stays after the answer")
	}
	hn.emit(r, &agent.Permission{RequestID: "p2", ToolName: "Bash", Input: []byte(`{"command":"rm -rf x"}`)})
	hn.click("Deny")
	if len(r.answers) != 2 || r.answers[1].Allow {
		t.Errorf("answers %+v", r.answers)
	}
	// A request the CLI withdraws goes.
	hn.emit(r, &agent.Permission{RequestID: "p3", ToolName: "Bash", Input: []byte(`{"command":"ls"}`)})
	hn.emit(r, agent.Canceled{RequestID: "p3"})
	if hn.tt.HasText("Run this command?") {
		t.Error("a withdrawn request shows")
	}
}

// AskUserQuestion's answers go back as the call's input.
func TestQuestions(t *testing.T) {
	hn := newHarness(t, t.TempDir())
	hn.tt.Frame()
	hn.send("ask me")
	r := hn.run(0)
	hn.until("sent", func() bool { return len(r.sentCopy()) == 1 })
	hn.emit(r, &agent.Permission{RequestID: "q", ToolName: "AskUserQuestion", Input: []byte(`{"questions":[
		{"question":"Which color?","header":"Color","multiSelect":false,"options":[{"label":"Red","description":"warm"},{"label":"Blue","description":"cool"}]}]}`)})
	if !hn.tt.HasText("Which color?") || !hn.tt.HasText("warm") {
		t.Fatalf("texts %q", hn.tt.Texts())
	}
	hn.click("Answer") // nothing chosen yet: disabled
	if len(r.answers) != 0 {
		t.Fatal("answered without a choice")
	}
	hn.click("Blue")
	hn.click("Answer")
	if len(r.answers) != 1 || !r.answers[0].Allow {
		t.Fatalf("answers %+v", r.answers)
	}
	ans, _ := r.answers[0].Input["answers"].(map[string]string)
	if ans["Which color?"] != "Blue" || r.answers[0].Input["questions"] == nil {
		t.Errorf("input %+v", r.answers[0].Input)
	}
}

// A message sent while a turn runs waits in a queue, and goes once the
// turn ends; Stop interrupts the turn.
func TestQueueAndStop(t *testing.T) {
	hn := newHarness(t, t.TempDir())
	hn.tt.Frame()
	hn.send("first")
	r := hn.run(0)
	hn.until("sent", func() bool { return len(r.sentCopy()) == 1 })
	hn.send("second")
	if !hn.tt.HasText("Queued") || len(r.sentCopy()) != 1 {
		t.Fatalf("not queued: %q", hn.tt.Texts())
	}
	hn.click("Stop")
	hn.until("the interrupt", func() bool { return r.stopped == 1 })
	hn.tt.Frame()
	hn.until("the queued message", func() bool { return len(r.sentCopy()) == 2 })
	if got := r.sentCopy()[1]; got != "second" {
		t.Errorf("sent %q", got)
	}
	if !hn.tt.HasText("Interrupted") || hn.tt.HasText("Queued") {
		t.Errorf("texts %q", hn.tt.Texts())
	}
}

// The agent's exit while a turn runs ends it, saying why, and the next
// message starts it again, resuming the session.
func TestExitAndResume(t *testing.T) {
	hn := newHarness(t, t.TempDir())
	hn.tt.Frame()
	hn.send("hello")
	r := hn.run(0)
	hn.until("sent", func() bool { return len(r.sentCopy()) == 1 })
	hn.emit(r, agent.Exit{Stderr: "Error: Not logged in"})
	if !hn.tt.HasText("The agent stopped: Not logged in") {
		t.Fatalf("texts %q", hn.tt.Texts())
	}
	hn.send("again")
	r2 := hn.run(1)
	if r2.opts.Resume != hn.a.cur.id || r2.opts.SessionID != "" {
		t.Errorf("second start %+v", r2.opts)
	}
}

// The model and the mode change the running agent's, and the chats' to
// come.
func TestModelAndMode(t *testing.T) {
	hn := newHarness(t, t.TempDir())
	hn.tt.Frame()
	hn.send("hi")
	r := hn.run(0)
	hn.until("sent", func() bool { return len(r.sentCopy()) == 1 })
	if !hn.tt.HasText("Auto") || !hn.tt.HasText("Ask") {
		t.Fatalf("texts %q", hn.tt.Texts())
	}
	hn.click("Auto")
	if err := hn.tt.ChooseMenuItem("Ultimate  ×2"); err != nil {
		t.Fatalf("%v: menu %q", err, hn.tt.Menu())
	}
	hn.tt.Frame()
	hn.click("Ask")
	if err := hn.tt.ChooseMenuItem("Plan — Plan first, without changing anything"); err != nil {
		t.Fatalf("%v: menu %q", err, hn.tt.Menu())
	}
	hn.tt.Frame()
	hn.until("the changes", func() bool {
		r.mu.Lock()
		defer r.mu.Unlock()
		return len(r.models) == 1 && len(r.modes) == 1
	})
	if r.models[0] != "ultimate" || r.modes[0] != "plan" || hn.a.settings.Model != "ultimate" || hn.a.settings.PermissionMode != "plan" {
		t.Errorf("models %q modes %q", r.models, r.modes)
	}
	hn.a.newChat()
	if hn.a.cur.model != "ultimate" || hn.a.cur.mode != "plan" {
		t.Errorf("new chat %+v", hn.a.cur)
	}
}

// The sidebar lists the folder's sessions; one opens with its
// transcript, and a message resumes it.
func TestSessions(t *testing.T) {
	dir := t.TempDir()
	hn := newHarness(t, dir, func(a *app) {
		folder := sessions.Dir(a.sessionsRoot, dir)
		os.MkdirAll(folder, 0o755)
		os.WriteFile(filepath.Join(folder, "s1.jsonl"), []byte(strings.Join([]string{
			`{"type":"user","message":{"role":"user","content":"x"},"humanInput":{"text":"fix the bug"}}`,
			`{"type":"assistant","message":{"id":"m","role":"assistant","content":[{"type":"tool_use","id":"t","name":"Read","input":{"file_path":"` + dir + `/main.go"}}]}}`,
			`{"type":"user","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"t","content":"package main"}]}}`,
			`{"type":"assistant","message":{"id":"m2","role":"assistant","content":[{"type":"text","text":"Fixed it."}]}}`,
			`{"type":"ai-title","aiTitle":"Fix the bug"}`,
		}, "\n")), 0o644)
	})
	hn.tt.Frame()
	hn.until("the sessions", func() bool { return hn.tt.HasText("Fix the bug") })
	hn.click("Fix the bug")
	hn.until("the transcript", func() bool { return hn.tt.HasText("Fixed it.") })
	if !hn.tt.HasText("fix the bug") || !hn.tt.HasText("Ran 1 tool") {
		t.Errorf("texts %q", hn.tt.Texts())
	}
	if hn.a.window.Session != "s1" {
		t.Errorf("window session %q", hn.a.window.Session)
	}
	// Its steps fold into a line, which opens to them; a step opens to
	// show what it gave.
	hn.click("Ran 1 tool")
	if !hn.tt.HasText("Read file") || !hn.tt.HasText("main.go") {
		t.Errorf("steps not shown: %q", hn.tt.Texts())
	}
	hn.click("Read file")
	if !hn.tt.HasText("package main") {
		t.Errorf("tool output not shown: %q", hn.tt.Texts())
	}
	hn.send("and test it")
	r := hn.curRun()
	if r.opts.Resume != "s1" {
		t.Errorf("options %+v", r.opts)
	}
	// A new chat, then back.
	hn.a.run("chat.new")
	hn.tt.Frame()
	if hn.a.cur.id == "s1" || hn.tt.HasText("Fixed it.") {
		t.Error("new chat shows the old one")
	}
	hn.click("Fix the bug")
	if hn.a.cur.id != "s1" || !hn.tt.HasText("Fixed it.") {
		t.Error("did not go back")
	}
}

// The window restores the session it showed.
func TestRestoreSession(t *testing.T) {
	dir := t.TempDir()
	hn := newHarness(t, dir, func(a *app) {
		folder := sessions.Dir(a.sessionsRoot, dir)
		os.MkdirAll(folder, 0o755)
		for _, id := range []string{"a", "b"} {
			os.WriteFile(filepath.Join(folder, id+".jsonl"), []byte(`{"type":"user","message":{"role":"user","content":"x"},"humanInput":{"text":"session `+id+`"}}`+"\n"), 0o644)
		}
		a.window.Session = "a"
	})
	hn.tt.Frame()
	hn.until("the session", func() bool { return hn.a.cur != nil && hn.a.cur.id == "a" && !hn.a.cur.loading })
}

// The changes panel lists the files that differ from HEAD, and the diff
// of the one chosen.
func TestChanges(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("no git")
	}
	dir := t.TempDir()
	gitRun := func(args ...string) {
		cmd := exec.Command("git", args...)
		cmd.Dir = dir
		cmd.Env = append(os.Environ(), "GIT_AUTHOR_NAME=t", "GIT_AUTHOR_EMAIL=t@t", "GIT_COMMITTER_NAME=t", "GIT_COMMITTER_EMAIL=t@t")
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v %s", args, err, out)
		}
	}
	gitRun("init", "-q", "-b", "main")
	var lines []string
	for i := 1; i <= 20; i++ {
		lines = append(lines, "line "+itoa(i))
	}
	os.WriteFile(filepath.Join(dir, "a.txt"), []byte(strings.Join(lines, "\n")+"\n"), 0o644)
	gitRun("add", ".")
	gitRun("commit", "-q", "-m", "first")
	lines[9] = "line ten"
	os.WriteFile(filepath.Join(dir, "a.txt"), []byte(strings.Join(lines, "\n")+"\n"), 0o644)
	os.WriteFile(filepath.Join(dir, "new.go"), []byte("package main\n"), 0o644)

	hn := newHarness(t, dir)
	hn.tt.Frame()
	hn.a.run("view.changes")
	hn.until("the diff", func() bool { return hn.tt.HasText("line ten") })
	for _, s := range []string{"a.txt", "new.go", "line 10", "line 7", "+1", "−1"} {
		if !hn.tt.HasText(s) {
			t.Errorf("no %q in %q", s, hn.tt.Texts())
		}
	}
	if hn.tt.HasText("line 3") {
		t.Error("lines far from the change show")
	}
	if hn.a.proj.git.branch != "main" || !strings.Contains(strings.Join(hn.tt.Texts(), " "), "main") {
		t.Errorf("branch %q", hn.a.proj.git.branch)
	}
	hn.click("new.go")
	hn.until("the new file", func() bool { return hn.tt.HasText("package main") })

	// A poll keeps the diff while the file stays, and reads it again
	// once it changes.
	g := &hn.a.proj.git
	shown := g.diff
	g.stale = true
	hn.tt.Frame()
	hn.until("the poll", func() bool { return !g.reading && !g.stale })
	hn.tt.Frame()
	if g.diff != shown {
		t.Error("an unchanged file's diff is read again")
	}
	os.WriteFile(filepath.Join(dir, "new.go"), []byte("package main\n\nfunc main() {}\n"), 0o644)
	g.stale = true
	hn.until("the changed file", func() bool { return hn.tt.HasText("func") })

	// Each file counts its lines, read again as the file changes: the
	// untracked file all its lines.
	if l := g.lines[filepath.Join(dir, "a.txt")]; l.Add != 1 || l.Del != 1 {
		t.Errorf("a.txt counts %+v", l)
	}
	hn.until("the new file's count", func() bool { return g.lines[filepath.Join(dir, "new.go")].Add == 3 })
	if !hn.tt.HasText("+3") {
		t.Errorf("no +3 in %q", hn.tt.Texts())
	}
}

// A window without a project offers to add one.
func TestWelcome(t *testing.T) {
	hn := newHarness(t, "")
	hn.h.folder = t.TempDir()
	hn.tt.Frame()
	if !hn.tt.HasText("Add Project…") {
		t.Fatalf("texts %q", hn.tt.Texts())
	}
	hn.click("Add Project…")
	hn.tt.Frame()
	if hn.a.proj == nil || hn.a.proj.root != hn.h.folder || hn.a.window.Folder != hn.h.folder ||
		hn.a.settings.Project(hn.h.folder) == nil {
		t.Errorf("project %+v", hn.a.proj)
	}
}

// Markdown shows as text of its styles: a list, code and a table.
func TestMarkdown(t *testing.T) {
	hn := newHarness(t, t.TempDir())
	hn.tt.Frame()
	hn.send("explain")
	r := hn.run(0)
	hn.until("sent", func() bool { return len(r.sentCopy()) == 1 })
	md := "## Plan\n\n1. Read `main.go`\n2. Fix it\n\n```go\nfunc main() {}\n```\n\n| a | b |\n|---|---|\n| x | y |\n"
	hn.emit(r, agent.MessageEvent{Message: agent.Message{Role: "assistant", ID: "m", Content: []agent.Block{{Type: "text", Text: md}}}},
		agent.Result{Subtype: "success"})
	for _, s := range []string{"Plan", "1.", "main.go", "Fix it", "func", "main", "x", "y", "go"} {
		if !hn.tt.HasText(s) {
			t.Errorf("no %q in %q", s, hn.tt.Texts())
		}
	}
	hn.click("Copy")
	if hn.tt.Clipboard() != "func main() {}" {
		t.Errorf("copied %q", hn.tt.Clipboard())
	}
}

// An edit opens to its diff, which counts the lines it adds and removes.
func TestEditCard(t *testing.T) {
	hn := newHarness(t, t.TempDir())
	hn.tt.Frame()
	hn.send("edit")
	r := hn.run(0)
	hn.until("sent", func() bool { return len(r.sentCopy()) == 1 })
	path := filepath.Join(hn.a.proj.root, "a.txt")
	hn.emit(r,
		agent.MessageEvent{Message: agent.Message{Role: "assistant", ID: "m", Content: []agent.Block{{Type: "tool_use", ID: "t", Name: "Edit",
			Input: []byte(`{"file_path":"` + path + `","old_string":"hello\nkeep","new_string":"world\nkeep"}`)}}}},
		agent.MessageEvent{Message: agent.Message{Role: "user", Content: []agent.Block{{Type: "tool_result", ToolUseID: "t", Content: []byte(`"ok"`)}}}},
	)
	// The turn runs, so its steps show.
	if !hn.tt.HasText("Edit file") || !hn.tt.HasText("a.txt") {
		t.Fatalf("texts %q", hn.tt.Texts())
	}
	hn.click("Edit file")
	if !hn.tt.HasText("hello") || !hn.tt.HasText("world") || !hn.tt.HasText("keep") || !hn.tt.HasText("+1") || !hn.tt.HasText("−1") {
		t.Errorf("texts %q", hn.tt.Texts())
	}
}

// An item streaming keeps its key in the transcript's list, a number the
// list hashes as it is rather than by printing the item.
func TestTranscriptKeysStay(t *testing.T) {
	hn := newHarness(t, t.TempDir())
	hn.tt.Frame()
	hn.send("hi")
	r := hn.run(0)
	hn.until("sent", func() bool { return len(r.sentCopy()) == 1 })
	hn.emit(r, agent.MessageStart{ID: "m1"}, agent.BlockStart{Index: 0, Kind: "text"},
		agent.BlockDelta{Index: 0, Kind: "text", Text: "One"})
	ch := hn.a.cur
	last := len(ch.rows) - 2 // the row before the status's
	before := ch.list.Key(last)
	hn.emit(r, agent.BlockDelta{Index: 0, Kind: "text", Text: " two"})
	after := ch.list.Key(last)
	if _, ok := before.(uint64); !ok || before != after {
		t.Errorf("keys %T %v, then %v", before, before, after)
	}
}

// A long message shows its start, and opens with Show more.
func TestLongMessageFolds(t *testing.T) {
	hn := newHarness(t, t.TempDir())
	hn.tt.Frame()
	long := strings.Repeat("line of a long prompt\n", 40) + "the end"
	hn.send(long)
	hn.tt.Frame()
	shown := func(s string) bool { return slices.Contains(hn.tt.Texts(), s) }
	if shown(long) || !shown(strings.Repeat("line of a long prompt\n", 11)+"line of a long prompt…") {
		t.Fatalf("not folded: %q", hn.tt.Texts())
	}
	hn.click("Show more")
	if !shown(long) || !hn.tt.HasText("Show less") {
		t.Fatalf("not opened: %q", hn.tt.Texts())
	}
	for _, it := range hn.a.cur.tr.Items {
		if it.Kind == transcript.User && !hn.a.cur.open[it] {
			t.Error("the message is not open")
		}
	}
	if s, cut := messageStart("short"); s != "short" || cut {
		t.Errorf("messageStart(short) = %q, %v", s, cut)
	}
	if s, cut := messageStart(strings.Repeat("é", 2000)); !cut || !utf8.ValidString(s) {
		t.Errorf("messageStart cut %v, valid %v", cut, utf8.ValidString(s))
	}
}

// A file the agent read opens as the file: its lines numbered, which of
// how many.
func TestReadFile(t *testing.T) {
	hn := newHarness(t, t.TempDir())
	hn.tt.Frame()
	hn.send("read it")
	r := hn.run(0)
	hn.until("sent", func() bool { return len(r.sentCopy()) == 1 })
	hn.emit(r,
		agent.MessageEvent{Message: agent.Message{Role: "assistant", ID: "m", Content: []agent.Block{
			{Type: "tool_use", ID: "t", Name: "Read", Input: []byte(`{"file_path":"/x/main.go","offset":10}`)}}}},
		agent.MessageEvent{Message: agent.Message{Role: "user", Content: []agent.Block{
			{Type: "tool_result", ToolUseID: "t", Content: []byte(`"10\tfunc main() {\n11\t}"`)}},
			ToolUseResult: []byte(`{"type":"text","file":{"filePath":"main.go","content":"func main() {\n}\n","startLine":10,"numLines":2,"totalLines":40}}`)}},
	)
	for _, it := range hn.a.cur.tr.Items {
		if it.ToolName == "Read" {
			hn.a.cur.groups = map[*transcript.Item]bool{it: true}
			hn.a.cur.open[it] = true
		}
	}
	hn.tt.Frame()
	for _, s := range []string{"Lines 10–11 of 40", "10\n11", "/x/main.go"} {
		if !hn.tt.HasText(s) {
			t.Errorf("no %q in %q", s, hn.tt.Texts())
		}
	}
}

// The agent's tasks show over the composer while some are left.
func TestTasks(t *testing.T) {
	hn := newHarness(t, t.TempDir())
	hn.tt.Frame()
	hn.send("build it")
	r := hn.run(0)
	hn.until("sent", func() bool { return len(r.sentCopy()) == 1 })
	call := func(id, name, input, output string) []agent.Event {
		return []agent.Event{
			agent.MessageEvent{Message: agent.Message{Role: "assistant", ID: "m" + id, Content: []agent.Block{
				{Type: "tool_use", ID: id, Name: name, Input: []byte(input)}}}},
			agent.MessageEvent{Message: agent.Message{Role: "user", Content: []agent.Block{
				{Type: "tool_result", ToolUseID: id, Content: []byte(output)}}}},
		}
	}
	var evs []agent.Event
	evs = append(evs, call("t1", "TaskCreate", `{"subject":"Write the parser","activeForm":"Writing the parser"}`, `"Task #1 created successfully: Write the parser"`)...)
	evs = append(evs, call("t2", "TaskCreate", `{"subject":"Test it","activeForm":"Testing it"}`, `"Task #2 created successfully: Test it"`)...)
	evs = append(evs, call("t3", "TaskUpdate", `{"taskId":"1","status":"in_progress"}`, `"Updated task #1 status"`)...)
	hn.emit(r, evs...)
	for _, s := range []string{"Tasks", "0 of 2 done", "Writing the parser", "Test it"} {
		if !hn.tt.HasText(s) {
			t.Errorf("no %q in %q", s, hn.tt.Texts())
		}
	}
	hn.emit(r, call("t4", "TaskUpdate", `{"taskId":"1","status":"completed"}`, `"Updated task #1 status"`)...)
	if !hn.tt.HasText("1 of 2 done") || !hn.tt.HasText("Write the parser") {
		t.Errorf("after one done: %q", hn.tt.Texts())
	}
	hn.emit(r, call("t5", "TaskUpdate", `{"taskId":"2","status":"completed"}`, `"Updated task #2 status"`)...)
	if hn.tt.HasText("2 of 2 done") {
		t.Error("the tasks stay once all are done")
	}
}

// ⌘= and ⌘- make the chat's text bigger and smaller, and ⌘0 as it was.
func TestZoom(t *testing.T) {
	hn := newHarness(t, t.TempDir())
	s := hn.a.settings
	text, code := s.FontSize, s.CodeFontSize
	hn.a.run("view.zoomIn")
	hn.a.run("view.zoomIn")
	if s.FontSize != text+2 || s.CodeFontSize != code+2 {
		t.Errorf("bigger: %v %v", s.FontSize, s.CodeFontSize)
	}
	for range 40 {
		hn.a.run("view.zoomOut")
	}
	if s.FontSize != 10 || s.CodeFontSize != 9 {
		t.Errorf("smallest: %v %v", s.FontSize, s.CodeFontSize)
	}
	s.CodeFontSize = 24
	hn.a.run("view.zoomIn")
	if s.CodeFontSize != 24 || hn.a.prefs.codeSize != 24 {
		t.Errorf("code at the largest: %v, the settings say %v", s.CodeFontSize, hn.a.prefs.codeSize)
	}
	hn.a.run("view.zoomReset")
	if s.FontSize != text || s.CodeFontSize != code {
		t.Errorf("reset: %v %v", s.FontSize, s.CodeFontSize)
	}
	hn.tt.Frame()
}

// A thought alone is a line of its own, which keeps its key as a tool
// after it makes it a group.
func TestLoneThought(t *testing.T) {
	hn := newHarness(t, t.TempDir())
	hn.tt.Frame()
	hn.send("hi")
	r := hn.run(0)
	hn.until("sent", func() bool { return len(r.sentCopy()) == 1 })
	hn.emit(r, agent.MessageEvent{Message: agent.Message{Role: "assistant", ID: "m0", Content: []agent.Block{{Type: "thinking", Thinking: "hmm"}}}})
	ch := hn.a.cur
	thought := len(ch.rows) - 2
	if ch.rows[thought].kind != rowItem {
		t.Fatalf("a lone thought is a %v row", ch.rows[thought].kind)
	}
	key := ch.list.Key(thought)
	hn.emit(r, agent.MessageEvent{Message: agent.Message{Role: "assistant", ID: "m1", Content: []agent.Block{
		{Type: "tool_use", ID: "t1", Name: "Bash", Input: []byte(`{"command":"ls"}`)}}}})
	if ch.rows[thought].kind != rowGroup || ch.list.Key(thought) != key {
		t.Errorf("row %v, key %v, was %v", ch.rows[thought].kind, ch.list.Key(thought), key)
	}
}

// An MCP tool's name reads as words, its server apart.
func TestMCPTool(t *testing.T) {
	for _, c := range []struct{ name, server, tool string }{
		{"mcp__arena__save_bot", "arena", "Save bot"},
		{"mcp__plugin_qoder-sites_qoder-sites__get_local_context", "qoder-sites", "Get local context"},
		{"mcp__cua-driver__list-apps", "cua-driver", "List apps"},
	} {
		server, tool, ok := mcpTool(c.name)
		if !ok || server != c.server || tool != c.tool {
			t.Errorf("mcpTool(%q) = %q, %q, %v", c.name, server, tool, ok)
		}
	}
	if _, _, ok := mcpTool("Bash"); ok {
		t.Error("Bash is an MCP tool")
	}
	it := &transcript.Item{Kind: transcript.Tool, ToolName: "mcp_call",
		Input: map[string]any{"toolName": "mcp__plugin_qoder-sites_qoder-sites__get_site"}}
	if n := toolName(it, toolDone); n != "Get site" {
		t.Errorf("mcp_call is %q", n)
	}
}

// A task made again under an ID of the list starts a new list, and an
// update names the task as it was then.
func TestReadTasksNewList(t *testing.T) {
	tool := func(name, input, output string) *transcript.Item {
		var in map[string]any
		json.Unmarshal([]byte(input), &in)
		return &transcript.Item{Kind: transcript.Tool, ToolName: name, Input: in, Output: output, Finished: true}
	}
	old := tool("TaskUpdate", `{"taskId":"1","status":"completed"}`, "Updated task #1 status")
	items := []*transcript.Item{
		tool("TaskCreate", `{"subject":"Old one"}`, "Task #1 created successfully: Old one"),
		old,
		tool("TaskCreate", `{"subject":"New one"}`, "Task #1 created successfully: New one"),
		tool("TaskUpdate", `{"taskId":"9","status":"completed"}`, "Updated task #9 status"),
	}
	tasks, subjects := readTasks(items)
	if len(tasks) != 1 || tasks[0].subject != "New one" || tasks[0].status != "pending" {
		t.Errorf("tasks %+v", tasks)
	}
	if subjects[old] != "Old one" {
		t.Errorf("the old update names %q", subjects[old])
	}
}

// An agent that stops for want of an account offers to sign in.
func TestNotSignedIn(t *testing.T) {
	hn := newHarness(t, t.TempDir())
	hn.tt.Frame()
	hn.send("hi")
	r := hn.run(0)
	hn.until("sent", func() bool { return len(r.sentCopy()) == 1 })
	hn.emit(r, agent.Exit{Stderr: "Error: Not logged in"})
	if !hn.tt.HasText("Sign In…") {
		t.Fatalf("no sign in: %q", hn.tt.Texts())
	}
	if notSignedIn("The agent stopped: exit status 1") {
		t.Error("any error asks to sign in")
	}
}

// A permission card asks what the tool would do: run a command, or edit a
// file by its name; a question's and a plan's say what they wait for.
func TestPermissionTitle(t *testing.T) {
	for _, tc := range []struct {
		perm agent.Permission
		want string
	}{
		{agent.Permission{ToolName: "Bash", Input: []byte(`{"command":"ls"}`)}, "Run this command?"},
		{agent.Permission{ToolName: "Edit", Input: []byte(`{"file_path":"/x/main.go"}`)}, "Edit main.go?"},
		{agent.Permission{ToolName: "Write", Input: []byte(`{"file_path":"/x/new.go"}`)}, "Write new.go?"},
		{agent.Permission{ToolName: "WebFetch", Input: []byte(`{"url":"https://x.dev"}`)}, "Allow Fetch?"},
		{agent.Permission{ToolName: "AskUserQuestion", Input: []byte(`{"questions":[{"question":"A?"}]}`)}, "The agent has a question"},
		{agent.Permission{ToolName: "AskUserQuestion", Input: []byte(`{"questions":[{"question":"A?"},{"question":"B?"}]}`)}, "The agent has a few questions"},
		{agent.Permission{ToolName: "ExitPlanMode", Input: []byte(`{"plan":"x"}`)}, "Ready to go with this plan?"},
	} {
		if got := permissionTitle(&tc.perm); got != tc.want {
			t.Errorf("%s: %q, want %q", tc.perm.ToolName, got, tc.want)
		}
	}
}

// A narrow window narrows the sidebar, leaving the chat its room; a wide
// one keeps the width set.
func TestSidebarNarrows(t *testing.T) {
	if got := sidebarMax(760); got < 227 || got > 229 {
		t.Errorf("at 760: %v", got)
	}
	if got := sidebarMax(600); got != sidebarMinW {
		t.Errorf("at 600: %v", got)
	}
	if got := sidebarMax(1280); got < 248 {
		t.Errorf("at 1280: %v, under the default", got)
	}
}

// An agent started ahead of a message ends when its chat is left without
// one, its exit unseen; one sent to keeps running.
func TestWarmAgentEndsUnused(t *testing.T) {
	hn := newHarness(t, t.TempDir())
	hn.tt.Frame()
	first := hn.curRun()
	firstChat := hn.a.cur
	hn.send("hello")
	hn.until("sent", func() bool { return len(first.sentCopy()) == 1 })
	hn.a.run("chat.new")
	hn.tt.Frame()
	second := hn.curRun()
	if second == first || first.closed {
		t.Fatalf("the chat sent to lost its agent")
	}
	hn.a.show(firstChat)
	hn.until("the unused agent closed", func() bool {
		second.mu.Lock()
		defer second.mu.Unlock()
		return second.closed
	})
	if hn.a.cur.run != first {
		t.Errorf("the chat sent to lost its agent")
	}
	second.handle(agent.Exit{Stderr: "killed"})
	hn.tt.Frame()
	if hn.tt.HasText("The agent stopped: killed") {
		t.Errorf("a closed agent's exit shows: %q", hn.tt.Texts())
	}
}

// A message sent while the agent starts waits for it, and the model chosen
// meanwhile goes to it.
func TestSendWhileStarting(t *testing.T) {
	hn := newHarness(t, t.TempDir())
	hn.tt.Frame()
	release := make(chan struct{})
	start := hn.a.start
	hn.a.start = func(opts agent.Options, handle func(agent.Event)) (runner, error) {
		<-release
		return start(opts, handle)
	}
	// The agent started with the chat ended; the next starts as the
	// message is sent.
	hn.emit(hn.curRun(), agent.Exit{})
	hn.send("hi")
	if !hn.tt.HasText("Starting the agent…") {
		t.Errorf("texts %q", hn.tt.Texts())
	}
	hn.a.setModel(hn.a.cur, "ultimate")
	close(release)
	r := hn.curRun()
	hn.until("sent", func() bool { return len(r.sentCopy()) == 1 })
	var models []string
	hn.until("the model", func() bool {
		r.mu.Lock()
		defer r.mu.Unlock()
		models = append(models[:0], r.models...)
		return len(models) == 1
	})
	if models[0] != "ultimate" || r.opts.Model == "ultimate" {
		t.Errorf("models %q, options %+v", models, r.opts)
	}
	hn.mu.Lock()
	n := len(hn.runs)
	hn.mu.Unlock()
	if n != 2 {
		t.Errorf("%d agents started", n)
	}
}
