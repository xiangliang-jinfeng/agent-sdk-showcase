package main

import (
	"encoding/json"
	"fmt"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
	"unsafe"

	"github.com/egoist/mygo/ui"

	"qogo/internal/agent"
	"qogo/internal/highlight"
	"qogo/internal/linediff"
	"qogo/internal/markdown"
	"qogo/internal/transcript"
)

const chatMaxW = 768

// chatView is the chat shown: its transcript over the composer.
func (a *app) chatView(c *ui.Context) {
	p := a.pal
	ch := a.cur
	if ch == nil {
		ui.Column(c).Fill().Center().Children(func() { ui.Spinner(c) })
		return
	}
	ui.Column(c).Fill().Background(p.bg).Children(func() {
		items := ch.tr.Items
		rows := a.transcriptRows(ch)
		if ch.scrollTo >= 0 && !ch.loading {
			ch.list.ScrollTo(scrollRow(rows, ch.scrollTo), ui.Start)
			ch.scrollTo = -1
		}
		ch.list.Key = func(i int) any {
			if i < len(rows) {
				return rowKey(items, rows[i])
			}
			return i
		}
		ui.Column(c).Grow(1).MinHeight(0).Children(func() {
			list := ui.List(c.Key("transcript:"+ch.id), &ch.list, len(rows), func(i int) {
				ui.Row(c).Justify(ui.Center).Padding(0, 24).Children(func() {
					ui.Column(c).Grow(1).MaxWidth(chatMaxW).MinWidth(0).Children(func() {
						a.rowView(c, ch, items, rows, i)
					})
				})
			}).Grow(1).Padding(20, 0, 12)
			list.Children(func() {
				if len(items) == 0 && !ch.loading {
					a.emptyChat(c, ch, list.Bounds())
				}
			})
			if len(items) > 0 && !ch.list.AtEnd() {
				a.jumpToEnd(c, ch)
			}
			// The transcript fades under the header's and the composer's edges.
			ui.Box(c).Absolute().Left(0).Right(0).Top(0).Height(20).PassThrough().
				Gradient(p.bg, p.bg.Alpha(0), 180)
			ui.Box(c).Absolute().Left(0).Right(0).Bottom(0).Height(20).PassThrough().
				Gradient(p.bg.Alpha(0), p.bg, 180)
		})
		if ch.loading {
			ui.Row(c).Absolute().Top(16).Left(0).Right(0).Justify(ui.Center).Children(func() { ui.Spinner(c) })
		}
		ui.Row(c).Justify(ui.Center).Padding(0, 24, 16).Children(func() {
			ui.Column(c).Grow(1).MaxWidth(chatMaxW).MinWidth(0).Gap(8).Children(func() {
				a.composerArea(c, ch)
			})
		})
	})
}

// itemKey is an item's key in the transcript's list: its address, which
// stays as the item changes. (A list hashes a key that is no number or
// string by printing it, which for an item would print all of it, and
// differently at each change.)
func itemKey(it *transcript.Item) uint64 { return uint64(uintptr(unsafe.Pointer(it))) }

