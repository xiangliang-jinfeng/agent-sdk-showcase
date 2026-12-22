package main

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"

	"qogo/internal/agent"
)

// ⌘K offers the chats of every project and the commands; typing narrows
// them, the arrows choose, and Enter opens the chat chosen.
func TestCommandBar(t *testing.T) {
	hn, _, beta := newProjectsHarness(t)
	hn.a.run("view.commandBar")
	hn.tt.Frame()
	for _, s := range []string{"Chats", "Commands", "alpha work", "beta work", "Settings…"} {
		if !hn.tt.HasText(s) {
			t.Fatalf("no %q in %q", s, hn.tt.Texts())
		}
	}
	hn.tt.Type("beta wo")
	hn.tt.Frame()
	if items := hn.a.barItems(); len(items) != 1 || items[0].title != "beta work" {
		t.Errorf("not narrowed: %+v", items)
	}
	hn.tt.Key(0, ui.KeyEnter)
	hn.until("beta's chat", func() bool { return hn.a.cur != nil && hn.a.cur.id == "b1" })
	if hn.a.bar.open || hn.a.proj.root != beta {
		t.Errorf("bar open %v, project %s", hn.a.bar.open, hn.a.proj.root)
	}

	hn.a.run("view.commandBar")
	hn.tt.Frame()
	hn.tt.Type("toggle side")
	hn.tt.Frame()
	open := hn.a.settings.SidebarOpen
	hn.tt.Key(0, ui.KeyEnter)
	hn.tt.Frame()
	hn.tt.Frame()
	if hn.a.settings.SidebarOpen == open {
		t.Errorf("sidebar not toggled")
	}

	hn.a.run("view.commandBar")
	hn.tt.Frame()
	hn.tt.Key(0, ui.KeyEscape)
	hn.tt.Frame()
	if hn.a.bar.open {
		t.Errorf("Escape left the bar open")
	}
}

func TestFuzzy(t *testing.T) {
	for _, c := range []struct {
		q, s string
		ok   bool
	}{
		{"", "x", true}, {"set", "Settings…", true}, {"tgsb", "Toggle Sidebar", true},
		{"xyz", "Toggle Sidebar", false}, {"bar", "Toggle Sidebar", true},
	} {
		if _, ok := fuzzy(c.q, c.s); ok != c.ok {
			t.Errorf("fuzzy(%q, %q) = %v", c.q, c.s, ok)
		}
	}
	word, _ := fuzzy("side", "Toggle Sidebar")
	mid, _ := fuzzy("ideb", "Toggle Sidebar")
	if word <= mid {
		t.Errorf("a word's start scores %d, its middle %d", word, mid)
	}
}

// The settings dialog applies what it changes at once.
func TestSettingsDialog(t *testing.T) {
	hn := newHarness(t, t.TempDir())
	hn.tt.Frame()
	hn.a.run("file.settings")
	hn.tt.Frame()
	if !hn.tt.HasText("Theme") || !hn.tt.HasText("Send with ⌘↵") {
		t.Fatalf("texts %q", hn.tt.Texts())
	}
	hn.click("Send messages with ⌘↵")
	hn.click("Dark")
	if !hn.a.settings.SendWithCmdEnter || hn.a.settings.Appearance != "dark" {
		t.Errorf("cmd-enter %v, appearance %q", hn.a.settings.SendWithCmdEnter, hn.a.settings.Appearance)
	}
	hn.click("Done")
	if hn.a.prefs.open {
		t.Errorf("still open")
	}
}

// The settings say which qodercli runs, or that none is found.
func TestSettingsFindsCLI(t *testing.T) {
	hn := newHarness(t, t.TempDir())
	hn.a.findCLI = func(override string) string {
		if override == "" {
			return "/fake/qodercli"
		}
		return ""
	}
	hn.tt.Frame()
	hn.a.run("file.settings")
	hn.until("the found qodercli", func() bool { return hn.tt.HasText("Found at /fake/qodercli") })
	hn.a.prefs.cliPath = "/nowhere/qodercli"
	hn.until("the missing qodercli", func() bool { return hn.tt.HasText("Not found at this path") })
}

