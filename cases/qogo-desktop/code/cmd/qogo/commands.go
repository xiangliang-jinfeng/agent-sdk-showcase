package main

import (
	"runtime"

	"github.com/egoist/mygo"

	"qogo/internal/settings"
)

// command is something the menus and the tests run in a window.
type command struct {
	id, label, accel string
}

var commands = []command{
	{"chat.new", "New Chat", "CmdOrCtrl+N"},
	{"chat.stop", "Stop Agent", ""},
	{"view.commandBar", "Go to Chat or Command…", "CmdOrCtrl+K"},
	{"view.search", "Search Chats…", "CmdOrCtrl+G"},
	{"nav.back", "Back", "CmdOrCtrl+["},
	{"nav.forward", "Forward", "CmdOrCtrl+]"},
	{"chat.next", "Next Chat", "Shift+CmdOrCtrl+]"},
	{"chat.prev", "Previous Chat", "Shift+CmdOrCtrl+["},
	{"file.openFolder", "Add Project…", "CmdOrCtrl+O"},
	{"file.settings", "Settings…", "CmdOrCtrl+,"},
	{"file.installCLI", "Install 'qogo' Command", ""},
	{"view.sidebar", "Toggle Sidebar", "CmdOrCtrl+B"},
	{"view.changes", "Changes", "Shift+CmdOrCtrl+G"},
	{"view.terminal", "Terminal", "Ctrl+`"},
	{"terminal.new", "New Terminal", "Ctrl+Shift+`"},
	{"view.zoomIn", "Bigger Text", "CmdOrCtrl+="},
	{"view.zoomOut", "Smaller Text", "CmdOrCtrl+-"},
	{"view.zoomReset", "Actual Size", "CmdOrCtrl+0"},
	{"view.appearance.system", "System", ""},
	{"view.appearance.light", "Light", ""},
	{"view.appearance.dark", "Dark", ""},
	{"edit.undo", "Undo", "CmdOrCtrl+Z"},
	{"edit.redo", "Redo", "Shift+CmdOrCtrl+Z"},
}

// run runs a command in the window.
func (a *app) run(id string) {
	switch id {
	case "chat.new":
		a.newChat()
	case "chat.stop":
		if a.cur != nil {
			a.stop(a.cur)
		}
	case "file.openFolder":
		a.chooseFolder()
	case "file.settings":
		a.openSettings()
	case "chat.next":
		a.stepChat(1)
	case "chat.prev":
		a.stepChat(-1)
	case "view.commandBar", "view.search":
		a.openCommandBar()
	case "nav.back":
		a.goHistory(-1)
	case "nav.forward":
		a.goHistory(1)
	case "file.installCLI":
		a.host.installCLI()
	case "view.sidebar":
		if a.proj != nil {
			a.toggleSidebar()
		}
	case "view.changes":
		if a.proj != nil {
			a.showPanel("changes")
		}
	case "view.terminal":
		if a.proj != nil {
			a.showPanel("terminal")
		}
	case "terminal.new":
		if a.proj != nil {
			a.newTerminal()
		}
	case "view.zoomIn":
		a.zoom(1)
	case "view.zoomOut":
		a.zoom(-1)
	case "view.zoomReset":
		a.zoom(0)
	case "view.appearance.system", "view.appearance.light", "view.appearance.dark":
		ap := id[len("view.appearance."):]
		if ap == "system" {
			ap = ""
		}
		a.setAppearance(ap)
	case "edit.undo", "edit.redo":
		if ch := a.cur; ch != nil {
			if redo := id == "edit.redo"; redo && ch.canRedoAttach() || !redo && ch.canUndoAttach() {
				ch.undoAttachEdit(redo)
				a.focusComposer = true
			}
		}
	}
	a.invalidate()
}

