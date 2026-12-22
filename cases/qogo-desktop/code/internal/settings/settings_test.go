package settings

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// The preferences and the state go to their own files, and come back.
func TestRoundTrip(t *testing.T) {
	p := filepath.Join(t.TempDir(), "settings.json")
	s := Load(p)
	if s.FontSize != 13.5 || !s.SidebarOpen || s.PermissionMode != "default" {
		t.Fatalf("defaults %+v", s)
	}
	s.FontSize = 15
	s.Window.Folder, s.Window.Session = "/work", "abc"
	s.AddProject("/work").Pinned = true
	s.Model = "auto"
	s.AddRecent("/work")
	s.Flush()
	if _, err := os.Stat(filepath.Join(filepath.Dir(p), "state.json")); err != nil {
		t.Fatal(err)
	}
	s2 := Load(p)
	if s2.FontSize != 15 || s2.Model != "auto" || s2.Window.Session != "abc" || len(s2.Projects) != 1 || !s2.Projects[0].Pinned || s2.Recent[0] != "/work" {
		t.Errorf("loaded %+v", s2)
	}
}

// Values out of bounds come back in them.
func TestNormalize(t *testing.T) {
	p := filepath.Join(t.TempDir(), "settings.json")
	os.WriteFile(p, []byte(`{"fontSize": 100, "codeFontFamily": " "}`), 0o644)
	s := Load(p)
	if s.FontSize != 24 || s.CodeFontFamily != "monospace" {
		t.Errorf("%+v", s.Prefs)
	}
}

// An edit of the file by a person reaches the app; the settings' own
// writes do not.
func TestWatch(t *testing.T) {
	p := filepath.Join(t.TempDir(), "settings.json")
	s := Load(p)
	s.Flush()
	got := make(chan Prefs, 4)
	stop, err := s.Watch(func(p Prefs) { got <- p })
	if err != nil {
		t.Fatal(err)
	}
	defer stop()
	s.FontSize = 14
	s.Flush()
	select {
	case p := <-got:
		t.Fatalf("own write reported: %+v", p)
	case <-time.After(300 * time.Millisecond):
	}
	os.WriteFile(p, []byte(`{"fontSize": 16, "appearance": "dark"}`), 0o644)
	select {
	case p := <-got:
		if p.FontSize != 16 || p.Appearance != "dark" {
			t.Errorf("edited %+v", p)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("edit not reported")
	}
}

func TestProjects(t *testing.T) {
	s := Load("")
	a := s.AddProject("/a")
	if s.AddProject("/a") != a || s.AddProject("/b") == a || len(s.Projects) != 2 {
		t.Fatalf("projects %+v", s.Projects)
	}
	s.RemoveProject("/a")
	if s.Project("/a") != nil || s.Project("/b") == nil {
		t.Errorf("remove %+v", s.Projects)
	}
	var ids []string
	if !Toggle(&ids, "x") || Toggle(&ids, "x") || len(ids) != 0 {
		t.Errorf("toggle %v", ids)
	}
}

// The windows of a Qogo before projects become its projects, the one
// focused last the window.
func TestMigrateWindows(t *testing.T) {
	p := filepath.Join(t.TempDir(), "settings.json")
	os.WriteFile(filepath.Join(filepath.Dir(p), "state.json"), []byte(`{"recent":["/b","/c"],
		"windows":[{"id":1,"folder":"/a","session":"s","panelOpen":true},{"id":0,"folder":"/b"},{"id":2}]}`), 0o644)
	s := Load(p)
	var dirs []string
	for _, pr := range s.Projects {
		dirs = append(dirs, pr.Folder)
	}
	if strings.Join(dirs, " ") != "/a /b /c" || !s.Projects[0].Added.IsZero() {
		t.Errorf("projects %v", dirs)
	}
	if s.Window.Folder != "/a" || s.Window.Session != "s" || !s.Window.PanelOpen || s.Windows != nil {
		t.Errorf("window %+v", s.Window)
	}
}