// A short settings window keeps its fixed actions visible while its fields
// scroll independently.
func TestSettingsDialogScrollsInShortWindow(t *testing.T) {
	hn := newHarness(t, t.TempDir())
	hn.tt.SetSize(600, 300)
	hn.a.run("file.settings")
	hn.tt.Frame()
	doneBefore, doneOK := hn.tt.Find("Done")
	cliBefore, cliOK := hn.tt.Find("qodercli")
	if !hn.tt.HasText("Settings") || !doneOK || !cliOK {
		t.Fatalf("dialog content missing: %q", hn.tt.Texts())
	}
	if cliBefore.Y < doneBefore.Y {
		t.Fatalf("bottom field unexpectedly in viewport: cli %+v, done %+v", cliBefore, doneBefore)
	}
	hn.tt.Scroll(300, 150, 0, 1000)
	doneAfter, doneOK := hn.tt.Find("Done")
	cliAfter, cliOK := hn.tt.Find("qodercli")
	if !doneOK || !cliOK || cliAfter.Y >= doneAfter.Y || doneAfter != doneBefore {
		t.Fatalf("body did not scroll with footer fixed: cli %+v, done before %+v after %+v", cliAfter, doneBefore, doneAfter)
	}
}

// An open panel yields to the chat's minimum width without losing the intent
// to show it when the window widens again.
func TestPanelSuppressedInNarrowWindow(t *testing.T) {
	hn := newHarness(t, t.TempDir())
	hn.a.settings.SidebarOpen = false
	hn.a.window.PanelOpen = true
	hn.a.window.PanelTab = "changes"
	hn.tt.SetSize(900, 700)
	if _, ok := hn.tt.Find("Changes"); !ok {
		t.Fatalf("panel missing at wide size: %q", hn.tt.Texts())
	}
	hn.tt.SetSize(680, 700)
	if _, ok := hn.tt.Find("Changes"); ok {
		t.Fatalf("panel remained at narrow size: %q", hn.tt.Texts())
	}
	if !hn.a.window.PanelOpen {
		t.Fatal("responsive suppression changed panel-open intent")
	}
	hn.tt.SetSize(900, 700)
	if _, ok := hn.tt.Find("Changes"); !ok {
		t.Fatalf("panel did not return after widening: %q", hn.tt.Texts())
	}
}

// Asking for a panel that has no room beside the sidebar hides the sidebar,
// rather than recording an intent that shows nothing.
func TestShowPanelMakesRoom(t *testing.T) {
	hn := newHarness(t, t.TempDir())
	hn.tt.SetSize(900, 700)
	hn.tt.Frame()
	hn.a.showPanel("changes")
	if hn.a.settings.SidebarOpen || !hn.a.window.PanelOpen {
		t.Fatalf("sidebar open %v, panel open %v", hn.a.settings.SidebarOpen, hn.a.window.PanelOpen)
	}
	hn.until("the panel", func() bool { _, ok := hn.tt.Find("Changes"); return ok })
	hn.a.showPanel("changes")
	if hn.a.window.PanelOpen {
		t.Fatal("asking again did not hide the panel")
	}

	// Open but suppressed, the panel is hidden to the toggle: asking shows it.
	hn.a.toggleSidebar()
	hn.a.window.PanelOpen = true
	hn.until("the sidebar", func() bool { return hn.a.sidebarShown == min(hn.a.settings.SidebarWidth, sidebarMax(900)) })
	hn.a.showPanel("changes")
	if hn.a.settings.SidebarOpen || !hn.a.window.PanelOpen {
		t.Fatalf("suppressed panel: sidebar open %v, panel open %v", hn.a.settings.SidebarOpen, hn.a.window.PanelOpen)
	}

	// Too narrow even without it, the sidebar stays.
	hn.a.toggleSidebar()
	hn.a.window.PanelOpen = false
	hn.tt.SetSize(680, 700)
	hn.tt.Frame()
	hn.a.showPanel("changes")
	if !hn.a.settings.SidebarOpen {
		t.Fatal("sidebar hidden for a panel that cannot fit")
	}
}