// jumpToEnd is the button that scrolls the transcript to its end, shown
// while the end is out of view.
func (a *app) jumpToEnd(c *ui.Context, ch *chat) {
	p := a.pal
	ui.Row(c).Absolute().Left(0).Right(0).Bottom(12).Justify(ui.Center).PassThrough().Children(func() {
		b := ui.ButtonBase(c.Key("jump")).Height(30).Padding(0, 12, 0, 10).Radius(15).Gap(6).AlignItems(ui.Center).
			Background(p.surface).Border(1, p.borderStrong).Shadow(0, 4, 14, 0, p.shadow).Label("Jump to latest").
			Transition(ui.ElementTransition{Colors: true, Duration: 160 * time.Millisecond, Enter: &ui.Motion{Y: 8, Scale: 0.94}, Exit: &ui.Motion{Y: 8, Scale: 0.94}})
		if b.Pressed() {
			b.Background(p.surfacePressed)
		} else if b.Hovered() {
			b.Background(p.surfaceHover)
		}
		pressable(b, 0.95)
		b.Children(func() {
			arrow := ui.Icon(c, iconArrowDown).FontSize(13).TextColor(p.muted)
			// While the agent still writes below, the arrow bobs down.
			if ch.busy() && !c.Preferences().ReduceMotion {
				arrow.TextColor(p.accent)
				bob := arrow.Keyframes("bob", []ui.Keyframe{{Value: 0}, {At: 600 * time.Millisecond, Value: 1, Ease: ui.EaseInOut}},
					ui.KeyframeOptions{Repeat: ui.RepeatForever, Alternate: true})
				arrow.Translate(0, 2.5*bob)
			}
			ui.Text(c, "Jump to latest").FontSize(12).FontWeight(500).TextColor(p.text)
		})
		if b.Clicked() {
			ch.list.ScrollToEnd()
		}
	})
}

// starters are prompts the empty chat offers to begin with.
var starters = []struct {
	icon              *ui.SVG
	title, hint, text string
}{
	{iconBook, "Explain this codebase", "Architecture and key files", "Give me a tour of this codebase: what it does, how it is laid out, and where to start reading."},
	{iconBug, "Find a bug", "Find the cause and a fix", "Look for a bug in this codebase that is likely to bite, explain it, and propose a fix."},
	{iconFlask, "Write tests", "Cover the critical paths", "Find the code here that most needs tests and write them."},
	{iconDiff, "Review my changes", "Spot bugs and regressions", "Review the uncommitted changes in this folder for bugs and anything unclear."},
}

func (a *app) emptyChat(c *ui.Context, ch *chat, viewport ui.Rect) {
	p := a.pal
	// The chat's own width, which the panel and the sidebar leave it.
	w, viewportH := viewport.W, viewport.H
	if w <= 0 {
		w, _ = c.Size()
	}
	body := ui.Scroll(c).Absolute().Top(0).Bottom(0).Left(0).Right(0)
	if viewportH <= 0 {
		viewportH = body.Bounds().H
	}
	padX, padY := float32(24), float32(24)
	if w < 560 {
		padX = 16
	}
	if viewportH < 640 {
		padY = 16
	}
	body.Children(func() {
		ui.Column(c).MinHeight(viewportH).Padding(padY, padX).Center().Children(func() {
			ui.Column(c).Width(chatMaxW).MaxWidthPercent(100).AlignItems(ui.Center).Children(func() {
				// The duck, the greeting and the prompts rise in, one after
				// another, as the chat opens.
				a.duckMark(c, 48, 12)
				rise(ui.Text(c, "What are we working on?").FontSize(24).LineHeight(1.35).FontWeight(600).TextColor(p.text).
					TextAlign(ui.Center).Margin(16, 0, 0).Role(ui.RoleHeading).Level(1), 40*time.Millisecond, 8)
				rise(ui.Text(c, "Explore, build and review "+filepath.Base(a.proj.root)+" with Qoder.").
					FontSize(14).LineHeight(1.5).TextColor(p.muted).TextAlign(ui.Center).Margin(8, 0, 0).
					MaxWidth(520).MaxWidthPercent(100), 80*time.Millisecond, 8)
				// Two columns while each card keeps room for its line, else
				// one column of shorter cards across the width.
				avail := min(chatMaxW, w-48) // the composer's edges
				cardW, cardH := (avail-8)/2, float32(72)
				if cardW < 212 {
					cardW, cardH = avail, 60
				}
				prompts := ui.Row(c).Width(avail).MaxWidthPercent(100).Wrap().Justify(ui.Center).Gap(8).Margin(24, 0, 0)
				// The prompts step back under a menu over the composer, which
				// would otherwise sit over some of them.
				if fade := prompts.Animate("menu", b2f(ch.menuShown), 140*time.Millisecond); fade > 0 {
					prompts.Opacity(1 - fade)
					if ch.menuShown {
						prompts.PassThrough()
					}
				}
				prompts.Children(func() {
					for i, s := range starters {
						b := ui.ButtonBase(c.Key(i)).Width(cardW).MaxWidthPercent(100).MinHeight(cardH).Padding(12, 14).Radius(10).
							Gap(12).Justify(ui.Start).AlignItems(ui.Center).Border(1, p.border).Background(p.code).
							Label(s.title).Tooltip(s.text).Transition(hoverFade)
						rise(b, time.Duration(120+i*45)*time.Millisecond, 10)
						col := p.muted
						hover := b.Hovered()
						if b.Pressed() {
							b.Background(p.fill2).BorderColor(p.borderStrong)
							col = p.accent
						} else if hover {
							b.Background(p.fill3).BorderColor(p.borderStrong)
							col = p.accent
						}
						// A card lifts under the pointer, and gives as it is pressed.
						lift := ui.Pose{}
						switch {
						case b.Pressed():
							lift.Scale = 0.98
						case hover:
							lift.Y = -2
						}
						b.AnimatePose(lift, press)
						b.Children(func() {
							tile := ui.Box(c).Size(30, 30).Radius(8).Background(p.fill3).Center().Shrink(0).Transition(hoverFade)
							if hover {
								tile.Background(p.accent.Alpha(0.12))
							}
							tile.Children(func() {
								ui.Icon(c, s.icon).FontSize(15).TextColor(col)
							})
							ui.Column(c).Grow(1).MinWidth(0).Gap(3).AlignItems(ui.Start).Children(func() {
								ui.Text(c, s.title).FontSize(13).FontWeight(550).TextColor(p.text)
								ui.Text(c, s.hint).FontSize(11.5).LineHeight(1.4).TextColor(p.functional)
							})
						})
						if b.Clicked() {
							ch.draft = s.text
							a.focusComposer = true
						}
					}
				})
			})
		})
	})
}

