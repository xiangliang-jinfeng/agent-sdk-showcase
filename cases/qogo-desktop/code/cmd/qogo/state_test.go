package main

import (
	"os"
	"path/filepath"
	"testing"

	"qogo/internal/sessions"
	"qogo/internal/settings"
)

// launch opens the window of the settings at path, its sessions under
// root, as a launch of Qogo would.
func launch(t *testing.T, path, root string) *harness {
	t.Helper()
	s := settings.Load(path)
	hn := newHarness(t, "", func(a *app) {
		a.settings, a.window, a.sessionsRoot = s, s.Window, root
	})
	hn.tt.Frame()
	return hn
}

// quit ends the window as quitting Qogo does, writing what it keeps.
func (hn *harness) quit() {
	hn.a.shutdown()
	hn.a.settings.Flush()
}

// A session keeps, from one launch to the next, its draft and its
// images, its queue, its model and mode, what was opened, and says that
// the turn running as Qogo quit was cut off.
func TestChatSurvivesRelaunch(t *testing.T) {
	dir, root := t.TempDir(), filepath.Join(t.TempDir(), "projects")
	path := filepath.Join(t.TempDir(), "settings.json")
	s := settings.Load(path)
	s.AddProject(dir)
	s.Window.Folder = dir
	s.Flush()

	hn := launch(t, path, root)
	hn.send("hello")
	r := hn.run(0)
	hn.until("sent", func() bool { return len(r.sentCopy()) == 1 })
	ch := hn.a.cur
	hn.a.setModel(ch, "ultimate")
	hn.a.setMode(ch, "plan")
	hn.send("after this")
	at, err := newAttachment("shot.png", pngOf(16, 16))
	if err != nil {
		t.Fatal(err)
	}
	ch.draft, ch.attach = "half typed", []attachment{at}
	ch.open[ch.tr.Items[0]] = true
	hn.tt.Frame()
	id := ch.id
	hn.quit()
	hn.until("the agent closed", func() bool {
		r.mu.Lock()
		defer r.mu.Unlock()
		return r.closed
	})

	// qodercli kept the message it got.
	folder := sessions.Dir(root, dir)
	os.MkdirAll(folder, 0o755)
	os.WriteFile(filepath.Join(folder, id+".jsonl"), []byte(`{"type":"user","message":{"role":"user","content":"hello"},"humanInput":{"text":"hello"}}`+"\n"), 0o644)
	// The model chosen last for new chats is not this chat's.
	s = settings.Load(path)
	s.Model, s.PermissionMode = "auto", "default"
	s.Flush()

	hn = launch(t, path, root)
	hn.until("the chat", func() bool { return hn.a.cur != nil && hn.a.cur.id == id && !hn.a.cur.loading })
	hn.tt.Frame()
	ch = hn.a.cur
	if ch.draft != "half typed" || len(ch.attach) != 1 || ch.attach[0].name != "shot.png" {
		t.Errorf("composer %q %v", ch.draft, ch.attach)
	}
	if len(ch.queue) != 1 || ch.queue[0].text != "after this" {
		t.Errorf("queue %+v", ch.queue)
	}
	if ch.model != "ultimate" || ch.mode != "plan" {
		t.Errorf("model %q mode %q", ch.model, ch.mode)
	}
	if !ch.open[ch.tr.Items[0]] {
		t.Error("what was opened is folded")
	}
	if !hn.tt.HasText(interruptedNotice) {
		t.Errorf("texts %q", hn.tt.Texts())
	}

	// Sent, the chat is no longer cut off, and the images it kept go.
	ch.draft, ch.attach = "", nil
	hn.send("go on")
	hn.until("sent", func() bool { return hn.a.cur.run != nil })
	hn.quit()
	if s := settings.Load(path); s.Chats[id] == nil || s.Chats[id].Interrupted != true {
		// The turn of "go on" runs as it quits.
		t.Errorf("kept %+v", s.Chats[id])
	}
	hn.a.cur.queue = nil
	hn.a.cur.tr.Running = false
	hn.a.saveState()
	hn.a.settings.Flush()
	s = settings.Load(path)
	if r := s.Chats[id]; r == nil || r.Interrupted || r.Draft != "" || len(r.Queue) != 0 || r.Model != "ultimate" {
		t.Errorf("kept %+v", r)
	}
	if files, _ := os.ReadDir(s.AttachmentsDir()); len(files) != 0 {
		t.Errorf("images left %v", files)
	}
}

// A new chat not yet sent to comes back with its draft, and Back with the
// chats shown before.
func TestNewChatSurvivesRelaunch(t *testing.T) {
	dir, root := t.TempDir(), filepath.Join(t.TempDir(), "projects")
	path := filepath.Join(t.TempDir(), "settings.json")
	s := settings.Load(path)
	s.AddProject(dir)
	s.Window.Folder = dir
	folder := sessions.Dir(root, dir)
	os.MkdirAll(folder, 0o755)
	os.WriteFile(filepath.Join(folder, "old.jsonl"), []byte(`{"type":"user","message":{"role":"user","content":"x"},"humanInput":{"text":"an old one"}}`+"\n"), 0o644)
	s.Window.Session = "old"
	s.Flush()

	hn := launch(t, path, root)
	hn.until("the session", func() bool { return hn.a.cur != nil && hn.a.cur.id == "old" })
	hn.a.newChat()
	hn.tt.Frame()
	hn.click("Message")
	hn.tt.Type("not sent yet")
	hn.tt.Frame()
	id := hn.a.cur.id
	hn.a.cur.unread = false
	hn.quit()

	hn = launch(t, path, root)
	hn.until("the new chat", func() bool { return hn.a.cur != nil && hn.a.cur.id == id })
	if hn.a.cur.draft != "not sent yet" || hn.a.cur.onDisk {
		t.Errorf("chat %+v", hn.a.cur)
	}
	if !hn.a.canGo(-1) {
		t.Fatalf("history %v at %d", hn.a.hist, hn.a.histAt)
	}
	hn.a.goHistory(-1)
	hn.until("the session", func() bool { return hn.a.cur.id == "old" })
}

// A chat whose turn ended while it was not shown keeps its mark.
func TestUnreadSurvivesRelaunch(t *testing.T) {
	dir, root := t.TempDir(), filepath.Join(t.TempDir(), "projects")
	path := filepath.Join(t.TempDir(), "settings.json")
	s := settings.Load(path)
	s.AddProject(dir).Limit = 20
	s.Window.Folder = dir
	folder := sessions.Dir(root, dir)
	os.MkdirAll(folder, 0o755)
	os.WriteFile(filepath.Join(folder, "done.jsonl"), []byte(`{"type":"user","message":{"role":"user","content":"x"},"humanInput":{"text":"finished"}}`+"\n"), 0o644)
	s.Chats = map[string]*settings.Chat{"done": {Folder: dir, OnDisk: true, Unread: true}}
	s.Flush()

	hn := launch(t, path, root)
	ch := hn.a.chatByID("done")
	if ch == nil || !ch.unread || hn.a.projects[0].limit != 20 {
		t.Fatalf("chat %+v", ch)
	}
	hn.until("read", func() bool { return !ch.loading })
}

// What the chats kept is let go with their project, and past MaxChats.
func TestPruneChats(t *testing.T) {
	s := settings.Load("")
	s.AddProject("/work")
	s.Chats = map[string]*settings.Chat{"a": {Folder: "/work"}, "b": {Folder: "/gone"}}
	s.PruneChats()
	if len(s.Chats) != 1 || s.Chats["a"] == nil {
		t.Errorf("chats %v", s.Chats)
	}
}
