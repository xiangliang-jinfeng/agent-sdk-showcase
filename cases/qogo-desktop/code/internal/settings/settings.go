// Package settings keeps what Qogo remembers between launches, in JSON
// files: the preferences in settings.json, which a person may edit, and the
// state Qogo keeps itself in state.json beside it.
package settings

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/fsnotify/fsnotify"
)

// Settings are the preferences and the state.
type Settings struct {
	Prefs
	State

	path      string
	statePath string
	mu        sync.Mutex
	timer     *time.Timer
	// written and stateWritten are what the files were last written with,
	// which a change of the file by a person differs from.
	written      []byte
	stateWritten []byte
}

// Prefs are what a person chooses, which an edit of settings.json
// applies as Qogo runs.
type Prefs struct {
	// FontSize is the chat's text.
	FontSize float32 `json:"fontSize"`
	// CodeFontFamily and CodeFontSize are code's, in the chat, the diffs
	// and the terminal.
	CodeFontFamily string  `json:"codeFontFamily"`
	CodeFontSize   float32 `json:"codeFontSize"`
	// Appearance is "light", "dark", or "" to follow the system.
	Appearance string `json:"appearance,omitempty"`
	// QodercliPath is the qodercli to run, "" to find it on the login
	// shell's PATH.
	QodercliPath string `json:"qodercliPath,omitempty"`
	// SendWithCmdEnter sends a message with ⌘↵, Enter starting a new
	// line; otherwise Enter sends and ⇧↵ starts a new line.
	SendWithCmdEnter bool `json:"sendWithCmdEnter,omitempty"`
}

// State is what Qogo keeps itself.
type State struct {
	SidebarOpen  bool    `json:"sidebarOpen"`
	SidebarWidth float32 `json:"sidebarWidth"`
	PanelWidth   float32 `json:"panelWidth"`
	// Model and PermissionMode are those chosen last, which new chats
	// take.
	Model          string   `json:"model,omitempty"`
	PermissionMode string   `json:"permissionMode,omitempty"`
	Recent         []string `json:"recent,omitempty"`
	// Projects are the folders the sidebar lists, in the order added.
	Projects []*Project `json:"projects,omitempty"`
	// Window is the window: the chat it shows and its panel.
	Window *Window `json:"window,omitempty"`
	// Windows are the windows of a Qogo that had one a folder, read to
	// make their folders projects and then forgotten.
	Windows []*Window `json:"windows,omitempty"`
	// Chats are what the chats keep between launches, by session ID.
	Chats map[string]*Chat `json:"chats,omitempty"`
}

// MaxChats is how many chats' state is kept, those changed last.
const MaxChats = 200

// Chat is what a chat keeps between launches: its composer, its queue,
// its model and mode, its marks and how it was viewed.
type Chat struct {
	Folder string `json:"folder"`
	// OnDisk is set for a session qodercli keeps, unset for a new chat
	// not yet sent to.
	OnDisk   bool      `json:"onDisk,omitempty"`
	Modified time.Time `json:"modified,omitempty"`
	Model    string    `json:"model,omitempty"`
	Mode     string    `json:"mode,omitempty"`
	Draft    string    `json:"draft,omitempty"`
	Attach   []Image   `json:"attach,omitempty"`
	Queue    []Message `json:"queue,omitempty"`
	// Unread marks a turn that ended while the chat was not shown, and
	// Interrupted one that was cut off as Qogo quit.
	Unread      bool `json:"unread,omitempty"`
	Interrupted bool `json:"interrupted,omitempty"`
	TasksFolded bool `json:"tasksFolded,omitempty"`
	// Opened are the items the user opened, and Groups the groups of
	// steps opened or folded, by their index in the transcript.
	Opened []int        `json:"opened,omitempty"`
	Groups map[int]bool `json:"groups,omitempty"`
	// Scroll is the item at the top of the chat, nil when it showed its
	// end.
	Scroll *int `json:"scroll,omitempty"`
}

// Image is an image attached to a message, in a file of the attachments
// folder.
type Image struct {
	Name string `json:"name"`
	File string `json:"file"`
}

// Message is a message waiting in a chat's queue.
type Message struct {
	Text   string  `json:"text"`
	Attach []Image `json:"attach,omitempty"`
}

// Project is a folder of the sidebar.
type Project struct {
	Folder string `json:"folder"`
	// Added is when it was added, which places it as a chat would; zero
	// for one that came from the windows of an older Qogo.
	Added time.Time `json:"added"`
	// Pinned keeps it above the others, Collapsed hides its chats.
	Pinned    bool `json:"pinned,omitempty"`
	Collapsed bool `json:"collapsed,omitempty"`
	// PinnedChats are the sessions shown above the projects, and Archived
	// those the sidebar hides.
	PinnedChats []string `json:"pinnedChats,omitempty"`
	Archived    []string `json:"archived,omitempty"`
	// Limit is how many of its chats the sidebar shows, ChangesFile the
	// file whose diff the Changes tab shows, and Terminals how many
	// terminals it had open.
	Limit       int    `json:"limit,omitempty"`
	ChangesFile string `json:"changesFile,omitempty"`
	Terminals   int    `json:"terminals,omitempty"`
}

