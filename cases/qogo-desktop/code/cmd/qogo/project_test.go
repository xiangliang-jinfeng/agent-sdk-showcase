package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"

	"qogo/internal/sessions"
	"qogo/internal/settings"
)

// writeSession writes a session of dir that the user started with text.
func writeSession(t *testing.T, a *app, dir, id, text string, mod time.Time) {
	t.Helper()
	folder := sessions.Dir(a.sessionsRoot, dir)
	os.MkdirAll(folder, 0o755)
	p := filepath.Join(folder, id+".jsonl")
	line := `{"type":"user","message":{"role":"user","content":"x"},"humanInput":{"text":"` + text + `"}}` + "\n"
	if err := os.WriteFile(p, []byte(line), 0o644); err != nil {
		t.Fatal(err)
	}
	os.Chtimes(p, mod, mod)
}

// gitInit, when set, makes the projects of newProjectsHarness Git work
// trees of the branch given.
var gitInit func(t *testing.T, dir, branch string)

// newProjectsHarness is a window of two projects, alpha with a session and
// beta, added last, with another.
func newProjectsHarness(t *testing.T) (hn *harness, alpha, beta string) {
	t.Helper()
	root := t.TempDir()
	alpha, beta = filepath.Join(root, "alpha"), filepath.Join(root, "beta")
	os.MkdirAll(alpha, 0o755)
	os.MkdirAll(beta, 0o755)
	if gitInit != nil {
		gitInit(t, alpha, "one")
		gitInit(t, beta, "two")
	}
	hn = newHarness(t, alpha, func(a *app) {
		a.settings.AddProject(beta)
		now := time.Now()
		writeSession(t, a, alpha, "a1", "alpha work", now.Add(-time.Hour))
		writeSession(t, a, beta, "b1", "beta work", now)
	})
	hn.tt.Frame()
	hn.until("the sessions", func() bool { return hn.tt.HasText("alpha work") && hn.tt.HasText("beta work") })
	return hn, alpha, beta
}

// The sidebar lists every project with its chats; a chat of another
// project shows that project, and its agent runs in its folder.
func TestSidebarIconHitTarget(t *testing.T) {
	hn := newHarness(t, t.TempDir())
	hn.tt.Frame()
	r, ok := hn.tt.Find("Settings")
	if !ok {
		t.Fatal("settings button not found")
	}
	if r.W < 28 || r.H < 28 {
		t.Errorf("settings hit target is %gx%g, want at least 28x28", r.W, r.H)
	}
}

func TestProjects(t *testing.T) {
	hn, alpha, beta := newProjectsHarness(t)
	for _, s := range []string{"Projects", "alpha", "beta"} {
		if !hn.tt.HasText(s) {
			t.Errorf("no %q in %q", s, hn.tt.Texts())
		}
	}
	// beta changed last, so it comes first, though alpha's new chat shows.
	ra, _ := hn.tt.Find("alpha work")
	rb, _ := hn.tt.Find("beta work")
	if rb.Y > ra.Y {
		t.Errorf("beta below alpha: %v %v", rb, ra)
	}
	if hn.a.proj.root != alpha {
		t.Fatalf("project shown %q", hn.a.proj.root)
	}
	hn.click("beta work")
	if hn.a.proj.root != beta || hn.a.window.Folder != beta || hn.a.cur.id != "b1" {
		t.Fatalf("project %q, chat %q", hn.a.proj.root, hn.a.cur.id)
	}
	hn.send("more")
	if r := hn.curRun(); r.opts.Dir != beta || r.opts.Resume != "b1" {
		t.Errorf("options %+v", r.opts)
	}
	// A new chat in alpha, from its header, runs there.
	hn.tt.Move(10, 10)
	hn.click("New Chat in alpha")
	if hn.a.proj.root != alpha || hn.a.cur.onDisk {
		t.Fatalf("new chat in %q", hn.a.proj.root)
	}
	hn.send("start")
	if r := hn.curRun(); r.opts.Dir != alpha || r.opts.SessionID != hn.a.cur.id {
		t.Errorf("options %+v", r.opts)
	}
	if hn.h.title == "" || !strings.Contains(hn.h.title, "alpha") {
		t.Errorf("title %q", hn.h.title)
	}
}

