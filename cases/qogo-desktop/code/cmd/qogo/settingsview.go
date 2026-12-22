package main

import (
	"strconv"
	"strings"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
)

// settingsForm is what the settings dialog edits as it shows: the
// numbers and names in its fields, applied as they change.
type settingsForm struct {
	open               bool
	fontSize, codeSize float64
	codeFont, cliPath  string
	appearance         int
	sendWithCmd        bool
	// found is the qodercli that the path in the field, foundFor, finds,
	// looked for in the background as it changes.
	found, foundFor string
	looked, finding bool
}

var appearances = []struct{ value, label string }{{"", "System"}, {"light", "Light"}, {"dark", "Dark"}}

// openSettings shows the settings dialog, its fields those of the
// settings now.
func (a *app) openSettings() {
	s := a.settings
	f := &a.prefs
	*f = settingsForm{open: true, fontSize: float64(s.FontSize), codeSize: float64(s.CodeFontSize),
		codeFont: s.CodeFontFamily, cliPath: s.QodercliPath, sendWithCmd: s.SendWithCmdEnter}
	for i, ap := range appearances {
		if ap.value == s.Appearance {
			f.appearance = i
		}
	}
}

// settingsDialog is the settings, applied as they change: the appearance,
// the text, the keys of the composer and the qodercli to run.
func (a *app) settingsDialog(c *ui.Context) {
	f := &a.prefs
	if !f.open {
		return
	}
	p := a.pal
	s := a.settings
	ui.DialogBase(c, &f.open, func(backdrop, panel ui.Element) {
		backdrop.Background(p.scrim)
		panel.Width(520).MaxWidthPercent(92).MaxHeightPercent(92).Radius(14).Background(p.surface).Border(1, p.border).
			Shadow(0, 24, 60, 0, p.shadow).Label("Settings").Clip()
		opening(backdrop, panel)
		ui.Row(c).Shrink(0).Padding(16, 12, 14, 20).AlignItems(ui.Center).BorderWidth(0, 0, 1, 0).BorderColor(p.border).Children(func() {
			ui.Text(c, "Settings").FontSize(15).FontWeight(650).TextColor(p.text).Grow(1)
			if a.iconButton(c, iconX, "Close", false).Clicked() {
				f.open = false
			}
		})
		ui.Scroll(c).Grow(1).Shrink(1).MinHeight(0).Padding(6, 20, 8).Children(func() {
			a.settingGroup(c, "Appearance")
			a.settingRow(c, "Theme", "Follow the system, or keep one look", func() {
				seg := ui.SegmentedBase(c, &f.appearance, len(appearances))
				seg.Track.Padding(2).Radius(8).Background(p.hover).Gap(2).Children(func() {
					for i, ap := range appearances {
						// The look chosen sits on a raised fill that slides
						// from the one chosen before.
						on := i == f.appearance
						var sg ui.Element
						marked(c.Key(i), "theme", on, p.surface, 6, func() ui.Element {
							sg = seg.Segment(i).Padding(4, 12).Radius(6).Label(ap.label)
							return sg
						})
						col := p.muted
						if on {
							col = p.text
						} else if sg.Hovered() {
							col = p.text
						}
						sg.Children(func() {
							ui.Text(c, ap.label).FontSize(12).FontWeight(500).TextColor(col).ContentTransition(ui.ContentTransition{})
						})
					}
				})
				if seg.Track.Changed() || appearances[f.appearance].value != s.Appearance {
					a.setAppearance(appearances[f.appearance].value)
				}
			})
			a.settingRow(c, "Text size", "The chat's text", func() {
				a.sizeField(c, &f.fontSize, 10, 24, "Text size", func(v float32) { s.FontSize = v })
			})
			a.settingGroup(c, "Code")
			a.settingRow(c, "Font", "In the chat, the diffs and the terminal", func() {
				in := ui.TextInput(c.Key("code-font"), &f.codeFont).Width(fieldW).Height(26).Placeholder("monospace").Label("Code font")
				if in.Changed() {
					s.CodeFontFamily = strings.TrimSpace(f.codeFont)
					if s.CodeFontFamily == "" {
						s.CodeFontFamily = "monospace"
					}
					a.settings.Changed()
				}
			})
			a.settingRow(c, "Size", "", func() {
				a.sizeField(c, &f.codeSize, 9, 24, "Code size", func(v float32) { s.CodeFontSize = v })
			})
			a.settingGroup(c, "Composer")
			hint := "Enter sends, ⇧↵ starts a new line"
			if f.sendWithCmd {
				hint = "⌘↵ sends, Enter starts a new line"
			}
			a.settingRow(c, "Send with ⌘↵", hint, func() {
				if ui.Switch(c, &f.sendWithCmd).Label("Send messages with ⌘↵").Changed() {
					s.SendWithCmdEnter = f.sendWithCmd
					a.settings.Changed()
				}
			})
			a.settingGroup(c, "Agent")
			a.findSettingsCLI()
			hint, hintCol := "Empty finds it on your shell's PATH", p.faint
			if f.looked {
				switch {
				case f.found != "" && f.foundFor == "":
					hint = "Found at " + shortenHome(f.found)
				case f.found != "":
					hint = "Runs " + shortenHome(f.found)
				case f.foundFor == "":
					hint, hintCol = "Not found on your shell's PATH", p.danger
				default:
					hint, hintCol = "Not found at this path", p.danger
				}
			}
			a.settingRowHint(c, "qodercli", hint, hintCol, func() {
				in := ui.TextInput(c.Key("cli-path"), &f.cliPath).Width(fieldW).Height(26).Placeholder("qodercli").Label("qodercli path")
				if in.Changed() {
					s.QodercliPath = strings.TrimSpace(f.cliPath)
					a.settings.Changed()
				}
			})
		})
		ui.Row(c).Shrink(0).Padding(12, 20).Gap(8).AlignItems(ui.Center).Background(p.chrome).
			BorderWidth(1, 0, 0, 0).BorderColor(p.border).Children(func() {
			b := ui.ButtonBase(c).Gap(5).AlignItems(ui.Center).Label("Open settings.json").Tooltip(shortenHome(s.Path()))
			col := p.muted
			if b.Hovered() {
				col = p.accent
			}
			b.Children(func() {
				ui.Icon(c, iconFile).FontSize(12).TextColor(col)
				ui.Text(c, "Open settings.json").FontSize(12).TextColor(col)
			})
			if b.Clicked() {
				a.settings.Flush()
				if path := s.Path(); path != "" {
					mygo.Shell.OpenPath(path)
				}
			}
			ui.Box(c).Grow(1)
			if ui.PrimaryButton(c, "Done").Clicked() {
				f.open = false
			}
		})
	})
}

