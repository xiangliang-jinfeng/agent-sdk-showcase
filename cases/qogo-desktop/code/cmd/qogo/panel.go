package main

import (
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/egoist/mygo/plugins/terminal"
	"github.com/egoist/mygo/ui"
)

// panel is the right of the window: the changes of the project shown,
// or its terminals.
func (a *app) panel(c *ui.Context) {
	p := a.pal
	proj := a.proj
	tab := a.window.PanelTab
	if tab == "" {
		tab = "changes"
	}
	ui.Row(c).Height(36).Padding(0, 6, 0, 8).Gap(2).AlignItems(ui.Center).BorderWidth(0, 0, 1, 0).BorderColor(p.border).Children(func() {
		tabButton := func(id, label string, count int) {
			on := tab == id
			// The tab shown is marked by a fill that slides between the tabs.
			var b ui.Element
			marked(c.Key(id), "panel-tab", on, p.active, 6, func() ui.Element {
				b = ui.ButtonBase(c).Height(28).Padding(0, 10).Radius(6).Gap(6).AlignItems(ui.Center).
					Label(label).Role(ui.RoleTab).Checked(on).Transition(hoverFade)
				return b
			})
			if !on && b.Hovered() {
				b.Background(p.hover)
			}
			pressable(b, 0.96)
			b.Children(func() {
				col := p.muted
				if on {
					col = p.text
				}
				ui.Text(c, label).FontSize(12.5).FontWeight(500).TextColor(col)
				if count > 0 {
					ui.Box(c).MinWidth(18).Height(18).Padding(0, 4).Radius(5).Background(p.fill2).Center().Children(func() {
						ui.Text(c, fmt.Sprint(count)).FontSize(10.5).TextColor(p.functional).FontFeatures("tnum").
							ContentTransition(ui.ContentTransition{Numeric: true})
					})
				}
			})
			if b.Clicked() && !on {
				a.window.PanelTab = id
				if id == "terminal" {
					a.ensureTerminal()
				} else {
					proj.git.stale = true
				}
				a.settings.Changed()
			}
		}
		n := 0
		if proj.git.status != nil {
			n = len(proj.git.status.Entries)
		}
		ui.Row(c).Gap(2).Role(ui.RoleTabList).Label("Panel views").Children(func() {
			tabButton("changes", "Changes", n)
			tabButton("terminal", "Terminal", 0)
		})
		ui.Box(c).Grow(1)
		if tab == "changes" {
			if a.iconButton(c, iconRefresh, "Refresh", false).Clicked() {
				proj.git.stale = true
			}
		} else {
			if a.iconButton(c, iconPlus, "New Terminal", false).Clicked() {
				a.newTerminal()
			}
		}
		if a.iconButton(c, iconX, "Hide Panel", false).Clicked() {
			a.window.PanelOpen = false
			a.settings.Changed()
		}
	})
	if tab == "terminal" {
		a.terminalsView(c)
	} else {
		a.changesView(c)
	}
}

// termSession is a terminal of the panel.
type termSession struct {
	id    int
	term  *terminal.Terminal
	title string
	view  ui.Handle
}

var termSeq int

func termTheme(p *palette) *terminal.Theme {
	return &terminal.Theme{Foreground: p.text, Background: p.panel, Cursor: p.accent, Selection: p.selection, Palette: p.ansi}
}

func (a *app) termFont() terminal.Font {
	s := a.settings
	return terminal.Font{Family: s.CodeFontFamily, Size: s.CodeFontSize}
}

// ensureTerminal starts a terminal when the project shown has none: as
// many as it had open at the last launch the first time.
func (a *app) ensureTerminal() {
	p := a.proj
	if p == nil || len(p.terms) > 0 {
		return
	}
	n := 1
	if !p.termsRestored {
		n = max(1, p.st.Terminals)
	}
	for range n {
		a.newTerminal()
	}
}

// newTerminal starts a terminal in the project shown and shows it: the
// login shell, or command with the environment of the agent.
func (a *app) newTerminal(command ...string) {
	proj := a.proj
	if proj == nil {
		return
	}
	dir := proj.root
	termSeq++
	s := &termSession{id: termSeq, title: shellName()}
	var env []string
	if len(command) > 0 {
		s.title, env = filepath.Base(command[0]), a.env()
	}
	term, err := terminal.New(terminal.Options{
		Command:   command,
		Env:       env,
		Dir:       dir,
		Font:      a.termFont(),
		Theme:     termTheme(lightPal),
		DarkTheme: termTheme(darkPal),
		Cursor:    terminal.CursorBar,
		OnTitle:   func(title string) { a.post(func() { s.title = title }) },
		OnExit:    func(int) { a.post(func() { removeTerminal(proj, s) }) },
	})
	if err != nil {
		a.fail("Could not start a terminal: %v", err)
		return
	}
	s.term = term
	proj.termsRestored = true
	proj.terms = append(proj.terms, s)
	proj.termShow = s
	a.window.PanelOpen, a.window.PanelTab = true, "terminal"
	a.settings.Changed()
	s.view.Focus()
}

