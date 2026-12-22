package main

import (
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/egoist/mygo/ui"

	"qogo/internal/agent"
	"qogo/internal/settings"
)

// host is what the app asks of the desktop. Its functions return at once
// and call back on the main thread.
type host interface {
	openFolder(done func(path string))
	setTitle(title string)
	// menuChanged builds the menu bar again, as the recent folders or the
	// way Undo goes changed.
	menuChanged()
	// setAppearance makes the window light, dark, or the system's, and
	// checks it in the menu.
	setAppearance(ap string)
	reveal(path string)
	installCLI()
	// clipboardImage returns the image on the clipboard as PNG, nil for
	// none.
	clipboardImage() []byte
	// clipboardFiles returns the paths of the files on the clipboard, as
	// copied in the Finder.
	clipboardFiles() []string
	// copyImage puts a PNG image on the clipboard.
	copyImage(png []byte) error
	// openImages asks for image files, and gives their paths to done.
	openImages(done func(paths []string))
}

// runner is a running agent session: agent.Session, or a fake in tests.
type runner interface {
	Send(text string, images ...agent.ImageSource) error
	Interrupt() error
	SetModel(model string) error
	SetPermissionMode(mode string) error
	Answer(p *agent.Permission, d agent.Decision) error
	Close()
}

// starter starts an agent session, whose events go to handle.
type starter func(opts agent.Options, handle func(agent.Event)) (runner, error)

func startAgent(opts agent.Options, handle func(agent.Event)) (runner, error) {
	s, err := agent.Start(opts, handle)
	if err != nil {
		return nil, err
	}
	return s, nil
}

// app is the state of the window.
type app struct {
	host     host
	settings *settings.Settings
	window   *settings.Window
	cat      *catalog
	start    starter
	// findCLI finds qodercli; it may take a moment, so it runs off the
	// main thread.
	findCLI func(override string) string
	// env is the environment the agent runs in.
	env func() []string
	// sessionsRoot is where qodercli keeps its sessions.
	sessionsRoot string

	pal *palette

	mu          sync.Mutex
	queue       []func()
	services    ui.Services
	hasServices bool
	started     bool

	// projects are the folders of the sidebar, and proj the one of the
	// chat shown, nil for none.
	projects []*project
	proj     *project
	// chats are the sessions open or running, of every project, and cur
	// the one shown.
	chats []*chat
	cur   *chat
	cache renderCache

	// hist is the chats shown, by their IDs, which Back and Forward go
	// through; histAt is the one shown in it.
	hist   []string
	histAt int
	// splitY is where the pointer was on a splitter, which its light
	// follows.
	splitY float32
	// winW is the window's width and sidebarShown the sidebar's, in the
	// current frame.
	winW, sidebarShown float32
	// renaming is the session whose title is edited, as renameText.
	renaming   string
	renameText string
	// names are the projects' names in the sidebar, made once a frame.
	names map[*project]string

	errors      []string
	notes       []string
	title       string
	sidebarList ui.ListState
	sideMemo    sideMemo
	// copied is the code copied last, at copiedAt, which its block marks.
	copied   string
	copiedAt time.Time
	// prefs is the settings dialog, and bar the command bar.
	prefs settingsForm
	bar   commandBar
	// focusComposer gives the composer the keyboard in the next frame.
	focusComposer bool
	// savedAt is when the state was saved last, and down is set once the
	// app quit.
	savedAt time.Time
	down    bool
	// preview is the image preview dialog.
	preview imagePreview
	// imageFetches are the images at URLs of the user's messages that are
	// fetched or could not be, by imageKey.
	imageFetches map[string]imageFetchState
	// undoImages and redoImages are set while Undo and Redo go to the
	// images of the focused composer's draft rather than its text, as the
	// menu has them.
	undoImages, redoImages bool
	// menuEdit is how undoImages and redoImages were as the menu was built.
	menuEdit [2]bool
}

func newApp(h host, s *settings.Settings, cat *catalog) *app {
	return &app{host: h, settings: s, window: s.Window, cat: cat, start: startAgent, findCLI: agent.Find, env: agent.Env,
		sessionsRoot: sessionsRootDir()}
}

// post runs fn on the main thread before the next frame. Safe from any
// goroutine.
func (a *app) post(fn func()) {
	a.mu.Lock()
	a.queue = append(a.queue, fn)
	sv := a.services
	a.mu.Unlock()
	sv.Invalidate()
}

// invalidate draws a new frame. Safe from any goroutine.
func (a *app) invalidate() {
	a.mu.Lock()
	sv := a.services
	a.mu.Unlock()
	sv.Invalidate()
}

// drain runs the functions posted since the last frame.
func (a *app) drain() {
	for {
		a.mu.Lock()
		q := a.queue
		a.queue = nil
		a.mu.Unlock()
		if len(q) == 0 {
			return
		}
		for _, fn := range q {
			fn()
		}
	}
}

func (a *app) fail(format string, args ...any) {
	a.errors = append(a.errors, fmt.Sprintf(format, args...))
}

func (a *app) tell(format string, args ...any) {
	a.notes = append(a.notes, fmt.Sprintf(format, args...))
}

// begin restores the window: its projects and the session it showed.
func (a *app) begin() {
	a.loadProjects()
	a.restoreState()
	w := a.window
	a.proj = a.projectOf(w.Folder)
	if a.proj == nil && len(a.projects) > 0 {
		a.proj = a.projects[0]
		w.Session = ""
	}
	for _, p := range a.projects {
		switch {
		case p == a.proj:
			a.refreshSessions(p, w.Session)
		case !p.st.Collapsed:
			a.refreshSessions(p, "")
		}
	}
	if a.proj != nil {
		a.proj.git.stale = true
	}
	a.probe()
}

// openFolder adds dir to the projects, if not there, and shows a new chat
// in it.
func (a *app) openFolder(dir string) {
	dir = filepath.Clean(dir)
	p := a.addProject(dir)
	if p.st.Collapsed {
		p.st.Collapsed = false
	}
	a.settings.AddRecent(dir)
	a.host.menuChanged()
	a.newChatIn(p)
	a.refreshSessions(p, "")
	p.git.stale = true
}

// windowTitle is the title the window shows.
func (a *app) windowTitle() string {
	if a.proj == nil {
		return "Qogo"
	}
	if a.cur != nil && a.cur.title != "" {
		return a.cur.title + " — " + filepath.Base(a.proj.root)
	}
	return filepath.Base(a.proj.root)
}

// tick runs once a frame, after the posted functions.
func (a *app) tick() {
	a.refreshGit()
	if time.Since(a.savedAt) >= saveEvery {
		a.saveState()
	}
	if t := a.windowTitle(); t != a.title {
		a.title = t
		a.host.setTitle(t)
	}
	if e := [2]bool{a.undoImages, a.redoImages}; e != a.menuEdit {
		a.menuEdit = e
		a.host.menuChanged()
	}
}

// closeAll ends what the window runs, as it closes.
func (a *app) closeAll() {
	a.closeChats()
	for _, p := range a.projects {
		closeTerminals(p)
	}
}

func sessionsRootDir() string {
	home, _ := os.UserHomeDir()
	return filepath.Join(home, ".qoder", "projects")
}
