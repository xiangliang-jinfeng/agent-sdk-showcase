// Qogo is a desktop app to work with the Qoder agent on a folder of
// code: its chats, the folder's changes and a terminal, drawn by MyGo's
// native UI. The agent is qodercli, driven through its stream-json
// protocol.
package main

import (
	"errors"
	"log"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"

	"qogo/internal/agent"
	"qogo/internal/cli"
	"qogo/internal/settings"
)

// desktop is the host of the window.
type desktop struct {
	q   *qogo
	a   *app
	win *mygo.Window
}

// qogo is the app: its window, nil while closed, which holds every
// project.
type qogo struct {
	s       *settings.Settings
	cat     *catalog
	win     *desktop
	ready   bool
	pending []string
	// confirmed is set once the user chose to quit though turns ran, and
	// quitting once the app quits, the window then closing for good.
	confirmed bool
	quitting  bool
}

func (h *desktop) openFolder(done func(string)) {
	go func() {
		paths, err := mygo.Dialog.Open(mygo.OpenDialogOptions{
			Parent: h.win, Title: "Open Folder", ButtonLabel: "Open", Directory: true, CreateDirectories: true,
		})
		if err == nil && len(paths) > 0 {
			h.a.post(func() { done(paths[0]) })
		}
	}()
}

func (h *desktop) openImages(done func([]string)) {
	go func() {
		paths, err := mygo.Dialog.Open(mygo.OpenDialogOptions{
			Parent: h.win, Title: "Attach Images", ButtonLabel: "Attach", Multiple: true,
			Filters: []mygo.FileFilter{{Name: "Images", Extensions: []string{"png", "jpg", "jpeg", "gif", "webp"}}},
		})
		if err == nil && len(paths) > 0 {
			h.a.post(func() { done(paths) })
		}
	}()
}

func (h *desktop) clipboardImage() []byte { return mygo.Clipboard.ReadImage() }

func (h *desktop) clipboardFiles() []string {
	paths, _ := mygo.Clipboard.ReadFiles()
	return paths
}

func (h *desktop) copyImage(png []byte) error { return mygo.Clipboard.WriteImage(png) }

func (h *desktop) setTitle(title string) { h.win.SetTitle(title) }
func (h *desktop) menuChanged()          { h.q.refreshMenu() }

func (h *desktop) setAppearance(ap string) {
	mygo.Theme.SetSource(themeSource(ap))
	h.q.refreshMenu()
}
func (h *desktop) reveal(path string) { mygo.Shell.ShowItemInFolder(path) }

func (h *desktop) installCLI() {
	go func() {
		home, _ := os.UserHomeDir()
		p, err := cli.Install(cli.Dirs(home, filepath.SplitList(agent.ShellPath())), appBundle())
		switch {
		case errors.Is(err, cli.ErrCanceled):
		case err != nil:
			h.tell(mygo.MessageWarning, "The 'qogo' command could not be installed.", err.Error())
		default:
			h.tell(mygo.MessageInfo, "The 'qogo' command is installed in "+shortenHome(filepath.Dir(p))+".",
				"In a terminal, qogo . opens the folder you are in.")
		}
	}()
}

func (h *desktop) tell(kind mygo.MessageType, message, detail string) {
	mygo.Dialog.Message(mygo.MessageOptions{Parent: h.win, Type: kind, Message: message, Detail: detail})
}

func (h *desktop) show() {
	if !h.win.IsVisible() {
		h.win.Show()
	}
	if h.win.IsMinimized() {
		h.win.Restore()
	}
	h.win.Focus()
}

// do runs fn on the window's app before its next frame.
func (h *desktop) do(fn func()) {
	h.a.post(fn)
	h.win.Invalidate()
}

func settingsPath() string {
	dir, err := mygo.App.Path(mygo.PathUserData)
	if err != nil {
		return ""
	}
	return filepath.Join(dir, "settings.json")
}

