package main

import (
	"os"
	"path/filepath"
	"time"

	"github.com/egoist/mygo/ui"
)

// titleBarH is the height of the sidebar's top, by the window controls,
// and of the card's header.
const titleBarH = 40

// The sidebar opens and closes as Qoder's does, and the panel more slowly.
const (
	sidebarMotion = 220 * time.Millisecond
	panelMotion   = 320 * time.Millisecond
)

var (
	easeLayout = bezier(0.2, 0.8, 0.2, 1)
	easePanel  = bezier(0.25, 0.1, 0.25, 1)
)

// view builds the window: the sidebar on the window's material, beside a
// card holding the chat's header, the chat and the panel of changes and
// terminals.
func (a *app) view(c *ui.Context) {
	a.mu.Lock()
	if !a.hasServices {
		a.services, a.hasServices = c.Services(), true
	}
	a.mu.Unlock()
	if !a.started {
		a.started = true
		a.begin()
	}
	a.drain()
	a.pal = a.applyTheme(c)
	p := a.pal
	a.winW, _ = c.Size()
	a.windowKeys(c)
	// The composer sets them again as it is built with the focus.
	a.undoImages, a.redoImages = false, false

	// Where the window has a material, the sidebar shows it, tinted.
	root := ui.Row(c).Fill().AlignItems(ui.Stretch).Background(p.chrome)
	if c.Vibrancy() {
		c.Root().Background(ui.Transparent)
		root.Background(p.shell)
	}
	if files := root.DroppedFiles(); files != nil {
		a.post(func() { a.dropFiles(files) })
	}
	over := root.FileDragOver()
	root.Children(func() {
		if a.proj == nil {
			a.sidebarShown = 0
			a.card(c, func() {
				ui.Row(c).Height(titleBarH).Shrink(0).DragWindow()
				a.welcome(c)
			})
			return
		}
		a.sidebarPane(c)
		a.card(c, func() {
			a.header(c)
			ui.Row(c).Grow(1).MinHeight(0).AlignItems(ui.Stretch).Children(func() {
				ui.Column(c.Key("main")).Grow(1).MinWidth(0).Children(func() { a.chatView(c) })
				a.panelPane(c)
			})
		})
	})
	if over {
		ui.Overlay(c, func() { a.dropHint(c) })
	}
	a.commandBarView(c)
	a.settingsDialog(c)
	a.previewDialog(c)
	for _, msg := range a.errors {
		c.AddToast(ui.Toast{ID: msg, Title: msg, Type: "error", Timeout: 7 * time.Second})
	}
	a.errors = a.errors[:0]
	for _, msg := range a.notes {
		c.Toast(msg)
	}
	a.notes = a.notes[:0]
	a.toasts(c)
	a.tick()
}

// card is the content's surface, set in from the window's edges.
func (a *app) card(c *ui.Context, body func()) {
	p := a.pal
	ui.Column(c.Key("card")).Grow(1).MinWidth(0).Margin(4).Radius(10).Border(1, p.border).Background(p.bg).
		Shadow(-4, 0, 12, -8, p.shadow).Clip().Children(body)
}

// sidebarPane is the sidebar, its width growing from nothing as it opens
// and back as it closes, its content fading and sliding with it.
func (a *app) sidebarPane(c *ui.Context) {
	s := a.settings
	target := float32(0)
	if s.SidebarOpen {
		target = 1
	}
	pane := ui.Column(c.Key("sidebar")).Shrink(0).ClipX()
	f := pane.AnimateWith("open", target, sidebarMotion, easeLayout)
	width := a.sidebarWidth(c)
	shown := width * f
	a.sidebarShown = shown
	pane.Width(shown)
	if f == 0 {
		return
	}
	pane.Children(func() {
		in := ui.Column(c).Width(width).FillHeight().Shrink(0).Opacity(min(1, shown/96))
		in.Margin(0, 0, 0, -12*(1-min(1, shown/156)))
		in.Children(func() {
			bar := c.TitleBar()
			ui.Row(c).Height(titleBarH).Shrink(0).Padding(0, 8, 0, max(bar.Left+4, 12)).AlignItems(ui.Center).
				DragWindow().Children(func() { a.windowControls(c) })
			a.sidebar(c)
		})
		if f == 1 {
			a.splitter(c, false, func(d float32) {
				w, _ := c.Size()
				s.SidebarWidth = clamp(width+d, sidebarMinW, min(420, sidebarMax(w)))
			})
		}
	})
}