// Window is the window: the folder and the session it shows, and its
// panel.
type Window struct {
	Folder  string `json:"folder,omitempty"`
	Session string `json:"session,omitempty"`
	// PanelOpen shows the panel, and PanelTab is what it shows:
	// "changes" or "terminal".
	PanelOpen bool   `json:"panelOpen,omitempty"`
	PanelTab  string `json:"panelTab,omitempty"`
	// History is the chats shown, which Back and Forward go through, and
	// HistAt the one shown in it.
	History []string `json:"history,omitempty"`
	HistAt  int      `json:"histAt,omitempty"`
}

// Default is the settings of a first launch.
func Default() *Settings {
	return &Settings{
		Prefs: Prefs{FontSize: 13.5, CodeFontFamily: "monospace", CodeFontSize: 12.5},
		State: State{SidebarOpen: true, SidebarWidth: 248, PanelWidth: 480, PermissionMode: "default"},
	}
}

// Load reads the settings at path, and the state beside it, the defaults
// where they have none.
func Load(path string) *Settings {
	s := Default()
	s.path = path
	if path != "" {
		s.statePath = filepath.Join(filepath.Dir(path), "state.json")
	}
	if data, err := os.ReadFile(path); err == nil {
		json.Unmarshal(data, &s.Prefs)
		s.written = data
	}
	if data, err := os.ReadFile(s.statePath); err == nil {
		json.Unmarshal(data, &s.State)
		s.stateWritten = data
	}
	s.normalize()
	return s
}

func (s *Settings) normalize() {
	s.FontSize = clamp(s.FontSize, 10, 24)
	s.CodeFontSize = clamp(s.CodeFontSize, 9, 24)
	if strings.TrimSpace(s.CodeFontFamily) == "" {
		s.CodeFontFamily = "monospace"
	}
	s.SidebarWidth = clamp(s.SidebarWidth, 208, 420)
	s.PanelWidth = clamp(s.PanelWidth, 280, 720)
	if s.PermissionMode == "" {
		s.PermissionMode = "default"
	}
	if s.Window == nil {
		s.Window = &Window{}
		// The windows of a Qogo before projects: their folders become
		// projects, and the one focused last is the window.
		for _, w := range s.Windows {
			if w.Folder == "" {
				continue
			}
			if s.Window.Folder == "" {
				*s.Window = *w
			}
			s.AddProject(w.Folder).Added = time.Time{}
		}
		// Their order is that of their chats, not of this moment.
		for _, dir := range s.Recent {
			s.AddProject(dir).Added = time.Time{}
		}
	}
	s.Windows = nil
}

func clamp(v, lo, hi float32) float32 {
	if v == 0 {
		return lo
	}
	return max(lo, min(v, hi))
}

// Path is the file of the preferences, "" for none.
func (s *Settings) Path() string { return s.path }

// AttachmentsDir is the folder of the images attached to the chats'
// drafts and queues, "" for none.
func (s *Settings) AttachmentsDir() string {
	if s.path == "" {
		return ""
	}
	return filepath.Join(filepath.Dir(s.path), "attachments")
}

// ImageCacheDir is the folder of the images the user's messages sent
// that were fetched from qodercli's URLs, which expire, "" for none.
func (s *Settings) ImageCacheDir() string {
	if s.path == "" {
		return ""
	}
	return filepath.Join(filepath.Dir(s.path), "images")
}

// PruneChats keeps the state of the chats of the projects, of the
// MaxChats changed last.
func (s *Settings) PruneChats() {
	type kept struct {
		id string
		at time.Time
	}
	var all []kept
	for id, c := range s.Chats {
		if c == nil || s.Project(c.Folder) == nil {
			delete(s.Chats, id)
			continue
		}
		all = append(all, kept{id, c.Modified})
	}
	if len(all) <= MaxChats {
		return
	}
	slices.SortFunc(all, func(x, y kept) int { return y.at.Compare(x.at) })
	for _, k := range all[MaxChats:] {
		delete(s.Chats, k.id)
	}
}

// Project returns the project of dir, nil for none.
func (s *Settings) Project(dir string) *Project {
	for _, p := range s.Projects {
		if p.Folder == dir {
			return p
		}
	}
	return nil
}

// AddProject adds dir to the projects, if not there, and returns its
// project.
func (s *Settings) AddProject(dir string) *Project {
	if p := s.Project(dir); p != nil {
		return p
	}
	p := &Project{Folder: dir, Added: time.Now()}
	s.Projects = append(s.Projects, p)
	s.Changed()
	return p
}