// signIn runs qodercli's login in a terminal of the project shown.
func (a *app) signIn() {
	override, find := a.settings.QodercliPath, a.findCLI
	go func() {
		path := find(override)
		a.post(func() {
			if path == "" {
				a.fail("qodercli was not found: install it from qoder.com/cli, or choose where it is in Settings")
				return
			}
			a.newTerminal(path, "login")
		})
	}()
}

func shellName() string {
	if sh := os.Getenv("SHELL"); sh != "" {
		return filepath.Base(sh)
	}
	return "shell"
}

// removeTerminal drops a terminal of p whose shell ended, or that was
// closed.
func removeTerminal(p *project, s *termSession) {
	i := slices.Index(p.terms, s)
	if i < 0 {
		return
	}
	s.term.Close()
	p.terms = slices.Delete(p.terms, i, i+1)
	if p.termShow == s {
		p.termShow = nil
		if len(p.terms) > 0 {
			p.termShow = p.terms[min(i, len(p.terms)-1)]
		}
	}
}

// closeTerminals hangs up every terminal of p.
func closeTerminals(p *project) {
	for _, s := range p.terms {
		s.term.Close()
	}
	p.terms, p.termShow = nil, nil
}

// terminalsView shows the terminals of the project shown: their chips,
// and the one chosen.
func (a *app) terminalsView(c *ui.Context) {
	p := a.pal
	proj := a.proj
	if len(proj.terms) > 1 {
		ui.ScrollHorizontal(c).Shrink(0).Padding(4, 8).Children(func() {
			ui.Row(c).Gap(4).Role(ui.RoleTabList).Label("Terminals").Children(func() {
				for i, s := range proj.terms {
					on := s == proj.termShow
					tab := ui.Row(c.Key(s.id)).MinHeight(28).Radius(6).AlignItems(ui.Center).Padding(0, 3, 0, 0).
						Transition(hoverFade)
					hover := tab.Hovered()
					col := p.muted
					if on {
						col = p.text
						tab.Background(p.active)
					} else if hover {
						tab.Background(p.hover)
					}
					tab.Children(func() {
						chip := ui.ButtonBase(c).MinHeight(28).Padding(4, 4, 4, 8).AlignItems(ui.Center).
							Label(s.title).Role(ui.RoleTab).Checked(on)
						chip.Children(func() {
							ui.Text(c, fmt.Sprintf("%d: %s", i+1, strings.TrimSpace(s.title))).FontSize(12).TextColor(col).SingleLine().MaxWidth(160)
						})
						if chip.Clicked() {
							proj.termShow = s
							s.view.Focus()
						}
						chip.ContextMenu(func(m *ui.Menu) {
							if m.Item("Kill Terminal").Chosen() {
								a.post(func() { removeTerminal(proj, s) })
							}
						})
						// Its close button, there while it shows or the
						// pointer is over it.
						x := ui.ButtonBase(c).Size(18, 18).Radius(5).Center().Label("Close Terminal").
							Tooltip("Close Terminal").Shrink(0).Transition(hoverFade)
						xcol := p.faint
						if x.Hovered() {
							x.Background(p.hover)
							xcol = p.text
						}
						if !on && !hover {
							x.Opacity(0)
						}
						x.Children(func() { ui.Icon(c, iconX).FontSize(11).TextColor(xcol) })
						if x.Clicked() {
							a.post(func() { removeTerminal(proj, s) })
						}
					})
				}
			})
		})
	}
	s := proj.termShow
	if s == nil {
		ui.Column(c).Grow(1).Center().Padding(24).Gap(6).Children(func() {
			ui.Box(c).Size(40, 40).Radius(12).Background(p.hover).Center().Margin(0, 0, 6).Children(func() {
				ui.Icon(c, iconTerminal).FontSize(18).TextColor(p.muted)
			})
			ui.Text(c, "No terminal").FontSize(13.5).FontWeight(600).TextColor(p.text)
			ui.Text(c, "A shell in "+filepath.Base(proj.root)+".").FontSize(12.5).TextColor(p.muted)
			if ui.Button(c, "New Terminal").Margin(8, 0, 0).Clicked() {
				a.newTerminal()
			}
		})
		return
	}
	ui.Box(c).Grow(1).Padding(4, 4, 4, 10).Children(func() {
		terminal.View(c.Key(fmt.Sprint("term", s.id)), s.term).Fill().Bind(&s.view)
	})
}