func TestPanelTracksAnimatedSidebarWidth(t *testing.T) {
	hn := newHarness(t, t.TempDir())
	hn.until("the chat", func() bool { return hn.a.cur != nil })
	hn.a.cur.title = "Animated sidebar width"
	hn.a.proj.st.Collapsed = true
	title := func() ui.Rect {
		t.Helper()
		r, ok := hn.tt.Find("Animated sidebar width")
		if !ok {
			t.Fatalf("header title missing: %q", hn.tt.Texts())
		}
		return r
	}
	hn.a.window.PanelOpen = true
	hn.a.window.PanelTab = "changes"
	var opening, closing bool
	var sawOpening, sawClosing bool
	hn.tt = ui.NewTester(func(c *ui.Context) {
		hn.a.view(c)
		w, _ := c.Size()
		shown := hn.a.sidebarShown
		want := max(0, w-shown-8)
		if got := hn.a.mainWidth(c); got != want {
			t.Errorf("card width %g, want %g with rendered sidebar %g", got, want, shown)
		}
		if got := hn.a.panelFits(c); got != (want >= chatMinW+panelMinW) {
			t.Errorf("panel fits %v at card width %g", got, want)
		}
		if got := hn.a.panelWidth(c); got != clamp(hn.a.settings.PanelWidth, panelMinW, min(720, max(want-chatMinW, panelMinW))) {
			t.Errorf("panel width %g does not follow rendered sidebar %g", got, shown)
		}
		if shown > 0 && shown < hn.a.sidebarWidth(c) {
			sawOpening = sawOpening || opening
			sawClosing = sawClosing || closing
		}
	}, 900, 700)
	hn.tt.SetPreferences(ui.Preferences{TextScale: 1})
	openOffset := title().X - hn.a.sidebarShown
	closing = true
	hn.a.toggleSidebar()
	hn.tt.Frame()
	closingX, closingWidth := title().X, hn.a.sidebarShown
	hn.until("closed sidebar", func() bool { return hn.a.sidebarShown == 0 })
	if d := closingX - title().X; d < closingWidth-1 || d > closingWidth+1 {
		t.Fatalf("rendered card did not track closing sidebar: shift %g, sidebar %g", d, closingWidth)
	}
	closing = false
	opening = true
	hn.a.toggleSidebar()
	hn.tt.Frame()
	if x, want := title().X, openOffset+hn.a.sidebarShown; x < want-1 || x > want+1 {
		t.Fatalf("rendered card did not track opening sidebar: title x %g, want %g", x, want)
	}
	hn.until("open sidebar", func() bool { return hn.a.sidebarShown == min(hn.a.settings.SidebarWidth, sidebarMax(900)) })
	opening = false
	if !sawOpening || !sawClosing {
		t.Fatalf("missing intermediate widths: opening %v, closing %v", sawOpening, sawClosing)
	}
}

// Header metadata drops from least to most important while the conversation
// title remains available.
func TestHeaderResponsiveHierarchy(t *testing.T) {
	dir := t.TempDir()
	hn := newHarness(t, dir)
	hn.a.settings.SidebarOpen = false
	hn.until("the chat", func() bool { return hn.a.cur != nil })
	hn.a.cur.title = "A conversation title"
	hn.a.proj.git.branch = "responsive-branch"
	finds := func(text string) bool {
		_, ok := hn.tt.Find(text)
		return ok
	}
	hn.tt.SetSize(900, 700)
	if !finds("A conversation title") || !finds(filepath.Base(dir)) || !finds("responsive-branch") {
		t.Fatalf("wide header incomplete: %q", hn.tt.Texts())
	}
	hn.tt.SetSize(700, 700)
	if !finds("A conversation title") || !finds(filepath.Base(dir)) || finds("responsive-branch") {
		t.Fatalf("branch did not yield first: %q", hn.tt.Texts())
	}
	hn.tt.SetSize(520, 700)
	if !finds("A conversation title") || finds(filepath.Base(dir)) || finds("responsive-branch") {
		t.Fatalf("project did not yield to title: %q", hn.tt.Texts())
	}
}

// Empty-chat suggestions fit narrow widths and can be reached by scrolling a
// short transcript viewport.
func TestEmptyChatStartersResponsive(t *testing.T) {
	hn := newHarness(t, t.TempDir())
	hn.a.settings.SidebarOpen = false
	hn.tt.SetSize(300, 360)
	hn.tt.Scroll(150, 120, 0, 1000)
	r, ok := hn.tt.Find("Review my changes")
	if !ok {
		t.Fatalf("last starter not reachable: %q", hn.tt.Texts())
	}
	if r.X < 0 || r.X+r.W > 300 {
		t.Fatalf("starter outside narrow window: %+v", r)
	}
	hn.click("Review my changes")
	if hn.a.cur.draft != starters[3].text {
		t.Fatalf("starter did not fill draft: %q", hn.a.cur.draft)
	}
}