// A project shows ten chats, then ten more each time; its header hides
// them, and keeps it hidden.
func TestShowMoreAndCollapse(t *testing.T) {
	dir := t.TempDir()
	hn := newHarness(t, dir, func(a *app) {
		now := time.Now()
		for i := range 23 {
			writeSession(t, a, dir, "s"+itoa(i), "task "+itoa(i), now.Add(-time.Duration(i)*time.Minute))
		}
	})
	hn.tt.SetSize(1200, 1400)
	hn.tt.Frame()
	hn.until("the sessions", func() bool { return hn.tt.HasText("task 0") })
	// Ten rows: the new chat shown, and nine of the sessions.
	if !hn.tt.HasText("task 8") || hn.tt.HasText("task 9") || !hn.tt.HasText("Show more") {
		t.Fatalf("texts %q", hn.tt.Texts())
	}
	hn.click("Show more")
	hn.click("Show more")
	if !hn.tt.HasText("Show less") {
		t.Fatalf("texts %q", hn.tt.Texts())
	}
	hn.click("Show less")
	if hn.a.proj.limit != chatBatch {
		t.Errorf("limit %d", hn.a.proj.limit)
	}
	hn.click("Collapse " + filepath.Base(dir))
	if hn.tt.HasText("task 0") || !hn.a.settings.Project(dir).Collapsed {
		t.Errorf("not collapsed: %q", hn.tt.Texts())
	}
}

// A chat pinned shows above the projects; one archived hides until
// restored; a rename titles it in its transcript.
func TestPinArchiveRename(t *testing.T) {
	hn, alpha, _ := newProjectsHarness(t)
	choose := func(row string, item ...string) {
		t.Helper()
		if err := hn.tt.RightClick(row); err != nil {
			t.Fatalf("right click %q: %v", row, err)
		}
		hn.tt.Frame()
		if err := hn.tt.ChooseMenuItem(item...); err != nil {
			t.Fatalf("menu %v: %v; menu %q", item, err, hn.tt.Menu())
		}
		hn.tt.Frame()
		hn.tt.Frame()
	}
	choose("alpha work", "Pin")
	if !hn.tt.HasText("Pinned") || !isPinned(hn.a.projectOf(alpha), "a1") {
		t.Fatalf("not pinned: %q", hn.tt.Texts())
	}
	choose("alpha work", "Pin")
	if hn.tt.HasText("Pinned") {
		t.Error("still pinned")
	}

	choose("alpha work", "Rename…")
	hn.tt.Key(ui.Super, ui.KeyA)
	hn.tt.Type("Renamed task")
	hn.tt.Key(0, ui.KeyEnter)
	hn.until("the new title", func() bool { return hn.tt.HasText("Renamed task") && !hn.tt.HasText("alpha work") })
	path := hn.a.transcriptPath(hn.a.projectOf(alpha), "a1")
	hn.until("the transcript", func() bool {
		data, _ := os.ReadFile(path)
		return strings.Contains(string(data), `"customTitle":"Renamed task"`)
	})

	choose("Renamed task", "Archive")
	if hn.tt.HasText("Renamed task") {
		t.Fatalf("archived chat shows: %q", hn.tt.Texts())
	}
	if err := hn.tt.RightClick("Collapse alpha"); err != nil {
		t.Fatal(err)
	}
	hn.tt.Frame()
	if err := hn.tt.ChooseMenuItem("Archived Chats", "Restore “Renamed task”"); err != nil {
		t.Fatalf("%v; menu %q", err, hn.tt.Menu())
	}
	hn.tt.Frame()
	hn.tt.Frame()
	if !hn.tt.HasText("Renamed task") {
		t.Errorf("not restored: %q", hn.tt.Texts())
	}
}

// Search opens the bar, which finds the chats whose titles match, of
// every project.
func TestSearch(t *testing.T) {
	hn, _, _ := newProjectsHarness(t)
	hn.click("Search")
	if !hn.a.bar.open {
		t.Fatal("the bar is not open")
	}
	hn.tt.Type("beta")
	hn.tt.Frame()
	var chats []string
	for _, it := range hn.a.barItems() {
		if it.group == "Chats" {
			chats = append(chats, it.title)
		}
	}
	if !slices.Contains(chats, "beta work") || slices.Contains(chats, "alpha work") {
		t.Errorf("chats %q", chats)
	}
}

// Back and Forward go through the chats shown, in the order shown.
func TestHistory(t *testing.T) {
	hn, _, _ := newProjectsHarness(t)
	hn.click("beta work")
	hn.until("beta's chat", func() bool { return hn.a.cur != nil && hn.a.cur.id == "b1" })
	hn.click("alpha work")
	hn.until("alpha's chat", func() bool { return hn.a.cur != nil && hn.a.cur.id == "a1" })
	hn.a.run("nav.back")
	hn.until("back to beta", func() bool { return hn.a.cur != nil && hn.a.cur.id == "b1" })
	if !hn.a.canGo(1) {
		t.Error("cannot go forward")
	}
	hn.a.run("nav.forward")
	hn.until("forward to alpha", func() bool { return hn.a.cur != nil && hn.a.cur.id == "a1" })
	if hn.a.canGo(1) {
		t.Error("can go forward from the last")
	}
}

