package main

import (
	"fmt"
	"maps"
	"path/filepath"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/egoist/mygo/ui"

	"qogo/internal/agent"
)

// composerArea is what is below the transcript: the agent's questions,
// the messages queued, and the composer.
func (a *app) composerArea(c *ui.Context, ch *chat) {
	for _, perm := range ch.perms {
		a.permissionCard(c.Key("perm:"+perm.RequestID), ch, perm)
	}
	if tasks := openTasks(ch); len(tasks) > 0 || len(ch.queue) > 0 {
		a.queueTray(c, ch, tasks)
	}
	a.composer(c, ch)
}

// queueTray is a tray tucked under the top of the composer, as Qoder's
// ChatQueue: the agent's tasks while some are left, over the messages
// queued, a line each.
func (a *app) queueTray(c *ui.Context, ch *chat, tasks []task) {
	p := a.pal
	ui.Column(c).Margin(0, 16, -24).Radius(24, 24, 0, 0).Border(1, p.border).Background(p.base).Clip().
		Padding(2, 0, 16).Transition(cardMotion).Children(func() {
		if len(tasks) > 0 {
			ui.Column(c.Key("tasks")).Children(func() { a.tasksView(c, ch, tasks) })
			if len(ch.queue) > 0 {
				ui.Box(c).Height(1).Background(p.border).Margin(0, 0, 2)
			}
		}
		if len(ch.queue) == 0 {
			return
		}
		ui.Scroll(c.Key("queue")).MaxHeight(220).Children(func() {
			for i, q := range ch.queue {
				a.queuedRow(c.Key(fmt.Sprint("queued:", i)), ch, i, q)
			}
		})
	})
}

// queuedRow is a message waiting for the agent: its first line, and, as
// the pointer is over it, buttons to take it back to the composer or to
// drop it.
func (a *app) queuedRow(c *ui.Context, ch *chat, i int, q outgoing) {
	text := q.text
	p := a.pal
	row := ui.Row(c).MinHeight(36).Padding(6, 8, 6, 12).Gap(6).AlignItems(ui.Center).Transition(hoverFade)
	hover := row.Hovered()
	if hover {
		row.Background(p.hover)
	}
	row.Children(func() {
		ui.Icon(c, iconReturn).FontSize(14).TextColor(p.quiet).Shrink(0)
		if n := len(q.attach); n > 0 {
			ui.Row(c).Gap(3).AlignItems(ui.Center).Shrink(0).Tooltip(plural(n, "image")).Children(func() {
				ui.Icon(c, iconImage).FontSize(13).TextColor(p.faint)
				if n > 1 {
					ui.Text(c, fmt.Sprint(n)).FontSize(11).TextColor(p.faint)
				}
			})
		}
		ui.Text(c, oneLine(text)).FontSize(a.px(13)).LineHeight(20.0 / 13).TextColor(p.text).SingleLine().Grow(1).
			Shrink(1).MinWidth(0)
		ui.Text(c, "Queued").FontSize(11).TextColor(p.faint).Shrink(0).Margin(0, 4, 0, 0)
		if a.queueAction(c.Key("edit"), iconPencil, "Edit", p.text, hover).Clicked() {
			ch.queue = slices.Delete(slices.Clone(ch.queue), i, i+1)
			if strings.TrimSpace(ch.draft) != "" {
				text += "\n\n" + ch.draft
			}
			ch.draft = text
			ch.attach = append(slices.Clone(q.attach), ch.attach...)
			ch.forgetAttachEdits()
			ch.caretEnd = true
			a.focusComposer = true
		}
		if a.queueAction(c.Key("remove"), iconTrash, "Remove from queue", p.danger, hover).Clicked() {
			ch.queue = slices.Delete(slices.Clone(ch.queue), i, i+1)
		}
	})
}