// rowView shows a row of the transcript: the user's message flush to
// the right, and the reply's parts inset a little, as Qoder's.
func (a *app) rowView(c *ui.Context, ch *chat, items []*transcript.Item, rows []tRow, r int) {
	p := a.pal
	row := rows[r]
	top := rowGap(items, rows, r)
	switch row.kind {
	case rowStatus:
		ui.Column(c).Padding(top, 8, 0).Children(func() { a.statusRow(c, ch) })
	case rowGroup:
		col := ui.Column(c).Padding(top, 8, 0)
		a.arrive(c, ch, col, items[row.item])
		col.Children(func() { a.groupHead(c, ch, items, row) })
	case rowStep:
		// Along a rule from the group's badge.
		bottom := float32(0)
		if row.item == row.end-1 {
			bottom = 4
		}
		ui.Column(c).Padding(0, 8, 0, 18).Children(func() {
			ui.Column(c).BorderWidth(0, 0, 0, 1).BorderColor(p.border).Padding(top, 0, bottom, 16).Children(func() {
				step := ui.Column(c)
				a.arrive(c, ch, step, items[row.item])
				step.Children(func() { a.stepView(c, ch, items[row.item]) })
			})
		})
	default:
		it := items[row.item]
		pad := float32(8)
		if it.Kind == transcript.User {
			pad = 0
		}
		col := ui.Column(c).Padding(top, pad, 0)
		a.arrive(c, ch, col, it)
		col.Children(func() { a.itemView(c, ch, items, row.item) })
	}
}