// A double click on a chat edits its title.
func TestDoubleClickRenames(t *testing.T) {
	hn, _, _ := newProjectsHarness(t)
	for range 2 {
		if err := hn.tt.Click("beta work"); err != nil {
			t.Fatal(err)
		}
	}
	hn.tt.Frame()
	if hn.a.renaming != "b1" || !hn.tt.HasText("Chat title") {
		t.Errorf("renaming %q, texts %q", hn.a.renaming, hn.tt.Texts())
	}
}

// Removing a project ends its agents and shows another.
func TestRemoveProject(t *testing.T) {
	hn, alpha, beta := newProjectsHarness(t)
	hn.send("go")
	r := hn.run(0)
	if err := hn.tt.RightClick("Collapse alpha"); err != nil {
		t.Fatal(err)
	}
	hn.tt.Frame()
	if err := hn.tt.ChooseMenuItem("Remove from Sidebar"); err != nil {
		t.Fatal(err)
	}
	hn.tt.Frame()
	hn.tt.Frame()
	hn.until("closed", func() bool {
		r.mu.Lock()
		defer r.mu.Unlock()
		return r.closed
	})
	if hn.a.proj == nil || hn.a.proj.root != beta || hn.a.settings.Project(alpha) != nil || hn.tt.HasText("alpha work") {
		t.Errorf("project %+v, texts %q", hn.a.proj, hn.tt.Texts())
	}
}

// The panel's changes are those of the project shown.
func TestChangesFollowProject(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("no git")
	}
	gitInit = func(t *testing.T, dir, branch string) {
		cmd := exec.Command("git", "init", "-q", "-b", branch)
		cmd.Dir = dir
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git init: %v %s", err, out)
		}
	}
	defer func() { gitInit = nil }()
	hn, _, beta := newProjectsHarness(t)
	hn.a.run("view.changes")
	hn.until("alpha's branch", func() bool { return hn.a.proj.git.branch == "one" })
	hn.click("beta work")
	hn.until("beta's branch", func() bool { return hn.a.proj.root == beta && hn.a.proj.git.branch == "two" })
}

// Avoid a view's background listing replacing the synthetic sessions.
func newOfflineProjects(t *testing.T, count int) *app {
	t.Helper()
	s := settings.Load("")
	a := newApp(&fakeHost{}, s, &catalog{probing: true})
	root := t.TempDir()
	for i := range count {
		p := a.addProject(filepath.Join(root, "project-"+itoa(i)))
		p.listedOnce = true
	}
	if count > 0 {
		a.proj = a.projects[0]
	}
	return a
}