// Automatic suppression preserves open-panel intent so widening restores the panel.
func (a *app) panelPane(c *ui.Context) {
	p := a.pal
	fits := a.panelFits(c)
	target := float32(0)
	if a.window.PanelOpen && fits {
		target = 1
	}
	pane := ui.Column(c.Key("panel")).Shrink(0).ClipX().Background(p.panel)
	f := pane.AnimateWith("open", target, panelMotion, easePanel)
	if !fits {
		pane.Width(0)
		return
	}
	w := a.panelWidth(c)
	pane.Width(w * f)
	if f == 0 {
		return
	}
	pane.BorderWidth(0, 0, 0, 1).BorderColor(p.border).Children(func() {
		ui.Column(c).Width(w).FillHeight().Shrink(0).Children(func() { a.panel(c) })
		if f == 1 {
			a.splitter(c, true, func(d float32) {
				a.settings.PanelWidth = clamp(a.settings.PanelWidth-d, panelMinW, a.panelMax(c))
			})
		}
	})
}

// windowControls show or hide the sidebar and go back and forth through
// the chats shown.
func (a *app) windowControls(c *ui.Context) {
	ui.Row(c).Gap(2).AlignItems(ui.Center).Shrink(0).Children(func() {
		label := "Hide Sidebar (⌘B)"
		if !a.settings.SidebarOpen {
			label = "Show Sidebar (⌘B)"
		}
		if a.iconButton(c, iconSidebar, label, false).Clicked() {
			a.toggleSidebar()
		}
		if a.iconButton(c, iconArrowLeft, "Back (⌘[)", false).Disabled(!a.canGo(-1)).Clicked() {
			a.goHistory(-1)
		}
		if a.iconButton(c, iconArrowRight, "Forward (⌘])", false).Disabled(!a.canGo(1)).Clicked() {
			a.goHistory(1)
		}
	})
}

// header is the card's top: the window controls while the sidebar is
// hidden, the chat's title and menu, and the panel's toggles.
func (a *app) header(c *ui.Context) {
	p := a.pal
	showProject, showBranch := headerMetadata(a.mainWidth(c))
	panelFits := a.panelFits(c)
	panelShown := a.window.PanelOpen && panelFits
	ui.Row(c).Height(titleBarH).Shrink(0).Padding(0, 8, 0, 12).Gap(4).AlignItems(ui.Center).
		BorderWidth(0, 0, 1, 0).BorderColor(p.hairline).DragWindow().Children(func() {
		if !a.settings.SidebarOpen {
			// The window controls sit over the card's corner.
			ui.Box(c).Width(max(c.TitleBar().Left-12, 0)).Shrink(0)
			a.windowControls(c)
			ui.Box(c).Width(4).Shrink(0)
		}
		if a.cur != nil {
			ui.Row(c).Grow(1).Shrink(1).MinWidth(0).Gap(4).AlignItems(ui.Center).Children(func() {
				a.titleMenu(c)
			})
		} else {
			ui.Box(c).Grow(1)
		}
		if showProject {
			ui.Box(c).Width(1).Height(14).Background(p.border).Shrink(0).Margin(0, 4)
			ui.Row(c).Gap(5).AlignItems(ui.Center).Shrink(0).Children(func() {
				ui.Icon(c, iconFolder).FontSize(11).TextColor(p.faint)
				ui.Text(c, filepath.Base(a.proj.root)).FontSize(12).TextColor(p.faint).SingleLine().MaxWidth(160)
				if showBranch {
					if b := a.proj.git.branch; b != "" {
						ui.Icon(c, iconBranch).FontSize(11).TextColor(p.faint).Margin(0, 0, 0, 4)
						ui.Text(c, b).FontSize(12).TextColor(p.faint).SingleLine().MaxWidth(140)
					}
				}
			})
		}
		// Asking for the panel hides the sidebar when only that makes room.
		changes := a.iconButton(c, iconDiff, "Changes (⇧⌘G)", panelShown && a.window.PanelTab != "terminal").
			Role(ui.RoleToggleButton).Checked(panelShown && a.window.PanelTab != "terminal")
		if !a.panelRoom(0) {
			changes.Disabled(true).Opacity(0.45).Tooltip("Widen the window to show Changes")
		}
		if changes.Clicked() {
			a.showPanel("changes")
		}
		terminal := a.iconButton(c, iconTerminal, "Terminal (⌃`)", panelShown && a.window.PanelTab == "terminal").
			Role(ui.RoleToggleButton).Checked(panelShown && a.window.PanelTab == "terminal")
		if !a.panelRoom(0) {
			terminal.Disabled(true).Opacity(0.45).Tooltip("Widen the window to show Terminal")
		}
		if terminal.Clicked() {
			a.showPanel("terminal")
		}
	})
}