// queueAction is a small ghost button of a queued message's, faint until
// the pointer is over its row, and colored hot as it is over the button.
func (a *app) queueAction(c *ui.Context, icon *ui.SVG, label string, hot ui.Color, rowHover bool) ui.Element {
	p := a.pal
	b := ui.ButtonBase(c).Size(24, 24).Radius(6).Center().Label(label).Tooltip(label).Shrink(0).Transition(hoverFade)
	col := p.quiet
	if rowHover {
		col = p.functional
	}
	if b.Hovered() {
		b.Background(p.fill3)
		col = hot
	}
	pressable(b, 0.88)
	b.Children(func() { ui.Icon(c, icon).FontSize(14).TextColor(col) })
	return b
}

// cardMotion brings a card over the composer up into view, and takes it
// down out of it.
var cardMotion = ui.ElementTransition{Duration: 180 * time.Millisecond, Position: true,
	Enter: &ui.Motion{Y: 10}, Exit: &ui.Motion{Y: 6, Collapse: true}}

// composer is the box where the user writes to the agent, as Qoder's: the
// text over a toolbar under a dashed rule, with the permission mode at its
// left, the model at its right beside the button that sends or stops.
func (a *app) composer(c *ui.Context, ch *chat) {
	p := a.pal
	box := ui.Column(c).Radius(20).Border(1, p.border).Background(p.base).MinHeight(120).Transition(hoverFade)
	if box.FocusWithin() {
		box.Border(1, p.borderStrong).Shadow(0, 4, 14, -4, p.shadow.Alpha(0.5))
	} else {
		box.Shadow(0, 1, 3, 0, p.shadow.Alpha(0.3))
	}
	matches := a.slashMatches(ch)
	caret := ch.completeSlash()
	if at := ch.completeMention(); at >= 0 {
		caret = at
	}
	if caret >= 0 {
		matches = nil
	}
	box.Children(func() {
		hint := "Ask the agent to build, fix or explain something…"
		if ch.busy() {
			hint = "Queue a message for when the agent is done…"
		}
		if len(ch.attach) > 0 {
			a.attachStrip(c, ch)
		}
		// Qoder's placeholder is its quaternary text, quieter than the
		// muted text the theme gives placeholders.
		t := c.Theme()
		quiet := *t
		quiet.TextMuted = p.quiet
		c.SetTheme(&quiet)
		in := ui.TextAreaBase(c.Key("composer:"+ch.id), &ch.draft).Lines(2, 10).Placeholder(hint).
			FontSize(14).LineHeight(24.0/14).Padding(12, 16).Grow(1).Label("Message")
		c.SetTheme(t)
		// Files and an image pasted go with the message, before the text.
		in.OnPaste(func(string) bool { return a.pasteClipboard(ch) })
		// Undo and Redo take back and make again the changes to the images
		// while nothing is written since; the menu bar has them so too.
		if ch.draft != ch.editedDraft {
			ch.forgetAttachEdits()
		}
		focused := in.Focused()
		a.undoImages, a.redoImages = focused && ch.canUndoAttach(), focused && ch.canRedoAttach()
		if a.focusComposer {
			a.focusComposer = false
			in.Focus()
		}
		if ch.caretEnd {
			ch.caretEnd = false
			caret = utf8.RuneCountInString(ch.draft)
		}
		if caret >= 0 {
			in.SetTextSelection(caret, caret)
		}
		if in.Changed() {
			ch.slash.sel, ch.mention.sel = 0, 0
		}
		var files []string
		if s, e := in.TextSelection(); s == e && caret < 0 && len(matches) == 0 {
			files = a.mentionMatches(ch, s)
		}
		// Enter sends (⌘↵ with SendWithCmdEnter), taken before the text area
		// would start a new line with it; while an input method composes,
		// Enter is the method's.
		composing := in.Composing()
		cmdEnter := a.settings.SendWithCmdEnter
		in.HandleInput(func(ev ui.InputEvent) bool {
			if !composing && (ch.slashKey(ev, matches) || ch.mentionKey(ev, files) || ch.undoKey(ev)) {
				return true
			}
			if ev.Kind != ui.InputKeyDown || ev.Key != ui.KeyEnter || composing {
				return false
			}
			want := ui.Modifiers(0)
			if cmdEnter {
				want = ui.Cmd
			}
			if ev.Mods != want {
				return false
			}
			ch.sendNow = true
			return true
		})
		send := ch.sendNow
		ch.sendNow = false
		if in.Shortcut(0, ui.KeyEscape) {
			switch {
			case len(matches) > 0:
				ch.slash.closed = ch.draft
				matches = nil
			case len(files) > 0:
				ch.mention.closed = ch.draft
				files = nil
			case ch.busy():
				a.stop(ch)
			}
		}
		ui.Row(c).MinHeight(44).Padding(0, 6, 8).Gap(4).AlignItems(ui.Center).
			BorderWidth(1, 0, 0, 0).BorderStyle(ui.BorderDashed).BorderColor(p.border.Alpha(0.6)).Children(func() {
			a.addMenu(c, ch)
			a.modeMenu(c, ch)
			ui.Box(c).Grow(1)
			a.modelMenu(c, ch)
			if a.sendButton(c, ch) {
				send = true
			}
		})
		ch.menuShown = len(matches) > 0 || len(files) > 0
		switch {
		case len(matches) > 0:
			a.slashView(c, ch, matches, box.Bounds().H)
		case len(files) > 0:
			a.mentionView(c, ch, files, box.Bounds().H)
		}
		if send && (strings.TrimSpace(ch.draft) != "" || len(ch.attach) > 0) {
			text, attach := ch.draft, ch.attach
			ch.draft, ch.attach = "", nil
			ch.forgetAttachEdits()
			a.send(ch, text, attach...)
		}
	})
}