// fieldW is the width of a setting's text field, the same for each so that
// their edges line up.
const fieldW = 200

// settingGroup is the title of a group of settings.
func (a *app) settingGroup(c *ui.Context, title string) {
	ui.Text(c, strings.ToUpper(title)).FontSize(10.5).FontWeight(600).LetterSpacing(0.6).TextColor(a.pal.faint).
		Padding(14, 0, 4)
}

// settingRow is a setting: its name and what it does, its control on the
// right.
func (a *app) settingRow(c *ui.Context, name, hint string, control func()) {
	a.settingRowHint(c, name, hint, a.pal.faint, control)
}

// settingRowHint is a setting whose line under its name is in col, as
// one that says what went wrong.
func (a *app) settingRowHint(c *ui.Context, name, hint string, col ui.Color, control func()) {
	p := a.pal
	ui.Row(c.Key(name)).Padding(7, 0).Gap(16).AlignItems(ui.Center).Children(func() {
		ui.Column(c).Grow(1).MinWidth(0).Gap(1).Children(func() {
			ui.Text(c, name).FontSize(13).FontWeight(500).TextColor(p.text)
			if hint != "" {
				ui.Text(c, hint).FontSize(11.5).TextColor(col).SingleLine()
			}
		})
		ui.Row(c).Shrink(0).AlignItems(ui.Center).Children(control)
	})
}

// sizeField is a size in points, with arrows a point up or down.
func (a *app) sizeField(c *ui.Context, v *float64, lo, hi float64, label string, set func(float32)) {
	p := a.pal
	ui.Row(c).Gap(6).AlignItems(ui.Center).Children(func() {
		ui.Text(c, trimFloat(*v)+" pt").FontSize(12.5).TextColor(p.text).FontFeatures("tnum").Width(44).TextAlign(ui.End)
		if ui.Stepper(c, v, lo, hi, 0.5).Label(label).Changed() {
			set(float32(*v))
			a.settings.Changed()
		}
	})
}

// trimFloat writes a size as 13 or 13.5.
func trimFloat(v float64) string { return strconv.FormatFloat(v, 'f', -1, 64) }

// setAppearance follows the system, or keeps the light or the dark look.
func (a *app) setAppearance(ap string) {
	a.settings.Appearance = ap
	a.settings.Changed()
	a.host.setAppearance(ap)
}

// findSettingsCLI looks, in the background, for the qodercli the path in
// the settings' field finds, each time the field changes.
func (a *app) findSettingsCLI() {
	f := &a.prefs
	want := strings.TrimSpace(f.cliPath)
	if f.finding || f.looked && f.foundFor == want {
		return
	}
	f.finding = true
	find := a.findCLI
	go func() {
		path := find(want)
		a.post(func() {
			f.finding, f.looked = false, true
			f.found, f.foundFor = path, want
		})
	}()
}