// toasts shows the window's messages at its top right, under the card's
// header, an error's marked in red.
func (a *app) toasts(c *ui.Context) {
	p := a.pal
	ui.ToastViewportBase(c, func(viewport ui.Element, toasts []ui.Toast) {
		viewport.Padding(titleBarH+10, 14, 14).Justify(ui.Start).AlignItems(ui.End).Gap(8)
		for _, t := range toasts {
			toast := ui.ToastBase(c, t)
			toast.Root.Row().Gap(10).Padding(10, 8, 10, 12).Radius(10).MaxWidth(400).AlignItems(ui.Center).
				Background(p.surface).Border(1, p.border).Shadow(0, 8, 24, 0, p.shadow).
				Transition(toastMotion)
			toast.Root.Children(func() {
				icon, col := iconCheckCircle, p.accent
				if t.Type == "error" {
					icon, col = iconAlert, p.danger
				}
				ui.Icon(c, icon).FontSize(14).TextColor(col).Shrink(0)
				ui.Text(c, t.Title).FontSize(12.5).LineHeight(1.4).TextColor(p.text).Grow(1).Shrink(1).MinWidth(0)
				if t.Action != "" {
					toast.ActionButton().Padding(3, 8).Radius(6).Children(func() {
						ui.Text(c, t.Action).FontSize(12).FontWeight(600).TextColor(p.accent)
					})
				}
				cl := toast.CloseButton().Size(22, 22).Radius(6).Center().Label("Close").Shrink(0).Transition(hoverFade)
				switch {
				case cl.Pressed():
					cl.Background(p.pressed)
				case cl.Hovered():
					cl.Background(p.hover)
				}
				pressable(cl, 0.88)
				cl.Children(func() { ui.Icon(c, iconX).FontSize(12).TextColor(p.faint) })
			})
		}
	})
}

// toastMotion drops a toast in from above with a little spring, slightly
// smaller, and lifts it away as it goes; the others slide to make room.
var toastMotion = ui.ElementTransition{Animation: &ui.Animation{Spring: ui.SpringOptions{Duration: 360 * time.Millisecond, Bounce: 0.2}},
	Enter: &ui.Motion{Y: -10, Scale: 0.96}, Exit: &ui.Motion{Y: -6, Scale: 0.98}}

func (a *app) panelWidth(c *ui.Context) float32 {
	return clamp(a.settings.PanelWidth, panelMinW, a.panelMax(c))
}

// chatMinW is the width the chat keeps beside the panel. If the panel's
// minimum cannot fit beside it, the panel is suppressed until it can.
const (
	chatMinW  = 420
	panelMinW = 280
)

func (a *app) mainWidth(c *ui.Context) float32 {
	w, _ := c.Size()
	return max(0, w-a.sidebarShown-8)
}

func (a *app) panelFits(c *ui.Context) bool {
	return a.mainWidth(c) >= chatMinW+panelMinW
}

// panelRoom is whether the panel fits beside the chat with a sidebar of
// the given width, in the last frame's window.
func (a *app) panelRoom(sidebar float32) bool {
	return a.winW-sidebar-8 >= chatMinW+panelMinW
}