// sendButton is the composer's round button: it sends the draft, or, while
// the agent works with nothing written, stops it. It reports a click that
// sends.
func (a *app) sendButton(c *ui.Context, ch *chat) bool {
	p := a.pal
	empty := strings.TrimSpace(ch.draft) == "" && len(ch.attach) == 0
	stop := ch.busy() && empty
	label, tip, icon := "Send", "Send  ↵", iconArrowUp
	if a.settings.SendWithCmdEnter {
		tip = "Send  ⌘↵"
	}
	if ch.busy() {
		tip = "Queue  ↵"
		if a.settings.SendWithCmdEnter {
			tip = "Queue  ⌘↵"
		}
	}
	if stop {
		label, tip, icon = "Stop", "Stop  Esc", iconStop
	}
	b := ui.ButtonBase(c.Key("send")).Size(30, 30).Radius(15).Center().Shrink(0).Label(label).Tooltip(tip).
		Background(p.fill).Transition(hoverFade)
	disabled := empty && !stop
	b.Disabled(disabled)
	fg := p.fillText
	switch {
	case disabled:
		// Nothing to send: a quiet well rather than a faded green.
		b.Background(p.fill2)
		fg = p.quiet
	case b.Pressed():
		b.Background(p.fillPressed)
	case b.Hovered():
		b.Background(p.fillHover)
	}
	if !disabled {
		pressable(b, 0.88)
	}
	// It swells a little as there comes something to send, and settles.
	if r := b.AnimateTo("ready", b2f(!disabled), pop); !disabled && r != 1 {
		s := 0.9 + 0.1*r
		b.Scale(s, s)
	}
	size := float32(16)
	if stop {
		size = 12
	}
	// Send turns into Stop and back, the one icon shrinking away as the
	// other grows in.
	b.Children(func() {
		if stop && !c.Preferences().ReduceMotion {
			a.workRing(c)
		}
		ui.Icon(c, icon).FontSize(size).TextColor(fg).ContentTransition(ui.ContentTransition{Animation: &ui.Snappy})
	})
	if !b.Clicked() || disabled {
		return false
	}
	if stop {
		a.stop(ch)
		return false
	}
	return true
}