func main() {
	mygo.App.SetName("Qogo")
	// QOGO_DATA_DIR keeps the settings elsewhere, as scripts/dev.sh does.
	if dir := os.Getenv("QOGO_DATA_DIR"); dir != "" {
		mygo.App.SetPath(mygo.PathUserData, dir)
	}
	if os.Getenv("QOGO_SNAPSHOT") == "" && !mygo.App.RequestSingleInstanceLock() {
		return
	}
	q := &qogo{cat: &catalog{}}
	mygo.App.OnSecondInstance(func(args []string, wd string) {
		if paths := argPaths(args, wd); len(paths) > 0 {
			q.open(paths)
		} else {
			q.window().show()
		}
	})
	mygo.App.OnOpenFile(func(path string) {
		if !q.ready {
			q.pending = append(q.pending, path)
			return
		}
		q.open([]string{path})
	})
	mygo.App.OnBeforeQuit(func(e *mygo.QuitEvent) {
		if q.win != nil && !q.confirmed {
			if n := q.win.a.working(); n > 0 {
				e.PreventDefault()
				go q.confirmQuit(n)
				return
			}
		}
		q.quitting = true
	})
	mygo.App.OnQuit(func() {
		if q.win != nil {
			q.win.a.shutdown()
		}
		q.s.Flush()
	})
	if runtime.GOOS == "darwin" {
		// Closing the window keeps the app, as a Mac app does; the Dock's
		// icon or File → Add Project opens it again.
		mygo.App.OnWindowAllClosed(func() {})
		mygo.App.OnActivate(func(visible bool) {
			if !visible && q.ready {
				q.window().show()
			}
		})
	}
	mygo.App.WhenReady(func() {
		q.s = settings.Load(settingsPath())
		if path := settingsPath(); path != "" {
			q.cat = loadCatalog(filepath.Join(filepath.Dir(path), "catalog.json"))
		}
		mygo.Theme.SetSource(themeSource(q.s.Appearance))
		if runtime.GOOS == "darwin" {
			followDockDuck()
		}
		if stop, err := q.s.Watch(func(p settings.Prefs) { mygo.RunOnMain(func() { q.reload(p) }) }); err == nil {
			mygo.App.OnQuit(stop)
		}
		// The login shell's PATH, which finding qodercli and running it
		// need, is read once in the background.
		go agent.ShellPath()
		wd, _ := os.Getwd()
		q.ready = true
		q.window()
		q.open(append(q.pending, argPaths(os.Args[1:], wd)...))
		q.pending = nil
		q.setMenu(q.win.a)
		if out := os.Getenv("QOGO_SNAPSHOT"); out != "" {
			// For checking the real window: QOGO_SNAPSHOT_SEND sends a
			// message once the chat shows, and QOGO_SNAPSHOT_WAIT is how
			// long to wait before the capture.
			win, a := q.win.win, q.win.a
			wait := 3 * time.Second
			if d, err := time.ParseDuration(os.Getenv("QOGO_SNAPSHOT_WAIT")); err == nil {
				wait = d
			}
			go func() {
				if msg := os.Getenv("QOGO_SNAPSHOT_SEND"); msg != "" {
					time.Sleep(1500 * time.Millisecond)
					a.post(func() {
						if a.cur != nil {
							a.send(a.cur, msg)
						}
					})
				}
				time.Sleep(wait)
				if png, err := win.CapturePage(); err == nil {
					os.WriteFile(out, png, 0o644)
				}
				mygo.App.Quit()
			}()
		}
	})
	if err := mygo.App.Run(); err != nil {
		log.Fatal(err)
	}
}

// argPaths are the folders of a command line, absolute.
func argPaths(args []string, wd string) []string {
	var paths []string
	for _, arg := range args {
		if arg == "" || strings.HasPrefix(arg, "-") {
			continue
		}
		if !filepath.IsAbs(arg) {
			arg = filepath.Join(wd, arg)
		}
		paths = append(paths, arg)
	}
	return paths
}

// folders are the folders of paths, a file standing for its folder.
func folders(paths []string) []string {
	var out []string
	for _, p := range paths {
		info, err := os.Stat(p)
		if err != nil {
			continue
		}
		p = filepath.Clean(p)
		if !info.IsDir() {
			p = filepath.Dir(p)
		}
		if !slices.Contains(out, p) {
			out = append(out, p)
		}
	}
	return out
}

// open adds the folders of paths to the projects, showing the last.
func (q *qogo) open(paths []string) {
	for _, dir := range folders(paths) {
		q.openFolder(dir)
	}
}