// itemView shows an item of the transcript on its own.
func (a *app) itemView(c *ui.Context, ch *chat, items []*transcript.Item, i int) {
	p := a.pal
	it := items[i]
	switch it.Kind {
	case transcript.User:
		a.userMessage(c, ch, it)
	case transcript.Text:
		a.markdownView(c, a.blocks(it), false, it.Streaming)
	case transcript.Thinking:
		a.thinkingRow(c, ch, it)
	case transcript.Tool:
		if it.ToolName == "ExitPlanMode" && it.Input != nil {
			a.planView(c, ch, it)
			return
		}
		a.toolRow(c, ch, it)
	case transcript.Notice:
		// A line across, with the notice in it.
		ui.Row(c).Gap(12).AlignItems(ui.Center).Padding(4, 0).Children(func() {
			ui.Box(c).Height(1).Grow(1).Background(p.border)
			ui.Text(c, it.Text).FontSize(11).TextColor(p.quiet).Shrink(0)
			ui.Box(c).Height(1).Grow(1).Background(p.border)
		})
	case transcript.Error:
		// A callout, tinted as what went wrong.
		ui.Column(c).Gap(10).Padding(10, 14).Radius(10).Background(p.danger.Alpha(0.07)).
			Border(1, p.danger.Alpha(0.22)).Children(func() {
			ui.Row(c).Gap(8).AlignItems(ui.Start).Children(func() {
				ui.Icon(c, iconXCircle).FontSize(14).TextColor(p.danger).Margin(2, 0, 0)
				ui.Text(c, it.Text).FontSize(a.px(13)).LineHeight(1.5).TextColor(p.text).Grow(1).MinWidth(0).Selectable()
			})
			if strings.Contains(it.Text, "qodercli was not found") {
				ui.Row(c).Padding(0, 0, 0, 22).Children(func() {
					if a.pill(c, "Settings…", actionNeutral).Clicked() {
						a.openSettings()
					}
				})
			} else if notSignedIn(it.Text) {
				ui.Row(c).Padding(0, 0, 0, 22).Gap(10).AlignItems(ui.Center).Children(func() {
					if a.pill(c, "Sign In…", actionAffirmative).Clicked() {
						a.signIn()
					}
					ui.Text(c, "Runs qodercli login in a terminal; send again once signed in").FontSize(a.px(12)).
						TextColor(p.faint).Shrink(1)
				})
			}
		})
	case transcript.Done:
		line := doneLine(it)
		reply := a.replyOf(items, i)
		if line == "" && reply == "" {
			break
		}
		// The reply's actions: its copy, and what the turn took.
		ui.Row(c).Height(24).Gap(2).AlignItems(ui.Center).Margin(0, 0, 0, -4).Children(func() {
			if reply != "" {
				a.copyButton(c, reply, "Copy Reply")
			}
			if line != "" {
				ui.Text(c, line).FontSize(11).TextColor(p.quiet).FontFeatures("tnum").Padding(0, 4)
			}
		})
	}
}

// userMessage is a message of the user's: its notes, its text in a
// bubble at the right, and under it, as the pointer rests on it, a copy.
// A long message shows its start until it is opened.
func (a *app) userMessage(c *ui.Context, ch *chat, it *transcript.Item) {
	p := a.pal
	msg := ui.Column(c).AlignItems(ui.End).Gap(8)
	hover := msg.Hovered()
	msg.Children(func() {
		if len(it.Attached) > 0 {
			ui.Row(c).Gap(6).Wrap().Justify(ui.End).MaxWidthPercent(85).Children(func() {
				for i, att := range it.Attached {
					ui.Row(c.Key(i)).Gap(5).Height(24).Padding(0, 8).Radius(6).AlignItems(ui.Center).
						Border(1, p.border).Background(p.base).Children(func() {
						ui.Icon(c, iconFile).FontSize(12).TextColor(p.faint)
						ui.Text(c, oneLine(att)).FontSize(12).TextColor(p.muted).SingleLine().MaxWidth(240)
					})
				}
			})
		}
		if len(it.Images) > 0 {
			a.sentImages(c, it)
		}
		if it.Text == "" {
			return
		}
		text, cut := a.folded(it)
		open := ch.open[it]
		if open {
			text = it.Text
		}
		bubble := ui.Column(c).MaxWidthPercent(85).Padding(10, 13).Radius(16).Background(p.bubble)
		if len(text) > 400 {
			// As wide as it may be: it wraps there anyway, and the text is
			// not measured for a narrower bubble.
			bubble.WidthPercent(85)
		}
		bubble.Children(func() {
			ui.Text(c, text).FontSize(a.px(13)).LineHeight(1.55).TextColor(p.text).Selectable()
		})
		ui.Row(c).Height(24).Gap(2).AlignItems(ui.Center).Children(func() {
			if cut {
				label := "Show more"
				if open {
					label = "Show less"
				}
				b := ui.ButtonBase(c).Height(24).Padding(0, 8).Radius(6).Label(label).Transition(hoverFade)
				col := p.faint
				if b.Hovered() {
					b.Background(p.fill3)
					col = p.text
				}
				b.Children(func() { ui.Text(c, label).FontSize(12).TextColor(col) })
				if b.Clicked() {
					ch.open[it] = !open
				}
			}
			tools := ui.Row(c)
			tools.Opacity(tools.Animate("shown", b2f(hover || a.justCopied(it.Text)), 140*time.Millisecond)).Children(func() {
				a.copyButton(c, it.Text, "Copy Message")
			})
		})
	})
}