// toolButton is a square icon button of the composer's toolbar, ghost as
// Qoder's: secondary text, filled and darker as the pointer is over it.
func (a *app) toolButton(c *ui.Context, icon *ui.SVG, label string) ui.Element {
	p := a.pal
	b := ui.ButtonBase(c).Size(28, 28).Radius(8).Center().Shrink(0).Label(label).Tooltip(label).Transition(hoverFade)
	col := p.muted
	if b.Pressed() {
		b.Background(p.fill2)
		col = p.text
	} else if b.Hovered() {
		b.Background(p.fill3)
		col = p.text
	}
	pressable(b, 0.9)
	b.Children(func() { ui.Icon(c, icon).FontSize(16).TextColor(col) })
	return b
}

// addMenu is the composer's "+": what can go in a message, and plan mode,
// as Qoder's add menu offers.
func (a *app) addMenu(c *ui.Context, ch *chat) {
	b := a.toolButton(c, iconPlus, "Add to message")
	b.Menu(func(m *ui.Menu) {
		if m.Item("Skill  /").Chosen() {
			a.insertTrigger(ch, "/")
		}
		if m.Item("File  @").Chosen() {
			a.insertTrigger(ch, "@")
		}
		if m.Item("Image…").Chosen() {
			a.chooseImages(ch)
		}
		m.Separator()
		plan := ch.mode == "plan"
		if m.Item("Plan mode").Checked(plan).Chosen() {
			if plan {
				a.setMode(ch, "default")
			} else {
				a.setMode(ch, "plan")
			}
		}
	})
}

// insertTrigger starts a command, or a file's mention, in the draft: a
// command at its start, a mention at its end, and gives it the keyboard.
func (a *app) insertTrigger(ch *chat, trigger string) {
	switch {
	case trigger == "/" && strings.TrimSpace(ch.draft) == "":
		ch.draft = "/"
	case trigger == "/":
		ch.draft = "/" + ch.draft
	case ch.draft == "" || strings.HasSuffix(ch.draft, " ") || strings.HasSuffix(ch.draft, "\n"):
		ch.draft += trigger
	default:
		ch.draft += " " + trigger
	}
	ch.slash.closed = ""
	ch.caretEnd = true
	a.focusComposer = true
}

// chip is a selector of the composer's toolbar that opens a menu: Qoder's
// ChatInputSelector, its icon tertiary and its label secondary, darker as
// the pointer is over it. A danger chip is red, as bypassing permissions
// is.
func (a *app) chip(c *ui.Context, icon *ui.SVG, label, tip string, danger bool, build func(m *ui.Menu)) {
	p := a.pal
	b := ui.ButtonBase(c).Height(28).Padding(0, 8).Radius(8).Gap(4).AlignItems(ui.Center).Label(tip + ": " + label).
		Tooltip(tip).Shrink(1).MinWidth(0).MaxWidth(180).Transition(hoverFade)
	fg, iconFg := p.muted, p.functional
	if b.Pressed() {
		b.Background(p.fill2)
		fg = p.text
	} else if b.Hovered() {
		b.Background(p.fill3)
		fg = p.text
	}
	if danger {
		fg, iconFg = p.danger, p.danger
	}
	pressable(b, 0.96)
	// The chevron dips as the pointer comes, saying the chip opens a menu.
	dip := b.Animate("dip", b2f(b.Hovered()), 160*time.Millisecond)
	b.Children(func() {
		if icon != nil {
			ui.Icon(c, icon).FontSize(14).TextColor(iconFg).Shrink(0).ContentTransition(ui.ContentTransition{})
		}
		ui.Text(c, label).FontSize(12).TextColor(fg).SingleLine().Shrink(1).MinWidth(0).
			ContentTransition(ui.ContentTransition{})
		ui.Icon(c, iconChevronDown).FontSize(12).TextColor(iconFg).Shrink(0).Translate(0, 1.5*dip)
	})
	b.Menu(build)
}

// modeIcon is the icon of a permission mode.
func modeIcon(mode string) *ui.SVG {
	switch mode {
	case "acceptEdits":
		return iconPencil
	case "plan":
		return iconMap
	case "bypassPermissions":
		return iconZap
	}
	return iconShield
}