func headerMetadata(w float32) (project, branch bool) {
	return w >= 560, w >= 760
}

// panelMax is the widest the panel may be while leaving the chat its room
// beside the sidebar.
func (a *app) panelMax(c *ui.Context) float32 {
	return min(720, max(a.mainWidth(c)-chatMinW, panelMinW))
}

// sidebarWidth is the sidebar's width as set, narrowed in a narrow window
// to leave the chat its room: at most three tenths of the window.
func (a *app) sidebarWidth(c *ui.Context) float32 {
	w, _ := c.Size()
	return min(a.settings.SidebarWidth, sidebarMax(w))
}

// sidebarMax is the widest the sidebar may be in a window w wide.
func sidebarMax(w float32) float32 { return max(sidebarMinW, min(w-480, w*0.3)) }

// sidebarMinW is the narrowest the sidebar gets.
const sidebarMinW = 208

func clamp(v, lo, hi float32) float32 { return max(lo, min(v, hi)) }

// bezier is CSS's cubic-bezier(x1, y1, x2, y2) as an easing.
func bezier(x1, y1, x2, y2 float32) ui.Easing {
	at := func(a, b, u float32) float32 {
		v := 1 - u
		return 3*v*v*u*a + 3*v*u*u*b + u*u*u
	}
	return func(t float32) float32 {
		// The u whose x is t, halving the range, gives the y.
		lo, hi := float32(0), float32(1)
		for range 24 {
			u := (lo + hi) / 2
			if at(x1, x2, u) < t {
				lo = u
			} else {
				hi = u
			}
		}
		return at(y1, y2, (lo+hi)/2)
	}
}

// splitter is the handle along a pane's edge that resizes it: its left
// edge when left, else its right. drag gets how far the pointer moved.
// While the pointer is on it, a line lights up around the pointer.
func (a *app) splitter(c *ui.Context, left bool, drag func(d float32)) {
	p := a.pal
	h := ui.Box(c).Absolute().Top(0).Bottom(0).Width(8).Cursor(ui.CursorResizeEW)
	if left {
		h.Left(-4)
	} else {
		h.Right(-4)
	}
	_, y, in := h.PointerPosition()
	if h.Dragging() {
		y, in = a.splitY, true
	}
	if in {
		a.splitY = y
	}
	lit := h.Hovered() || h.Dragging()
	h.Children(func() {
		if !lit {
			return
		}
		ui.Column(c).Absolute().Left(4).Width(1).Top(y - 120).Height(240).PassThrough().Children(func() {
			ui.Box(c).Height(120).Gradient(p.accent.Alpha(0), p.accent, 180)
			ui.Box(c).Height(120).Gradient(p.accent, p.accent.Alpha(0), 180)
		})
	})
	if dx, _, held := h.Dragged(); held && dx != 0 {
		drag(dx)
		a.settings.Changed()
	}
}

// titleMenu is the chat's title, with a button opening the chat's menu.
func (a *app) titleMenu(c *ui.Context) {
	p := a.pal
	ch := a.cur
	title := ch.title
	if title == "" {
		title = "New chat"
	}
	ui.Text(c, title).FontSize(12.5).FontWeight(600).TextColor(p.text).SingleLine().Shrink(1).MinWidth(0).
		ContentTransition(ui.ContentTransition{Animation: &swap})
	b := a.iconButton(c, iconMore, "Chat Actions", false)
	b.Menu(func(m *ui.Menu) {
		for _, e := range a.entries(ch.proj) {
			if e.id == ch.id {
				a.chatMenu(c, m, sideRow{kind: sideChat, proj: ch.proj, e: e})
				return
			}
		}
	})
}

// iconButton is a small square button showing an icon, its tooltip the
// label.
func (a *app) iconButton(c *ui.Context, icon *ui.SVG, label string, on bool) ui.Element {
	p := a.pal
	b := ui.ButtonBase(c).Size(28, 28).Radius(7).Justify(ui.Center).AlignItems(ui.Center).Label(label).Tooltip(label).
		Shrink(0).Transition(hoverFade)
	col := p.muted
	if b.Pressed() {
		b.Background(p.pressed)
		col = p.text
	} else if b.Hovered() {
		b.Background(p.hover)
		col = p.text
	}
	if on {
		b.Background(p.active)
		col = p.accent
	}
	pressable(b, 0.9)
	b.Children(func() { ui.Icon(c, icon).FontSize(15).TextColor(col) })
	return b
}