// folded is messageStart of a message, worked out once.
func (a *app) folded(it *transcript.Item) (string, bool) {
	if a.cache.folds == nil || len(a.cache.folds) > 2000 {
		a.cache.folds = map[*transcript.Item]fold{}
	}
	f, ok := a.cache.folds[it]
	if !ok {
		f.text, f.cut = messageStart(it.Text)
		a.cache.folds[it] = f
	}
	return f.text, f.cut
}

type fold struct {
	text string
	cut  bool
}

// Long messages show their start: messageLines lines, or messageChars.
const (
	messageLines = 12
	messageChars = 1200
)

// messageStart is the start of a message as it shows folded, and whether
// that cuts it.
func messageStart(text string) (string, bool) {
	end := len(text)
	lines := 0
	for i := 0; i < len(text) && i <= messageChars; i++ {
		if text[i] == '\n' {
			if lines++; lines == messageLines {
				end = i
				break
			}
		}
	}
	if end > messageChars {
		end = messageChars
		for end > 0 && !utf8.RuneStart(text[end]) {
			end--
		}
	}
	if end >= len(text) {
		return text, false
	}
	return strings.TrimRight(text[:end], " \n") + "…", true
}

// replyOf is replyText, kept by the item that ends the turn, whose
// reply no longer changes.
func (a *app) replyOf(items []*transcript.Item, i int) string {
	if a.cache.replies == nil || len(a.cache.replies) > 2000 {
		a.cache.replies = map[*transcript.Item]string{}
	}
	r, ok := a.cache.replies[items[i]]
	if !ok {
		r = replyText(items, i)
		a.cache.replies[items[i]] = r
	}
	return r
}

// replyText is the text the assistant wrote in the turn that the item i
// ends, its paragraphs apart.
func replyText(items []*transcript.Item, i int) string {
	var parts []string
	for j := i - 1; j >= 0 && items[j].Kind != transcript.User; j-- {
		if items[j].Kind == transcript.Text {
			if t := strings.TrimSpace(items[j].Text); t != "" {
				parts = append(parts, t)
			}
		}
	}
	slices.Reverse(parts)
	return strings.Join(parts, "\n\n")
}

// doneLine says what a turn took.
func doneLine(it *transcript.Item) string {
	r := it.Result
	if r == nil {
		return ""
	}
	parts := []string{"Done"}
	if r.DurationMS > 0 {
		parts[0] += " in " + duration(time.Duration(r.DurationMS)*time.Millisecond)
	}
	if r.Credits > 0 {
		parts = append(parts, fmt.Sprintf("%.2f credits", r.Credits))
	} else if r.CostUSD > 0 {
		parts = append(parts, fmt.Sprintf("$%.4f", r.CostUSD))
	}
	if r.Usage.ContextRatio > 0 {
		parts = append(parts, fmt.Sprintf("%.0f%% context", r.Usage.ContextRatio*100))
	}
	return strings.Join(parts, " · ")
}