func (a *app) modeMenu(c *ui.Context, ch *chat) {
	a.chip(c, modeIcon(ch.mode), modeName(ch.mode), "Permission mode", ch.mode == "bypassPermissions", func(m *ui.Menu) {
		for _, md := range modes {
			if m.Item(md.name + " — " + md.hint).Checked(ch.mode == md.value).Chosen() {
				a.setMode(ch, md.value)
			}
		}
	})
}

func (a *app) modelMenu(c *ui.Context, ch *chat) {
	models, _, _ := a.cat.get()
	a.chip(c, iconSparkles, a.modelName(ch.model), "Model", false, func(m *ui.Menu) {
		if len(models) == 0 {
			m.Item("Loading models…").Disabled(true)
			return
		}
		for _, md := range models {
			label := md.Name()
			if md.PriceFactor > 0 && md.PriceFactor != 1 {
				label += fmt.Sprintf("  ×%g", md.PriceFactor)
			}
			cur := ch.model == md.Value || ch.model == "" && md.IsDefault
			if m.Item(label).Checked(cur).Disabled(!md.Enabled()).Chosen() {
				a.setModel(ch, md.Value)
			}
		}
	})
}

// permissionCard asks the user about a tool the agent would use, as the
// request's options offer, or answers its questions: Qoder's warning
// card, a strip with its title over a card of what it asks.
func (a *app) permissionCard(c *ui.Context, ch *chat, perm *agent.Permission) {
	p := a.pal
	ui.Column(c).Radius(12).Border(1, p.border).Gradient(p.fill3, p.fill3.Mix(p.base, 0.32), 121).Clip().
		Shadow(0, 6, 20, 0, p.shadow.Alpha(0.35)).Transition(cardMotion).Children(func() {
		// The same strip over each, a question's and a plan's as a tool's.
		icon, tint := iconAlert, p.warning // the chat's mark while it waits for you
		switch perm.ToolName {
		case "AskUserQuestion":
			icon = iconCircleHelp
		case "ExitPlanMode":
			icon, tint = iconMap, p.accent
		}
		ui.Row(c).Height(40).Padding(0, 20).Gap(9).AlignItems(ui.Center).Children(func() {
			ui.Icon(c, icon).FontSize(15).TextColor(tint)
			ui.Text(c, permissionTitle(perm)).FontSize(a.px(14)).FontWeight(500).TextColor(p.text).SingleLine().
				Shrink(1)
		})
		ui.Column(c).Radius(12).Background(p.bg).Padding(16, 20, 12).Gap(12).Children(func() {
			switch perm.ToolName {
			case "AskUserQuestion":
				a.questionCard(c, ch, perm)
			case "ExitPlanMode":
				a.planCard(c, ch, perm)
			default:
				a.toolPermission(c, ch, perm)
			}
		})
	})
}

// permissionTitle asks what a permission request asks: to run a command,
// to edit a file by its name, or to use a tool.
func permissionTitle(perm *agent.Permission) string {
	in := perm.InputMap()
	switch perm.ToolName {
	case "Bash":
		return "Run this command?"
	case "AskUserQuestion":
		if len(questions(in)) > 1 {
			return "The agent has a few questions"
		}
		return "The agent has a question"
	case "ExitPlanMode":
		return "Ready to go with this plan?"
	case "Edit", "MultiEdit":
		if path := str(in, "file_path"); path != "" {
			return "Edit " + filepath.Base(path) + "?"
		}
	case "Write":
		if path := str(in, "file_path"); path != "" {
			return "Write " + filepath.Base(path) + "?"
		}
	}
	name := perm.DisplayName
	if name == "" {
		name = perm.ToolName
	}
	return "Allow " + toolTitle(name) + "?"
}