// welcome is the window without a project: add one, or a recent one.
func (a *app) welcome(c *ui.Context) {
	p := a.pal
	body := ui.Scroll(c).Grow(1).MinHeight(0)
	body.Children(func() {
		ui.Column(c).MinHeight(body.Bounds().H).Center().Padding(24).Children(func() {
			ui.Column(c).Width(440).MaxWidthPercent(100).AlignItems(ui.Center).Gap(10).Children(func() {
				// Each part rises in after the one above it.
				a.duckMark(c, 96, 0).Margin(0, 0, 6)
				rise(ui.Text(c, "Welcome to Qogo").FontSize(28).FontWeight(700).TextColor(p.text), 60*time.Millisecond, 10)
				rise(ui.Text(c, "Work with the Qoder agent on a folder of code.").TextColor(p.muted), 110*time.Millisecond, 10)
				b := ui.ButtonBase(c).Height(36).Padding(0, 16).Radius(9).Gap(8).AlignItems(ui.Center).Margin(12, 0, 0).
					Background(p.fill).Label("Add Project…").Tooltip("Add Project (⌘O)").Transition(hoverFade)
				rise(b, 160*time.Millisecond, 10)
				if b.Pressed() {
					b.Background(p.fillPressed)
				} else if b.Hovered() {
					b.Background(p.fillHover).Shadow(0, 4, 14, -4, p.fill.Alpha(0.5))
				}
				pressable(b, 0.96)
				b.Children(func() {
					ui.Icon(c, iconFolderPlus).FontSize(14).TextColor(p.fillText)
					ui.Text(c, "Add Project…").FontWeight(550).TextColor(p.fillText)
					ui.Text(c, "⌘O").FontSize(11.5).TextColor(p.fillText.Alpha(0.65)).Margin(0, 0, 0, 2)
				})
				if b.Clicked() {
					a.chooseFolder()
				}
				if _, _, acct := a.cat.get(); acct.Email != "" {
					rise(ui.Row(c).Gap(6).AlignItems(ui.Center).Margin(4, 0, 0), 200*time.Millisecond, 6).Children(func() {
						ui.Box(c).Size(6, 6).Radius(3).Background(p.success)
						ui.Text(c, "Signed in to Qoder as "+acct.Email).FontSize(12).TextColor(p.faint)
					})
				}
				recent := a.settings.RecentExcept("")
				if len(recent) == 0 {
					rise(ui.Text(c, "or drop a folder on this window").FontSize(12).TextColor(p.quiet).Margin(2, 0, 0),
						220*time.Millisecond, 6)
					return
				}
				rise(ui.Column(c).AlignSelf(ui.Stretch).Margin(24, 0, 0).Gap(6), 240*time.Millisecond, 12).Children(func() {
					ui.Text(c, "Recent").FontSize(13).FontWeight(500).TextColor(p.faint).Padding(0, 4)
					ui.Column(c).Radius(10).Border(1, p.border).Background(p.surface).Padding(4).Gap(2).Children(func() {
						for _, dir := range recent {
							row := ui.ButtonBase(c.Key(dir)).Padding(7, 10).Radius(7).Gap(10).Justify(ui.Start).
								AlignItems(ui.Center).Label(dir).Transition(hoverFade)
							hover := row.Hovered()
							if hover {
								row.Background(p.hover)
							}
							row.Children(func() {
								ui.Icon(c, iconFolder).FontSize(13).TextColor(p.muted)
								ui.Text(c, filepath.Base(dir)).FontWeight(500).TextColor(p.text).Shrink(0)
								ui.Text(c, shortenHome(filepath.Dir(dir))).FontSize(12).TextColor(p.faint).SingleLine().
									Shrink(1).Grow(1)
								// An arrow under the pointer says the row opens.
								// It slides in from the left as it shows.
								f := row.Animate("arrow", b2f(hover), 160*time.Millisecond)
								ui.Icon(c, iconChevronRight).FontSize(12).TextColor(p.muted).Shrink(0).
									Opacity(f).Translate(-6*(1-f), 0)
							})
							if row.Clicked() {
								d := dir
								a.post(func() { a.openFolder(d) })
							}
						}
					})
				})
			})
		})
	})
}