func TestEmptyChatCentersAndScrolls(t *testing.T) {
	hn := newHarness(t, t.TempDir(), func(a *app) { a.settings.SidebarOpen = false })
	find := func(label string) ui.Rect {
		t.Helper()
		r, ok := hn.tt.Find(label)
		if !ok {
			t.Fatalf("missing %q: %q", label, hn.tt.Texts())
		}
		return r
	}
	hn.tt.Frame()
	before := find("What are we working on?")
	hn.tt.SetSize(1200, 1000)
	hn.tt.Frame()
	hn.tt.Frame()
	after := find("What are we working on?")
	if d := after.Y - before.Y; d < 99 || d > 101 {
		t.Fatalf("greeting did not center in taller viewport: before %+v, after %+v", before, after)
	}
	shortDraft := find("Message")
	hn.a.cur.draft = "one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\nten"
	hn.tt.Frame()
	hn.tt.Frame()
	longDraft := find("Message")
	withDraft := find("What are we working on?")
	wantShift := (longDraft.Y - shortDraft.Y) / 2
	if d := withDraft.Y - after.Y; wantShift >= 0 || d < wantShift-1 || d > wantShift+1 {
		t.Fatalf("greeting used window height instead of remaining viewport: before %+v, after %+v, composer before %+v after %+v", after, withDraft, shortDraft, longDraft)
	}
	hn.a.cur.draft = ""
	hn.tt.SetSize(1200, 300)
	hn.tt.Frame()
	hn.tt.Frame()
	greeting := find("What are we working on?")
	last := find("Review my changes")
	composer := find("Message")
	if greeting.Y < titleBarH+4+56 || last.Y+last.H <= composer.Y {
		t.Fatalf("short viewport did not start naturally: greeting %+v, last %+v, composer %+v", greeting, last, composer)
	}
	hn.tt.Scroll(600, 80, 0, 1000)
	scrolled := find("Review my changes")
	if scrolled.Y >= last.Y || scrolled.Y < titleBarH+4 || scrolled.Y+scrolled.H > composer.Y || find("Message") != composer {
		t.Fatalf("starter did not scroll above fixed composer: before %+v, after %+v, composer %+v", last, scrolled, composer)
	}
	hn.click("Review my changes")
	if hn.a.cur.draft != starters[3].text {
		t.Fatalf("scrolled starter did not fill draft: %q", hn.a.cur.draft)
	}
}

func TestWelcomeCentersAndScrollsRecentProjects(t *testing.T) {
	dirs := make([]string, 6)
	for i := range dirs {
		dirs[i] = t.TempDir()
	}
	hn := newHarness(t, "", func(a *app) {
		for _, dir := range dirs {
			a.settings.AddRecent(dir)
		}
	})
	hn.tt.Frame()
	before, ok := hn.tt.Find("Welcome to Qogo")
	if !ok {
		t.Fatalf("welcome missing: %q", hn.tt.Texts())
	}
	hn.tt.SetSize(1200, 1000)
	hn.tt.Frame()
	hn.tt.Frame()
	after, _ := hn.tt.Find("Welcome to Qogo")
	if d := after.Y - before.Y; d < 99 || d > 101 {
		t.Fatalf("welcome did not center in taller viewport: before %+v, after %+v", before, after)
	}
	hn.tt.SetSize(600, 300)
	hn.tt.Frame()
	hn.tt.Frame()
	last, ok := hn.tt.Find(dirs[0])
	if !ok || last.Y+last.H <= 300 {
		t.Fatalf("expected recent-project overflow: %+v, found %v", last, ok)
	}
	hn.tt.Scroll(300, 150, 0, 1000)
	scrolled, ok := hn.tt.Find(dirs[0])
	if !ok || scrolled.Y >= last.Y || scrolled.Y < titleBarH+4 || scrolled.Y+scrolled.H > 296 {
		t.Fatalf("last recent project not reachable: before %+v, after %+v, found %v", last, scrolled, ok)
	}
	hn.click(dirs[0])
	if hn.a.proj == nil || hn.a.proj.root != dirs[0] {
		t.Fatalf("scrolled recent project did not open: %v", hn.a.proj)
	}
}