func (a *app) toolPermission(c *ui.Context, ch *chat, perm *agent.Permission) {
	p := a.pal
	in := perm.InputMap()
	if d := perm.Description; d != "" && perm.ToolName == "Bash" {
		ui.Text(c, d).FontSize(a.px(14)).LineHeight(24.0 / 14).TextColor(p.muted)
	}
	command := perm.Title
	switch perm.ToolName {
	case "Bash":
		command = str(in, "command")
	case "Edit", "Write":
		command = ""
	}
	if command != "" {
		// As the chat shows a command run: a prompt before it, when it is one.
		var spans []ui.Span
		if perm.ToolName == "Bash" {
			spans = append(spans, ui.Span{Text: "$ ", Color: p.accent})
		}
		spans = append(spans, ui.Span{Text: command, Color: p.text})
		ui.Scroll(c).MaxHeight(240).Radius(8).Background(p.fill3).Border(1, p.hairline).Padding(8, 12).Children(func() {
			ui.RichText(c, spans...).Font(a.settings.CodeFontFamily).FontSize(max(a.settings.CodeFontSize-1, 9)).
				LineHeight(1.6).Selectable()
		})
	}
	switch perm.ToolName {
	case "Edit", "Write":
		path := str(in, "file_path")
		old, new := str(in, "old_string"), str(in, "new_string")
		if perm.ToolName == "Write" {
			old, new = "", str(in, "content")
		}
		e := a.edit(path, old, new)
		ui.Column(c).Radius(8).Border(1, p.hairline).Background(p.base).Clip().Children(func() {
			ui.Row(c).Height(32).Padding(0, 12).Gap(8).AlignItems(ui.Center).BorderWidth(0, 0, 1, 0).BorderColor(p.hairline).
				Children(func() {
					ui.Icon(c, iconFile).FontSize(12).TextColor(p.faint).Shrink(0)
					ui.Text(c, a.displayPath(path)).FontSize(12).TextColor(p.faint).SingleLine().Grow(1).Shrink(1)
					ui.Text(c, fmt.Sprintf("+%d", e.add)).FontSize(12).TextColor(p.added).FontFeatures("tnum")
					ui.Text(c, fmt.Sprintf("−%d", e.del)).FontSize(12).TextColor(p.removed).FontFeatures("tnum")
				})
			ui.Scroll(c).MaxHeight(260).Children(func() { a.editRowsView(c, e, true) })
		})
	}
	options := perm.Options
	if len(options) == 0 {
		options = []agent.Option{
			{Outcome: "proceed_once", Name: "Allow", Allowed: true},
			{Outcome: "proceed_always", Name: "Allow for this chat", Allowed: true},
			{Outcome: "cancel", Name: "Deny"},
		}
	}
	// Deny and the other ways to allow, then allowing once at the right,
	// under a rule.
	a.pillRow(c, func() {
		strong := -1
		for i, o := range options {
			if o.Allowed {
				strong = i
				break
			}
		}
		order := make([]agent.Option, 0, len(options))
		for _, o := range options {
			if !o.Allowed {
				order = append(order, o)
			}
		}
		for i, o := range options {
			if o.Allowed && i != strong {
				order = append(order, o)
			}
		}
		if strong >= 0 {
			order = append(order, options[strong])
		}
		for i, o := range order {
			primary := strong >= 0 && i == len(order)-1
			if a.pill(c.Key(o.Outcome), o.Name, optionTone(o, primary)).Clicked() {
				a.answer(ch, perm, decision(o))
			}
		}
	})
}

// pillRow is a permission card's buttons, at its right under a rule.
func (a *app) pillRow(c *ui.Context, buttons func()) {
	ui.Row(c).Gap(8).Wrap().Justify(ui.End).Padding(12, 0, 0).BorderWidth(1, 0, 0, 0).BorderColor(a.pal.border).
		Children(buttons)
}

type actionTone uint8

const (
	actionNeutral actionTone = iota
	actionAffirmative
	actionDanger
)

func optionTone(o agent.Option, primary bool) actionTone {
	if !o.Allowed {
		return actionDanger
	}
	if primary {
		return actionAffirmative
	}
	return actionNeutral
}