// openFolder adds dir to the projects, or shows it, in the window,
// opening the window when closed.
func (q *qogo) openFolder(dir string) {
	w := q.window()
	a := w.a
	// Posted, it runs after the window restored its projects.
	w.do(func() { a.openFolder(dir) })
	w.show()
}

func (q *qogo) reload(p settings.Prefs) {
	old := q.s.SetPrefs(p)
	if p.Appearance != old.Appearance {
		mygo.Theme.SetSource(themeSource(p.Appearance))
	}
	if q.win != nil {
		q.win.a.invalidate()
	}
	q.refreshMenu()
}

func (q *qogo) refreshMenu() {
	if !q.ready || q.win == nil {
		return
	}
	w := q.win
	w.do(func() { q.setMenu(w.a) })
}

func (q *qogo) setMenu(a *app) {
	mygo.App.SetMenu(a.menu(runtime.GOOS == "darwin" && mygo.App.IsPackaged(), q.run))
}

// run runs a command of the menu in the window, opening it when closed.
func (q *qogo) run(id string, _ *mygo.Window) {
	switch {
	case strings.HasPrefix(id, recentCommand):
		q.openFolder(strings.TrimPrefix(id, recentCommand))
		return
	case id == clearRecentCommand:
		q.s.ClearRecent()
		q.refreshMenu()
		return
	}
	h := q.window()
	a := h.a
	h.do(func() { a.run(id) })
	h.show()
}

// confirmQuit asks whether to quit though n chats run a turn, and quits
// when so.
func (q *qogo) confirmQuit(n int) {
	var parent *mygo.Window
	if q.win != nil && q.win.win.IsVisible() {
		parent = q.win.win
	}
	r, err := mygo.Dialog.Message(mygo.MessageOptions{Parent: parent, Type: mygo.MessageWarning,
		Message: "Quit Qogo while the agent works?",
		Detail:  "A turn runs or waits for you in " + plural(n, "chat") + ". Quitting cuts it off; its chat keeps what was done so far.",
		Buttons: []string{"Quit", "Cancel"}, CancelButton: 1})
	if err != nil || r.Button != 0 {
		return
	}
	mygo.RunOnMain(func() {
		q.confirmed = true
		mygo.App.Quit()
	})
}

// window returns the window, opening it when closed.
func (q *qogo) window() *desktop {
	if q.win != nil {
		return q.win
	}
	h := &desktop{q: q}
	a := newApp(h, q.s, q.cat)
	h.a = a
	win := mygo.NewWindow(mygo.WindowOptions{
		Title: "Qogo", Width: 1280, Height: 840, MinWidth: 720, MinHeight: 480,
		StateKey:             "main",
		TitleBarStyle:        mygo.TitleBarHidden,
		TrafficLightPosition: &mygo.Point{X: 16, Y: 14},
		Vibrancy:             mygo.VibrancySidebar,
		BackgroundColor:      windowBackground(mygo.Theme.IsDark()),
		Content:              ui.View(a.view),
	})
	h.win = win
	q.win = h
	win.OnFocus(func() {
		a.post(a.gitChanged)
		q.refreshMenu()
	})
	// Closing the window hides it on a Mac, where the app stays, its chats
	// and terminals running for it to show again; elsewhere it quits.
	win.OnClose(func(e *mygo.CloseEvent) {
		if q.quitting {
			return
		}
		e.PreventDefault()
		if runtime.GOOS != "darwin" {
			mygo.App.Quit()
			return
		}
		a.saveState()
		q.s.Flush()
		win.Hide()
	})
	win.OnClosed(func() {
		a.shutdown()
		if q.win == h {
			q.win = nil
		}
		q.s.Flush()
	})
	return h
}

// windowBackground is the window's color before its first frame, its
// frame's, for it not to flash another as it opens.
func windowBackground(dark bool) string {
	if dark {
		return "#1c1b19"
	}
	return "#f3f3f2"
}

// appBundle is the .app the executable is in, "" for none.
func appBundle() string {
	exe, err := os.Executable()
	if err != nil {
		return ""
	}
	if exe, err = filepath.EvalSymlinks(exe); err != nil {
		return ""
	}
	if app, _, ok := strings.Cut(exe, ".app/Contents/MacOS/"); ok {
		return app + ".app"
	}
	return ""
}