// dropFiles takes files dropped on the window: a folder becomes a project,
// an image goes with the chat's draft, and another file is mentioned in
// it.
func (a *app) dropFiles(paths []string) {
	var dirs, files []string
	for _, p := range paths {
		if info, err := os.Stat(p); err == nil && info.IsDir() {
			dirs = append(dirs, p)
		} else if err == nil {
			files = append(files, p)
		}
	}
	for _, d := range dirs {
		a.openFolder(d)
	}
	ch := a.cur
	if ch == nil || len(files) == 0 {
		if ch == nil {
			for _, f := range files {
				a.openFolder(filepath.Dir(f))
			}
		}
		return
	}
	a.dropIntoDraft(ch, files)
}

// dropHint covers the window while files are dragged over it, saying
// what a drop does.
func (a *app) dropHint(c *ui.Context) {
	p := a.pal
	msg := "Drop a folder to add it as a project"
	if a.cur != nil {
		msg = "Drop images to attach them, files to mention them, or a folder to add it"
	}
	hint := ui.Column(c).Absolute().Left(8).Top(8).Right(8).Bottom(8).Center().PassThrough().Radius(14).
		Border(2, p.accentDim).BorderStyle(ui.BorderDashed).Background(p.bg.Alpha(0.85))
	// It fades in as the files come over the window, its folder bobbing
	// while they stay.
	if f := hint.Keyframes("in", []ui.Keyframe{{Value: 0}, {At: 140 * time.Millisecond, Value: 1}}); f < 1 {
		hint.Opacity(f)
	}
	hint.Children(func() {
		icon := ui.Box(c).Size(48, 48).Radius(14).Background(p.active).Center().Margin(0, 0, 10)
		bob := icon.Keyframes("bob", []ui.Keyframe{{Value: 0}, {At: 700 * time.Millisecond, Value: 1, Ease: ui.EaseInOut}},
			ui.KeyframeOptions{Repeat: ui.RepeatForever, Alternate: true})
		icon.Translate(0, -4*bob).Children(func() {
			ui.Icon(c, iconFolderPlus).FontSize(22).TextColor(p.accent)
		})
		ui.Text(c, msg).FontSize(14).FontWeight(600).TextColor(p.text)
	})
}

// chooseFolder asks for a folder to add to the projects.
func (a *app) chooseFolder() {
	a.host.openFolder(func(dir string) {
		if dir != "" {
			a.openFolder(dir)
		}
	})
}

func (a *app) toggleSidebar() {
	a.settings.SidebarOpen = !a.settings.SidebarOpen
	a.settings.Changed()
}

// showPanel shows a tab of the panel, or hides the panel when it shows
// that tab already. A panel without room beside the sidebar is not shown,
// so asking for it hides the sidebar when that makes the room.
func (a *app) showPanel(tab string) {
	w := a.window
	cur := w.PanelTab
	if cur == "" {
		cur = "changes"
	}
	room := a.panelRoom(a.sidebarShown)
	if w.PanelOpen && room && cur == tab {
		w.PanelOpen = false
		a.focusComposer = true
	} else {
		w.PanelOpen, w.PanelTab = true, tab
		if !room && a.settings.SidebarOpen && a.panelRoom(0) {
			a.toggleSidebar()
		}
		if tab == "terminal" {
			a.ensureTerminal()
		} else {
			a.gitChanged()
		}
	}
	a.settings.Changed()
}

// windowKeys are the window's own keys; the menus have the others.
func (a *app) windowKeys(c *ui.Context) {
	if a.cur != nil && a.cur.busy() && c.Shortcut(0, ui.KeyEscape) {
		a.stop(a.cur)
	}
}