// pill is a button of a permission card's: Qoder's tertiary pill, green
// for the approval it suggests, or tinted red for what turns the agent away.
func (a *app) pill(c *ui.Context, label string, tone actionTone) ui.Element {
	p := a.pal
	b := ui.ButtonBase(c).Height(28).Padding(0, 20).Radius(14).Center().Label(label).Transition(hoverFade)
	hover, pressed := b.Hovered(), b.Pressed()
	fg := p.text
	switch tone {
	case actionAffirmative:
		b.Background(p.fill)
		if pressed {
			b.Background(p.fillPressed)
		} else if hover {
			b.Background(p.fillHover)
		}
		fg = p.fillText
	case actionDanger:
		// A tint rather than a fill, so that turning the agent away does
		// not outweigh the approval it suggests.
		b.Background(p.danger.Alpha(0.12))
		if pressed {
			b.Background(p.danger.Alpha(0.28))
		} else if hover {
			b.Background(p.danger.Alpha(0.2))
		}
		fg = p.danger
	default:
		b.Background(p.fill2)
		if pressed {
			b.Background(p.fill1.Mix(p.text, 0.08))
		} else if hover {
			b.Background(p.fill1)
		}
	}
	pressable(b, 0.95)
	b.Children(func() {
		ui.Text(c, label).FontSize(a.px(14)).TextColor(fg).SingleLine()
	})
	return b
}

// decision is the answer of an option of a permission request.
func decision(o agent.Option) agent.Decision {
	switch o.Outcome {
	case "proceed_always":
		return agent.Decision{Allow: true, Scope: "session"}
	case "proceed_always_and_save":
		return agent.Decision{Allow: true, Scope: "persist"}
	case "cancel":
		return agent.Decision{}
	}
	return agent.Decision{Allow: o.Allowed}
}

// question is a question of AskUserQuestion.
type question struct {
	Question    string `json:"question"`
	Header      string `json:"header"`
	MultiSelect bool   `json:"multiSelect"`
	Options     []struct {
		Label       string `json:"label"`
		Description string `json:"description"`
	} `json:"options"`
}

func questions(in map[string]any) []question {
	var qs []question
	list, _ := in["questions"].([]any)
	for _, v := range list {
		m, _ := v.(map[string]any)
		q := question{Question: str(m, "question"), Header: str(m, "header")}
		q.MultiSelect, _ = m["multiSelect"].(bool)
		opts, _ := m["options"].([]any)
		for _, o := range opts {
			om, _ := o.(map[string]any)
			q.Options = append(q.Options, struct {
				Label       string `json:"label"`
				Description string `json:"description"`
			}{str(om, "label"), str(om, "description")})
		}
		qs = append(qs, q)
	}
	return qs
}