// menu is the app's menu bar as the window has it; run runs a command in
// the window it was chosen in.
func (a *app) menu(cli bool, run func(id string, win *mygo.Window)) *mygo.Menu {
	byID := map[string]command{}
	for _, cmd := range commands {
		byID[cmd.id] = cmd
	}
	item := func(id string) *mygo.MenuItem {
		cmd := byID[id]
		return &mygo.MenuItem{Label: cmd.label, Accelerator: cmd.accel, Click: func(_ *mygo.MenuItem, win *mygo.Window) {
			run(id, win)
		}}
	}
	radio := func(id string, on bool) *mygo.MenuItem {
		it := item(id)
		it.Type, it.Checked = mygo.MenuItemRadio, on
		return it
	}
	noFolder := a.proj == nil
	disabled := func(it *mygo.MenuItem) *mygo.MenuItem {
		it.Disabled = noFolder
		return it
	}
	var recent []*mygo.MenuItem
	for _, dir := range a.settings.RecentExcept("") {
		d := dir
		recent = append(recent, &mygo.MenuItem{Label: shortenHome(d), Click: func(_ *mygo.MenuItem, win *mygo.Window) {
			run(recentCommand+d, win)
		}})
	}
	if len(recent) > 0 {
		recent = append(recent, mygo.Separator())
	}
	recent = append(recent, &mygo.MenuItem{Label: "Clear Recent", Disabled: len(a.settings.Recent) == 0,
		Click: func(_ *mygo.MenuItem, win *mygo.Window) { run(clearRecentCommand, win) }})
	file := []*mygo.MenuItem{
		disabled(item("chat.new")), mygo.Separator(),
		item("file.openFolder"),
		{Label: "Open Recent", Submenu: recent}, mygo.Separator(),
		item("file.settings"),
	}
	if cli {
		file = append(file, mygo.Separator(), item("file.installCLI"))
	}
	file = append(file, mygo.Separator(), &mygo.MenuItem{Role: mygo.RoleClose})
	// Undo and Redo go to the text, but to the images of the draft while
	// the composer has changes to them to take back: its own items then,
	// as the menu takes the keys before the composer sees them.
	undo, redo := &mygo.MenuItem{Role: mygo.RoleUndo}, &mygo.MenuItem{Role: mygo.RoleRedo}
	if a.undoImages {
		undo = item("edit.undo")
	}
	if a.redoImages {
		redo = item("edit.redo")
	}
	ap := a.settings.Appearance
	menus := []*mygo.MenuItem{
		{Role: mygo.RoleAppMenu},
		{Label: "File", Submenu: file},
		{Label: "Edit", Submenu: []*mygo.MenuItem{
			undo, redo, mygo.Separator(),
			{Role: mygo.RoleCut}, {Role: mygo.RoleCopy}, {Role: mygo.RolePaste}, {Role: mygo.RoleSelectAll},
		}},
		{Label: "View", Submenu: []*mygo.MenuItem{
			item("view.commandBar"), item("view.search"), mygo.Separator(),
			disabled(item("nav.back")), disabled(item("nav.forward")), disabled(item("chat.next")), disabled(item("chat.prev")), mygo.Separator(),
			disabled(item("view.sidebar")), disabled(item("view.changes")), disabled(item("view.terminal")),
			disabled(item("terminal.new")), mygo.Separator(),
			{Label: "Appearance", Submenu: []*mygo.MenuItem{
				radio("view.appearance.system", ap == ""), radio("view.appearance.light", ap == "light"),
				radio("view.appearance.dark", ap == "dark"),
			}},
			mygo.Separator(), item("view.zoomReset"), item("view.zoomIn"), item("view.zoomOut"),
			mygo.Separator(), {Role: mygo.RoleToggleFullScreen},
		}},
		{Role: mygo.RoleWindowMenu},
	}
	if runtime.GOOS != "darwin" {
		menus = menus[1:]
	}
	return mygo.NewMenu(menus)
}

const (
	recentCommand      = "recent:"
	clearRecentCommand = "recent.clear"
)

// zoom makes the chat's text and code a point bigger, or smaller, with
// step -1, or as they first were, with 0.
func (a *app) zoom(step float32) {
	s := a.settings
	def := settings.Default()
	if step == 0 {
		s.FontSize, s.CodeFontSize = def.FontSize, def.CodeFontSize
	} else {
		s.FontSize = clamp(s.FontSize+step, 10, 24)
		s.CodeFontSize = clamp(s.CodeFontSize+step, 9, 24)
	}
	// The settings, if open, show the sizes as they are.
	a.prefs.fontSize, a.prefs.codeSize = float64(s.FontSize), float64(s.CodeFontSize)
	s.Changed()
	a.invalidate()
}