// RemoveProject takes dir out of the projects.
func (s *Settings) RemoveProject(dir string) {
	s.Projects = slices.DeleteFunc(s.Projects, func(p *Project) bool { return p.Folder == dir })
	s.Changed()
}

// Toggle adds id to list, or takes it out when there, and reports whether
// it is in.
func Toggle(list *[]string, id string) bool {
	if i := slices.Index(*list, id); i >= 0 {
		*list = slices.Delete(*list, i, i+1)
		return false
	}
	*list = append(*list, id)
	return true
}

// AddRecent puts dir first of the recent folders, of which it keeps ten.
func (s *Settings) AddRecent(dir string) {
	s.Recent = slices.DeleteFunc(s.Recent, func(d string) bool { return d == dir })
	s.Recent = slices.Insert(s.Recent, 0, dir)
	if len(s.Recent) > 10 {
		s.Recent = s.Recent[:10]
	}
	s.Changed()
}

// RecentExcept returns the recent folders on disk but dir.
func (s *Settings) RecentExcept(dir string) []string {
	var out []string
	for _, d := range s.Recent {
		if d == dir {
			continue
		}
		if info, err := os.Stat(d); err == nil && info.IsDir() {
			out = append(out, d)
		}
	}
	return out
}

// ClearRecent forgets the recent folders.
func (s *Settings) ClearRecent() {
	s.Recent = nil
	s.Changed()
}

// SetPrefs makes p the preferences, as an edit of the file has them, and
// returns those it replaces.
func (s *Settings) SetPrefs(p Prefs) (old Prefs) {
	old = s.Prefs
	s.Prefs = p
	return old
}

// Changed saves the settings a moment after the last change.
func (s *Settings) Changed() {
	if s.path == "" {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.timer != nil {
		s.timer.Stop()
	}
	prefs, state := s.Encode()
	s.timer = time.AfterFunc(400*time.Millisecond, func() { s.write(prefs, state) })
}

// Flush saves the settings now, as the app quits.
func (s *Settings) Flush() {
	if s.path == "" {
		return
	}
	s.mu.Lock()
	if s.timer != nil {
		s.timer.Stop()
	}
	prefs, state := s.Encode()
	s.mu.Unlock()
	s.write(prefs, state)
}

// Encode is the preferences and the state as their files keep them.
func (s *Settings) Encode() (prefs, state []byte) {
	prefs, _ = json.MarshalIndent(s.Prefs, "", "  ")
	state, _ = json.MarshalIndent(s.State, "", "  ")
	return prefs, state
}

func (s *Settings) write(prefs, state []byte) {
	s.mu.Lock()
	samePrefs, sameState := bytes.Equal(prefs, s.written), bytes.Equal(state, s.stateWritten)
	s.written, s.stateWritten = prefs, state
	s.mu.Unlock()
	if !samePrefs {
		writeFile(s.path, prefs)
	}
	if !sameState && s.statePath != "" {
		writeFile(s.statePath, state)
	}
}

func writeFile(path string, data []byte) {
	os.MkdirAll(filepath.Dir(path), 0o755)
	tmp := path + ".tmp"
	if os.WriteFile(tmp, data, 0o644) == nil {
		os.Rename(tmp, path)
	}
}

// Watch calls changed, on a goroutine of its own, with the preferences of
// the file each time something other than the settings writes it. A file
// that does not parse is let be until it does.
func (s *Settings) Watch(changed func(Prefs)) (stop func(), err error) {
	if s.path == "" {
		return func() {}, nil
	}
	dir := filepath.Dir(s.path)
	os.MkdirAll(dir, 0o755)
	w, err := fsnotify.NewWatcher()
	if err != nil {
		return nil, err
	}
	if err := w.Add(dir); err != nil {
		w.Close()
		return nil, err
	}
	go func() {
		var settle <-chan time.Time
		for {
			select {
			case ev, ok := <-w.Events:
				if !ok {
					return
				}
				if filepath.Clean(ev.Name) == filepath.Clean(s.path) && ev.Op&(fsnotify.Write|fsnotify.Create|fsnotify.Rename) != 0 {
					settle = time.After(80 * time.Millisecond)
				}
			case _, ok := <-w.Errors:
				if !ok {
					return
				}
			case <-settle:
				settle = nil
				if p, ok := s.edited(); ok {
					changed(p)
				}
			}
		}
	}()
	return func() { w.Close() }, nil
}

func (s *Settings) edited() (Prefs, bool) {
	data, err := os.ReadFile(s.path)
	if err != nil {
		return Prefs{}, false
	}
	s.mu.Lock()
	ours := bytes.Equal(data, s.written)
	s.mu.Unlock()
	if ours {
		return Prefs{}, false
	}
	f := Default()
	if json.Unmarshal(data, &f.Prefs) != nil {
		return Prefs{}, false
	}
	f.normalize()
	s.mu.Lock()
	s.written = data
	s.mu.Unlock()
	return f.Prefs, true
}