// questionCard asks the questions of AskUserQuestion: an option of each,
// or several where it asks for several, and sends them as the answers.
func (a *app) questionCard(c *ui.Context, ch *chat, perm *agent.Permission) {
	p := a.pal
	in := perm.InputMap()
	qs := questions(in)
	chosen := ch.answers[perm.RequestID]
	if chosen == nil {
		chosen = map[string]string{}
		ch.answers[perm.RequestID] = chosen
	}
	for qi, q := range qs {
		col := ui.Column(c.Key(qi)).Gap(6)
		if qi > 0 {
			// More room between questions than between the options of one.
			col.Margin(10, 0, 0)
		}
		col.Children(func() {
			if q.Header != "" || q.MultiSelect {
				ui.Row(c).Gap(6).AlignItems(ui.Center).Children(func() {
					if q.Header != "" {
						ui.Text(c, q.Header).FontSize(11.5).FontWeight(500).TextColor(p.faint)
					}
					if q.MultiSelect {
						ui.Text(c, "Choose any").FontSize(11.5).TextColor(p.faint).Opacity(0.8)
					}
				})
			}
			ui.Text(c, q.Question).FontSize(a.px(14)).FontWeight(600).TextColor(p.text).Margin(0, 0, 2)
			for oi, o := range q.Options {
				on := slices.Contains(strings.Split(chosen[q.Question], ", "), o.Label)
				row := ui.ButtonBase(c.Key(oi)).Padding(8, 12).Radius(8).Gap(10).AlignItems(ui.Center).Border(1, p.border).
					Label(o.Label).Transition(hoverFade)
				if on {
					row.Background(p.active).Border(1, p.accentDim)
				} else if row.Hovered() {
					row.Background(p.hover)
				}
				row.Children(func() {
					a.choiceMark(c, on, q.MultiSelect)
					ui.Column(c).Grow(1).MinWidth(0).Children(func() {
						ui.Text(c, o.Label).FontSize(13).FontWeight(500).TextColor(p.text)
						if o.Description != "" {
							ui.Text(c, o.Description).FontSize(12).TextColor(p.muted)
						}
					})
				})
				if row.Clicked() {
					chosen[q.Question] = toggleAnswer(chosen[q.Question], o.Label, q.MultiSelect)
				}
			}
		})
	}
	done := len(qs) > 0
	for _, q := range qs {
		done = done && chosen[q.Question] != ""
	}
	a.pillRow(c, func() {
		if a.pill(c.Key("skip"), "Skip", actionNeutral).Clicked() {
			a.answer(ch, perm, agent.Decision{Message: "The user skipped the questions."})
		}
		b := a.pill(c.Key("answer"), "Answer", actionAffirmative).Disabled(!done)
		if !done {
			b.Opacity(0.45)
		}
		if b.Clicked() && done {
			input := maps.Clone(in)
			input["answers"] = maps.Clone(chosen)
			a.answer(ch, perm, agent.Decision{Allow: true, Input: input})
		}
	})
}

// choiceMark is an option's radio button, or its checkbox where a
// question takes several.
func (a *app) choiceMark(c *ui.Context, on, multi bool) {
	p := a.pal
	radius := float32(8)
	if multi {
		radius = 4
	}
	box := ui.Row(c).Width(16).Height(16).Radius(radius).Shrink(0).AlignItems(ui.Center).Justify(ui.Center).
		Transition(hoverFade)
	if on {
		box.Background(p.fill).Border(1.5, p.fill)
	} else {
		box.Border(1.5, p.faint.Alpha(0.6))
	}
	// The mark inside pops in as the option is chosen.
	box.Children(func() {
		var mark ui.Element
		if multi {
			mark = ui.Icon(c, iconCheck).FontSize(11).TextColor(p.fillText)
		} else {
			mark = ui.Box(c).Width(6).Height(6).Radius(3).Background(p.fillText)
		}
		popIn(mark, "on", on).Opacity(b2f(on))
	})
}

// toggleAnswer chooses an option of a question: the one alone, or, for a
// question of several, one more or one less.
func toggleAnswer(cur, label string, multi bool) string {
	if !multi {
		return label
	}
	var out []string
	if cur != "" {
		out = strings.Split(cur, ", ")
	}
	if i := slices.Index(out, label); i >= 0 {
		out = slices.Delete(out, i, i+1)
	} else {
		out = append(out, label)
	}
	return strings.Join(out, ", ")
}

// planCard shows the plan the agent made, to approve or to keep working
// on.
func (a *app) planCard(c *ui.Context, ch *chat, perm *agent.Permission) {
	ui.Scroll(c).MaxHeight(320).Children(func() {
		a.markdownView(c, a.markdownOf(str(perm.InputMap(), "plan")), false, false)
	})
	a.pillRow(c, func() {
		if a.pill(c.Key("keep"), "Keep planning", actionNeutral).Clicked() {
			a.answer(ch, perm, agent.Decision{Message: "The user wants to keep planning. Ask what to change."})
		}
		if a.pill(c.Key("approve"), "Approve", actionNeutral).Clicked() {
			a.answer(ch, perm, agent.Decision{Allow: true})
			a.setMode(ch, "default")
		}
		if a.pill(c.Key("accept"), "Approve and accept edits", actionAffirmative).Clicked() {
			a.answer(ch, perm, agent.Decision{Allow: true})
			a.setMode(ch, "acceptEdits")
		}
	})
}