func duration(d time.Duration) string {
	switch {
	case d < time.Second:
		return fmt.Sprintf("%dms", d.Milliseconds())
	case d < time.Minute:
		return fmt.Sprintf("%.1fs", d.Seconds())
	}
	return fmt.Sprintf("%dm %ds", int(d.Minutes()), int(d.Seconds())%60)
}

// statusRow says that the agent works, or retries, while a turn runs and
// nothing else says so: no text streams, and no group of steps runs.
func (a *app) statusRow(c *ui.Context, ch *chat) {
	p := a.pal
	tr := ch.tr
	quiet := !ch.busy()
	if last := tr.Last(); last != nil && len(ch.perms) == 0 && tr.Retry == nil && (last.Streaming || isStep(last)) {
		quiet = true
	}
	if quiet {
		ui.Box(c).Height(4)
		return
	}
	ui.Row(c).Gap(8).MinHeight(28).AlignItems(ui.Center).Children(func() {
		if len(ch.perms) > 0 {
			ui.Box(c).Size(12, 12).Center().Children(func() {
				if !c.Preferences().ReduceMotion {
					halo(c, p.warning, 12)
				}
				ui.Box(c).Size(7, 7).Radius(4).Background(p.warning)
			})
		} else {
			ui.Spinner(c).Size(12, 12)
		}
		msg := "Working…"
		switch {
		case ch.pending != nil:
			msg = "Starting the agent…"
		case tr.Retry != nil:
			msg = fmt.Sprintf("The model did not answer; retrying (%d of %d)…", tr.Retry.Attempt, tr.Retry.Max)
		case len(ch.perms) > 0:
			msg = "Waiting for you"
		}
		t := ui.Text(c, msg).FontSize(a.px(13)).TextColor(p.faint)
		if len(ch.perms) == 0 {
			a.glinting(c, t)
		}
		if len(ch.perms) == 0 && !ch.turnAt.IsZero() {
			if d := time.Since(ch.turnAt); d >= time.Second {
				// Its digits roll as the seconds go by.
				ui.Text(c, elapsed(d)).FontSize(a.px(12)).TextColor(p.quiet).FontFeatures("tnum").
					ContentTransition(ui.ContentTransition{Numeric: true})
			}
		}
	})
}

// elapsed is how long a turn has run, to the second.
func elapsed(d time.Duration) string {
	s := int(d.Seconds())
	if s < 60 {
		return fmt.Sprintf("%ds", s)
	}
	return fmt.Sprintf("%dm %02ds", s/60, s%60)
}

func b2f(b bool) float32 {
	if b {
		return 1
	}
	return 0
}

// mcpTool is an MCP tool's server and the tool in words:
// mcp__plugin_sites_sites__get_site is "Get site" of "sites".
func mcpTool(name string) (server, tool string, ok bool) {
	server, tool, ok = agent.MCPTool(name)
	if !ok {
		return "", "", false
	}
	tool = strings.NewReplacer("_", " ", "-", " ").Replace(tool)
	if r, n := utf8.DecodeRuneInString(tool); n > 0 {
		tool = string(unicode.ToUpper(r)) + tool[n:]
	}
	return server, tool, true
}

func toolTitle(name string) string {
	switch name {
	case "Bash":
		return "Run"
	case "Glob":
		return "Find"
	case "Grep":
		return "Search"
	case "WebFetch":
		return "Fetch"
	case "WebSearch":
		return "Web search"
	case "TaskCreate":
		return "Add task"
	case "TaskUpdate":
		return "Update task"
	case "ExitPlanMode":
		return "Plan"
	}
	if _, tool, ok := mcpTool(name); ok {
		return tool
	}
	return name
}