// A draft starting with "/" offers the CLI's skills; Tab writes the one
// chosen, and Escape closes the menu.
func TestSlashMenu(t *testing.T) {
	hn := newHarness(t, t.TempDir(), func(a *app) {
		a.cat.skills = []agent.Skill{
			{Name: "review", Description: "Review the changes"},
			{Name: "init", Description: "Write AGENTS.md"},
			{Name: "goal", Description: "Set a goal", ArgumentHint: "<condition>"},
		}
	})
	hn.tt.Frame()
	hn.click("Message")
	hn.tt.Type("/")
	hn.tt.Frame()
	for _, s := range []string{"/review", "/init", "/goal", "Set a goal"} {
		if !hn.tt.HasText(s) {
			t.Fatalf("no %q in %q", s, hn.tt.Texts())
		}
	}
	hn.tt.Type("g")
	hn.tt.Frame()
	if hn.tt.HasText("/review") || !hn.tt.HasText("/goal") {
		t.Errorf("not narrowed: %q", hn.tt.Texts())
	}
	hn.tt.Key(0, ui.KeyTab)
	hn.tt.Frame()
	hn.tt.Frame()
	if hn.a.cur.draft != "/goal " {
		t.Fatalf("draft %q", hn.a.cur.draft)
	}
	hn.tt.Type("ship it")
	hn.tt.Frame()
	if hn.a.cur.draft != "/goal ship it" || hn.tt.HasText("Set a goal") {
		t.Errorf("draft %q, texts %q", hn.a.cur.draft, hn.tt.Texts())
	}

	hn.a.cur.draft = ""
	hn.tt.Frame()
	hn.tt.Type("/r")
	hn.tt.Frame()
	hn.tt.Key(0, ui.KeyEscape)
	hn.tt.Frame()
	if hn.tt.HasText("/review") {
		t.Errorf("Escape left the menu: %q", hn.tt.Texts())
	}
	hn.tt.Key(0, ui.KeyEnter)
	hn.tt.Frame()
	if r := hn.run(0); len(r.sentCopy()) == 0 {
		hn.until("sent", func() bool { return len(r.sentCopy()) == 1 })
	}
}

// The end of a turn copies what the assistant wrote in it.
func TestCopyReply(t *testing.T) {
	hn := newHarness(t, t.TempDir())
	hn.tt.Frame()
	hn.send("explain")
	r := hn.run(0)
	hn.until("sent", func() bool { return len(r.sentCopy()) == 1 })
	hn.emit(r,
		agent.MessageEvent{Message: agent.Message{Role: "assistant", ID: "m1", Content: []agent.Block{{Type: "text", Text: "First."}}}},
		agent.MessageEvent{Message: agent.Message{Role: "assistant", ID: "m2", Content: []agent.Block{{Type: "text", Text: "Second."}}}},
		agent.Result{Subtype: "success", DurationMS: 1200})
	hn.click("Copy Reply")
	if got := hn.tt.Clipboard(); got != "First.\n\nSecond." {
		t.Errorf("copied %q", got)
	}
	if !hn.tt.HasText("Copied") {
		t.Errorf("texts %q", hn.tt.Texts())
	}
}

// The chat's title in the title bar opens its menu, whose Rename edits
// the title in the sidebar, opening it.
func TestTitleMenu(t *testing.T) {
	hn, _, _ := newProjectsHarness(t)
	hn.click("beta work")
	hn.until("beta's chat", func() bool { return hn.a.cur != nil && hn.a.cur.id == "b1" })
	hn.a.settings.SidebarOpen = false
	hn.tt.Frame()
	hn.click("Chat Actions")
	if err := hn.tt.ChooseMenuItem("Rename…"); err != nil {
		t.Fatalf("%v; menu %q", err, hn.tt.Menu())
	}
	hn.tt.Frame()
	hn.tt.Frame()
	if !hn.a.settings.SidebarOpen || hn.a.renaming != "b1" || !hn.tt.HasText("Chat title") {
		t.Errorf("sidebar %v, renaming %q, texts %q", hn.a.settings.SidebarOpen, hn.a.renaming, hn.tt.Texts())
	}
}

// A folder dropped on the window becomes a project, and a file is
// mentioned in the chat's draft.
func TestDropFiles(t *testing.T) {
	dir := t.TempDir()
	hn := newHarness(t, dir)
	hn.tt.Frame()
	os.WriteFile(filepath.Join(dir, "main.go"), []byte("package main\n"), 0o644)
	other := t.TempDir()
	hn.a.cur.draft = "look at"
	hn.a.dropFiles([]string{filepath.Join(dir, "main.go")})
	if hn.a.cur.draft != "look at @main.go " {
		t.Errorf("draft %q", hn.a.cur.draft)
	}
	hn.a.dropFiles([]string{other})
	if hn.a.proj == nil || hn.a.proj.root != other {
		t.Errorf("project %v", hn.a.proj)
	}
}