func TestEntriesCacheInvalidation(t *testing.T) {
	a := newOfflineProjects(t, 2)
	p := a.projects[0]
	at := time.Date(2025, 1, 2, 12, 0, 0, 0, time.UTC)
	p.listed = []listedSession{
		{ID: "open", Title: "disk title", Modified: at.Add(-2 * time.Hour)},
		{ID: "closed", Title: "ClOsEd Ω", Modified: at},
		{ID: "untitled", Modified: at.Add(-time.Hour)},
		{ID: "archived", Title: "hidden", Modified: at.Add(10 * time.Hour)},
	}
	p.st.Archived = []string{"archived"}
	open := a.newChatState(p, "open")
	open.onDisk, open.title, open.modified = true, "MiXeD É日本", at.Add(time.Hour)
	empty := a.newChatState(p, "empty")
	foreign := a.newChatState(a.projects[1], "foreign")
	foreign.onDisk = true
	a.chats, a.cur = []*chat{open, empty, foreign}, empty

	type snapshot struct{ original, copy []entry }
	var snapshots []snapshot
	check := func(ids ...string) []entry {
		t.Helper()
		got := a.entries(p)
		var gotIDs []string
		for _, e := range got {
			gotIDs = append(gotIDs, e.id)
			if want := strings.ToLower(a.entryTitle(e)); e.foldedTitle != want {
				t.Fatalf("%s folded title %q, want %q", e.id, e.foldedTitle, want)
			}
		}
		if !slices.Equal(gotIDs, ids) {
			t.Fatalf("entries %q, want %q", gotIDs, ids)
		}
		if len(snapshots) > 0 && &got[0] == &snapshots[len(snapshots)-1].original[0] {
			t.Fatal("changed entries reused the previous result")
		}
		openCache, openCopy := p.entsOpen, slices.Clone(p.entsOpen)
		for range 10 {
			again := a.entries(p)
			if &again[0] != &got[0] || !slices.Equal(again, got) {
				t.Fatal("steady-state entries lost cache identity or changed")
			}
			if !slices.Equal(p.entsOpen, openCopy) || len(openCache) > 0 && &p.entsOpen[0] != &openCache[0] {
				t.Fatal("scratch mutated or replaced the open-chat cache on a cache hit")
			}
			for _, old := range snapshots {
				if !slices.Equal(old.original, old.copy) {
					t.Fatal("scratch mutated a previous result")
				}
			}
		}
		snapshots = append(snapshots, snapshot{got, slices.Clone(got)})
		return got
	}
	find := func(entries []entry, id string) entry {
		t.Helper()
		for _, e := range entries {
			if e.id == id {
				return e
			}
		}
		t.Fatalf("no entry %q", id)
		return entry{}
	}

	initial := check("empty", "open", "closed", "untitled")
	if e := find(initial, "open"); e.ch != open || e.listed != nil || e.title != open.title || !e.modified.Equal(open.modified) {
		t.Fatalf("open chat did not override its listed session: %+v", e)
	}
	if e := find(initial, "empty"); e.title != "" || e.foldedTitle != "new chat" || e.modified != unsent {
		t.Fatalf("empty chat: %+v", e)
	}

	// Open-chat changes have no project revision bump.
	open.title = "RENAMED Ü世界"
	renamed := check("empty", "open", "closed", "untitled")
	if e := find(renamed, "open"); e.title != open.title || e.foldedTitle != "renamed ü世界" {
		t.Fatalf("stale renamed title: %+v", e)
	}
	open.modified = at.Add(-3 * time.Hour)
	modified := check("empty", "closed", "untitled", "open")
	if e := find(modified, "open"); !e.modified.Equal(open.modified) {
		t.Fatalf("stale modified time: %+v", e)
	}
	a.cur = open
	check("closed", "untitled", "open") // The unshown empty chat disappears.
	a.archive(p, "closed")
	check("untitled", "open")
	a.unarchive(p, "closed")
	check("closed", "untitled", "open")

	// A refreshed listing replaces its backing slice and bumps the revision.
	p.listed = []listedSession{
		{ID: "open", Title: "DiSk Fallback É", Modified: at.Add(-2 * time.Hour)},
		{ID: "closed", Title: "LIST Renamed Σ", Modified: at.Add(4 * time.Hour)},
		{ID: "added", Title: "Added 日本", Modified: at.Add(5 * time.Hour)},
	}
	p.rev++
	listed := check("added", "closed", "open")
	if e := find(listed, "closed"); e.foldedTitle != "list renamed σ" || !e.modified.Equal(p.listed[1].Modified) || e.listed != &p.listed[1] {
		t.Fatalf("stale listed session: %+v", e)
	}
	a.chats, a.cur = []*chat{empty, foreign}, nil
	closed := check("added", "closed", "open")
	if e := find(closed, "open"); e.ch != nil || e.title != "DiSk Fallback É" || e.foldedTitle != "disk fallback é" || !e.modified.Equal(p.listed[0].Modified) {
		t.Fatalf("closed chat did not reveal listed session: %+v", e)
	}
}

func TestActiveChatBeyondSidebarLimit(t *testing.T) {
	a := newOfflineProjects(t, 1)
	p := a.projects[0]
	at := time.Now()
	for i := range 30 {
		p.listed = append(p.listed, listedSession{ID: "s" + itoa(i), Title: "Session " + itoa(i),
			Modified: at.Add(-time.Duration(i) * time.Hour)})
	}
	older := a.newChatState(p, "s29")
	other := a.newChatState(p, "s28")
	for _, ch := range []*chat{older, other} {
		for _, s := range p.listed {
			if s.ID == ch.id {
				ch.onDisk, ch.title, ch.modified = true, s.Title, s.Modified
			}
		}
	}
	a.chats, a.cur = []*chat{older, other}, older
	check := func(want, absent string, count int) {
		t.Helper()
		rows := a.sideRowsCached()
		found, chats := 0, 0
		for _, r := range rows {
			if r.kind != sideChat {
				continue
			}
			chats++
			if r.e.id == want {
				found++
			}
			if r.e.id == absent {
				t.Fatalf("inactive older chat %s remained visible", absent)
			}
		}
		if found != 1 || chats != count || p.limit != chatBatch {
			t.Fatalf("active chat count %d, total %d, limit %d; want 1, %d, %d", found, chats, p.limit, count, chatBatch)
		}
	}
	check("s29", "s28", chatBatch+1)
	a.cur = other
	check("s28", "s29", chatBatch+1)
	a.togglePin(p, other.id)
	check("s28", "s29", chatBatch+1)
	p.st.Collapsed = true
	check("s28", "s29", 1)
}