// notSignedIn reports whether an error of the agent's is that qodercli
// has no account.
func notSignedIn(text string) bool {
	t := strings.ToLower(text)
	return strings.Contains(t, "not logged in") || strings.Contains(t, "not signed in") ||
		strings.Contains(t, "please login") || strings.Contains(t, "please log in")
}

// str is a string argument of a tool's call.
func str(in map[string]any, keys ...string) string {
	for _, k := range keys {
		if s, ok := in[k].(string); ok && s != "" {
			return s
		}
	}
	return ""
}

// toolSummary says on a line what a tool's call does.
func (a *app) toolSummary(it *transcript.Item) string {
	in := it.Input
	if in == nil {
		// Its arguments as they stream, which a summary waits for.
		return ""
	}
	rel := func(path string) string {
		if r, err := filepath.Rel(a.proj.root, path); err == nil && !strings.HasPrefix(r, "..") {
			return r
		}
		return shortenHome(path)
	}
	switch it.ToolName {
	case "Bash":
		return oneLine(str(in, "command"))
	case "Read", "Write", "Edit", "MultiEdit", "NotebookEdit":
		return rel(str(in, "file_path", "notebook_path", "path"))
	case "Grep":
		s := str(in, "pattern")
		if path := str(in, "path"); path != "" {
			s += "  in " + rel(path)
		}
		return s
	case "Glob":
		return str(in, "pattern")
	case "WebFetch":
		return str(in, "url")
	case "WebSearch":
		return str(in, "query")
	case "Agent", "Task":
		s := str(in, "description", "prompt")
		if it.Steps > 0 {
			s += fmt.Sprintf("  · %d steps", it.Steps)
			if !it.Finished && it.Activity != "" {
				s += ", " + it.Activity
			}
		}
		return s
	case "TaskCreate":
		return str(in, "subject", "description")
	case "TaskUpdate":
		return strings.TrimSpace(str(in, "taskId") + " " + str(in, "status"))
	case "Skill":
		return str(in, "skill", "name")
	}
	keys := make([]string, 0, len(in))
	for k := range in {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		if s, ok := in[k].(string); ok && s != "" {
			return oneLine(s)
		}
	}
	return ""
}

func oneLine(s string) string {
	s = strings.TrimSpace(s)
	if i := strings.IndexByte(s, '\n'); i >= 0 {
		s = s[:i] + " …"
	}
	return s
}

// diffStat counts the lines an edit adds and removes; ok is false for a
// call that is no edit.
func (a *app) diffStat(it *transcript.Item) (add, del int, ok bool) {
	if it.Input == nil || it.IsError {
		return 0, 0, false
	}
	if it.ToolName != "Edit" && it.ToolName != "Write" {
		return 0, 0, false
	}
	e := a.itemEdit(it)
	return e.add, e.del, true
}

// itemEdit returns the rows of an Edit's or a Write's call, kept by the
// item while it does not change.
func (a *app) itemEdit(it *transcript.Item) *editRows {
	a.cache.colored(a.pal)
	if e, ok := a.cache.itemEdits[it]; ok && e.rev == it.Rev {
		return e.e
	}
	var e *editRows
	if it.ToolName == "Write" {
		e = a.edit(str(it.Input, "file_path"), "", str(it.Input, "content"))
	} else {
		e = a.edit(str(it.Input, "file_path"), str(it.Input, "old_string"), str(it.Input, "new_string"))
	}
	a.cache.itemEdits[it] = itemEdit{it.Rev, e}
	return e
}

func splitLines(s string) []string {
	if s == "" {
		return nil
	}
	return strings.Split(strings.TrimSuffix(s, "\n"), "\n")
}

// planBlocks are the plan of an ExitPlanMode call, as Markdown.
func (a *app) planBlocks(it *transcript.Item) []markdown.Block {
	return a.markdownOf(str(it.Input, "plan"))
}

func prettyJSON(v any) string {
	b, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return fmt.Sprint(v)
	}
	return string(b)
}