// Next and Previous Chat go through the sidebar's chats in its order.
func TestStepChat(t *testing.T) {
	hn, _, _ := newProjectsHarness(t)
	var seen []string
	for range 3 {
		hn.a.run("chat.next")
		hn.until("a chat", func() bool { return hn.a.cur != nil && !hn.a.cur.loading })
		seen = append(seen, hn.a.cur.id)
	}
	if seen[0] == seen[1] || seen[1] == seen[2] {
		t.Errorf("stepped %q", seen)
	}
	hn.a.run("chat.prev")
	hn.until("a chat", func() bool { return hn.a.cur != nil })
	if hn.a.cur.id != seen[1] {
		t.Errorf("back to %q, want %q", hn.a.cur.id, seen[1])
	}
}

func TestBarItemsFullSortReference(t *testing.T) {
	type hit struct {
		pr    *project
		s     listedSession
		score int
	}
	for _, fixture := range []string{"mixed", "boundary ties"} {
		t.Run(fixture, func(t *testing.T) {
			a := newOfflineProjects(t, 4)
			at := time.Date(2025, 1, 2, 12, 0, 0, 0, time.UTC)
			titles := []string{
				"SeSsIoN Éclair", "session 日本語", "préfix SESSION Über",
				"Σ Session Δ", "ÜBER session review", "s-e-s-s-i-o-n 世界",
				"Settings… session", "Review Ω changes", "日本語の作業", "",
			}
			count := 160
			if fixture == "boundary ties" {
				count = 40 // Both cutoffs split a tie, and 60 crosses projects.
			}
			for pi, p := range a.projects {
				for i := range count {
					id := itoa(pi) + "-" + itoa(i)
					title := titles[(i+pi)%len(titles)]
					if title != "" {
						title += " " + id
					}
					mod := at.Add(time.Duration((i*37+pi*11)%9) * time.Hour)
					if fixture == "boundary ties" {
						title, mod = "SeSsIoN É日本 "+id, at
					}
					p.listed = append(p.listed, listedSession{ID: id, Title: title, Modified: mod})
				}
			}
			for _, query := range []string{"", "  ", " SeSsIoN ", "é", "日本", "Ü", "Σ", "ssn", "review", "settings", "no-match-不存在"} {
				t.Run("query="+query, func(t *testing.T) {
					a.bar.query = query
					a.hist, a.histAt = nil, 0
					q := strings.ToLower(strings.TrimSpace(query))
					// Compare with an uncached full sort before truncation.
					var all []hit
					for _, p := range a.projects {
						listed := slices.Clone(p.listed)
						slices.SortStableFunc(listed, func(x, y listedSession) int {
							return y.Modified.Compare(x.Modified)
						})
						for _, s := range listed {
							title := s.Title
							if title == "" {
								title = "New chat"
							}
							if score, ok := fuzzy(q, title); ok {
								all = append(all, hit{p, s, score})
							}
						}
					}
					slices.SortStableFunc(all, func(x, y hit) int {
						if x.score != y.score {
							return y.score - x.score
						}
						return y.s.Modified.Compare(x.s.Modified)
					})
					limit := 60
					if q == "" {
						limit = 8
					}
					if fixture == "boundary ties" && (q == "" || q == "session") {
						if len(all) <= limit || all[limit-1].score != all[limit].score || all[limit-1].s.Modified != all[limit].s.Modified {
							t.Fatal("fixture does not tie across the cutoff")
						}
					}
					winners := all[:min(len(all), limit)]
					var want []barItem
					for _, h := range winners {
						title := h.s.Title
						if title == "" {
							title = "New chat"
						}
						want = append(want, barItem{title: title, group: "Chats", score: h.score, at: h.s.Modified,
							detail: a.nameOf(h.pr) + " · " + ago(h.s.Modified)})
					}
					var commands []barItem
					for _, item := range a.barCommands() {
						if score, ok := fuzzy(q, item.title); ok {
							item.score = score
							commands = append(commands, item)
						}
					}
					slices.SortStableFunc(commands, func(x, y barItem) int { return y.score - x.score })
					if q != "" && len(commands) > 0 && (len(want) == 0 || commands[0].score > want[0].score) {
						want = append(commands, want...)
					} else {
						want = append(want, commands...)
					}
					got := a.barItems()
					if len(got) != len(want) {
						t.Fatalf("%d items, want %d", len(got), len(want))
					}
					chatIndex := 0
					for i, item := range got {
						w := want[i]
						if item.title != w.title || item.group != w.group || item.score != w.score || item.at != w.at || item.detail != w.detail || item.keys != w.keys {
							t.Fatalf("item %d: %+v, want %+v", i, item, w)
						}
						if item.run == nil {
							t.Fatalf("item %d has no action", i)
						}
						if item.group != "Chats" {
							continue
						}
						h := winners[chatIndex]
						chatIndex++
						// Preopen the expected winner to avoid a disk read.
						ch := a.newChatState(h.pr, h.s.ID)
						ch.onDisk = true
						a.chats = []*chat{ch}
						item.run()
						if a.cur != ch || a.proj != h.pr || a.window.Session != h.s.ID {
							t.Fatalf("item %d opened the wrong project/session, want %s/%s", i, h.pr.root, h.s.ID)
						}
						a.chats, a.cur = nil, nil
					}
					if chatIndex != len(winners) {
						t.Fatalf("%d chats, want %d", chatIndex, len(winners))
					}
				})
			}
		})
	}
}