// editKey is an edit of a file: its text before and after.
type editKey struct{ path, old, new string }

// editRows are the lines an edit removes and adds, between those it
// keeps, colored by their tokens.
type editRows struct {
	rows     []editRow
	more     int // the rows left out
	add, del int
}

type editRow struct {
	kind  byte // ' ', '-', '+'
	spans []ui.Span
}

// maxEditRows is how many rows of an edit show.
const maxEditRows = 200

// edit returns the rows of an edit, made once while the edit and the
// palette are the same.
func (a *app) edit(path, old, new string) *editRows {
	a.cache.colored(a.pal)
	key := editKey{path, old, new}
	if e, ok := a.cache.edits[key]; ok {
		return e
	}
	p := a.pal
	olds, news := splitLines(old), splitLines(new)
	e := &editRows{}
	type line struct {
		kind byte
		text string
	}
	var lines []line
	ai := 0
	for _, h := range linediff.Hunks(olds, news) {
		for ; ai < h.A; ai++ {
			lines = append(lines, line{' ', olds[ai]})
		}
		for k := 0; k < h.ALen; k++ {
			lines = append(lines, line{'-', olds[h.A+k]})
		}
		for k := 0; k < h.BLen; k++ {
			lines = append(lines, line{'+', news[h.B+k]})
		}
		ai = h.A + h.ALen
		e.add += h.BLen
		e.del += h.ALen
	}
	for ; ai < len(olds); ai++ {
		lines = append(lines, line{' ', olds[ai]})
	}
	if len(lines) > maxEditRows {
		e.more, lines = len(lines)-maxEditRows, lines[:maxEditRows]
	}
	lexer := highlight.Lexer(path)
	for _, l := range lines {
		var spans []ui.Span
		if lexer != nil {
			if ls := highlight.Lex(lexer, l.text); len(ls) > 0 {
				spans = tokenSpans(ls[0], p)
			}
		}
		if spans == nil {
			spans = []ui.Span{{Text: l.text}}
		}
		e.rows = append(e.rows, editRow{kind: l.kind, spans: spans})
	}
	a.cache.edits[key] = e
	return e
}

// editDiff shows the lines an edit of a file removes and adds, in the
// file's colors.
func (a *app) editDiff(c *ui.Context, path, old, new string) {
	a.editRowsView(c, a.edit(path, old, new), false)
}

// editRowsView shows the rows of an edit: edge to edge in a card that
// holds it, flush, else in a box of its own.
func (a *app) editRowsView(c *ui.Context, e *editRows, flush bool) {
	p := a.pal
	s := a.settings
	box := ui.ScrollHorizontal(c).Background(p.code).Padding(6, 0)
	if !flush {
		box.Radius(6)
	}
	// Its rows are as wide as it, at least, which the last frame measured,
	// for their colors to reach its edge.
	w := box.Bounds().W
	box.Children(func() {
		ui.Column(c).MinWidth(w).AlignItems(ui.Stretch).Children(func() {
			for i, r := range e.rows {
				line := ui.Row(c.Key(i)).Padding(0, 12) // on the header's edge
				mark, col := " ", p.faint
				switch r.kind {
				case '-':
					line.Background(p.removedBg)
					mark, col = "−", p.removed
				case '+':
					line.Background(p.addedBg)
					mark, col = "+", p.added
				}
				line.Children(func() {
					ui.Text(c, mark).Font(s.CodeFontFamily).FontSize(s.CodeFontSize).TextColor(col).Width(14).Shrink(0)
					ui.RichText(c, r.spans...).Font(s.CodeFontFamily).FontSize(s.CodeFontSize).
						LineHeight(1.45).NoWrap().TextColor(p.text)
				})
			}
		})
	})
	if e.more > 0 {
		ui.Text(c, fmt.Sprintf("… %d more lines", e.more)).FontSize(11.5).TextColor(p.faint).Padding(4, 12, 6)
	}
}