func TestBarItemsCommandPriority(t *testing.T) {
	for _, tc := range []struct {
		name, query, title, firstGroup string
	}{
		{"better command", "settings", "prefix Settings notes", "Commands"},
		{"equal score favors chat", "settings", "Settings… session", "Chats"},
		{"command only", "settings", "unrelated", "Commands"},
		{"empty query favors chats", "", "Settings… session", "Chats"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			a := newOfflineProjects(t, 1)
			a.projects[0].listed = []listedSession{{ID: "one", Title: tc.title}}
			a.bar.query = tc.query
			items := a.barItems()
			if len(items) == 0 || items[0].group != tc.firstGroup {
				t.Fatalf("first group for %q = %+v, want %s", tc.query, items, tc.firstGroup)
			}
			if tc.firstGroup == "Commands" && items[0].title != "Settings…" {
				t.Fatalf("first command %q, want Settings…", items[0].title)
			}
		})
	}
}

// TestBarItemsFollowChanges is the bar's matches kept between frames,
// worked out again as the query or the chats change.
func TestBarItemsFollowChanges(t *testing.T) {
	a := newOfflineProjects(t, 1)
	pr := a.projects[0]
	pr.listed = []listedSession{{ID: "one", Title: "alpha work"}}
	pr.rev++
	titles := func() []string {
		var out []string
		for _, it := range a.barItems() {
			if it.group == "Chats" {
				out = append(out, it.title)
			}
		}
		return out
	}
	a.bar.query = "alpha"
	if got := titles(); !slices.Equal(got, []string{"alpha work"}) {
		t.Fatalf("chats for alpha = %q", got)
	}
	a.bar.query = "beta"
	if got := titles(); len(got) != 0 {
		t.Fatalf("chats for beta = %q, want none", got)
	}
	pr.listed = []listedSession{{ID: "one", Title: "beta work"}}
	pr.rev++
	if got := titles(); !slices.Equal(got, []string{"beta work"}) {
		t.Fatalf("chats for beta after the rename = %q", got)
	}
}

// A menu sets apart the letters of what was typed: together where they
// run together, else each in order; nothing where they do not all match.
func TestMatchMask(t *testing.T) {
	marks := func(m []bool) string {
		var b strings.Builder
		for _, x := range m {
			if x {
				b.WriteByte('^')
			} else {
				b.WriteByte(' ')
			}
		}
		return strings.TrimRight(b.String(), " ")
	}
	for _, tc := range []struct{ q, s, want string }{
		{"wor", "beta work", "     ^^^"},
		{"GO", "main.go", "     ^^"},
		{"nc", "New Chat", "^   ^"},
		{"n c", "New Chat", "^   ^"},
		{"xyz", "New Chat", ""},
		{"", "New Chat", ""},
	} {
		if got := marks(matchMask(tc.q, tc.s)); got != tc.want {
			t.Errorf("matchMask(%q, %q) = %q, want %q", tc.q, tc.s, got, tc.want)
		}
	}
}
