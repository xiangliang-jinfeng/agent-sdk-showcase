package main

import (
	"fmt"
	"maps"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/egoist/mygo/ui"

	"qogo/internal/agent"
	"qogo/internal/highlight"
	"qogo/internal/transcript"
)

// The transcript shows as Qoder's: the agent's steps between what it says
// — its tool calls and its thinking — fold into a group, a line that sums
// them up and opens into a step a line. A group is open while the agent
// works in it, and folds once it goes on, unless the user chose.

// rowKind is what a row of the transcript's list shows.
type rowKind uint8

const (
	rowItem   rowKind = iota // an item on its own
	rowGroup                 // the line of a group of steps
	rowStep                  // a step of an open group
	rowStatus                // how the turn goes, after the items
)

// tRow is a row of the transcript's list: an item, or the group of
// steps items[item:end].
type tRow struct {
	kind      rowKind
	item, end int
	live      bool // the group the agent works in
	open      bool
}

// standalone are the tools that show on their own rather than as a step:
// a subagent, a question, a plan.
var standalone = map[string]bool{"Agent": true, "Task": true, "AskUserQuestion": true, "ExitPlanMode": true}

// isStep reports whether an item folds into a group of steps.
func isStep(it *transcript.Item) bool {
	return it.Kind == transcript.Thinking || it.Kind == transcript.Tool && !standalone[it.ToolName]
}

// transcriptRows lays a chat's items out as the rows of its list, in
// ch.rows, which it reuses.
func (a *app) transcriptRows(ch *chat) []tRow {
	items := ch.tr.Items
	rows := ch.rows[:0]
	for i := 0; i < len(items); {
		if !isStep(items[i]) {
			rows = append(rows, tRow{kind: rowItem, item: i, end: i + 1})
			i++
			continue
		}
		j := i + 1
		for j < len(items) && isStep(items[j]) {
			j++
		}
		if j == i+1 && items[i].Kind == transcript.Thinking {
			// A thought alone is its own line, not a group of one that
			// says Thought twice; it keeps the key of the group it becomes
			// as a step follows it.
			rows = append(rows, tRow{kind: rowItem, item: i, end: j})
			i = j
			continue
		}
		live := j == len(items) && ch.busy()
		open := live
		if v, ok := ch.groups[items[i]]; ok {
			open = v
		}
		for k := i; k < j && !open; k++ {
			if ch.open[items[k]] {
				// A step the user opened keeps its group open, after
				// it folds too.
				open = true
				if ch.groups == nil {
					ch.groups = map[*transcript.Item]bool{}
				}
				ch.groups[items[i]] = true
			}
		}
		rows = append(rows, tRow{kind: rowGroup, item: i, end: j, live: live, open: open})
		if open {
			for k := i; k < j; k++ {
				rows = append(rows, tRow{kind: rowStep, item: k, end: j})
			}
		}
		i = j
	}
	rows = append(rows, tRow{kind: rowStatus})
	ch.rows = rows
	return rows
}

// rowKey is a row's key in the list: its item's, or for a group's line,
// its first item's and one, since items are aligned.
func rowKey(items []*transcript.Item, r tRow) any {
	switch r.kind {
	case rowStatus:
		return "status"
	case rowGroup:
		return itemKey(items[r.item]) + 1
	case rowItem:
		if items[r.item].Kind == transcript.Thinking {
			return itemKey(items[r.item]) + 1
		}
	}
	return itemKey(items[r.item])
}

// rowGap is the room above the row r: a turn stands apart, the user's
// message apart from the reply, and the parts of a reply close.
func rowGap(items []*transcript.Item, rows []tRow, r int) float32 {
	if r == 0 {
		return 0
	}
	row, prev := rows[r], rows[r-1]
	if row.kind == rowStep {
		return 2
	}
	last := items[prev.end-1]
	if prev.kind == rowStep {
		last = items[prev.item]
	}
	// A message of the user's ends in the row of its actions, which
	// stands for the room under it.
	if last.Kind == transcript.User {
		return 4
	}
	if row.kind == rowStatus {
		return 8
	}
	it := items[row.item]
	switch {
	case it.Kind == transcript.User:
		return 32
	case it.Kind == transcript.Done:
		return 4
	case it.Kind == transcript.Error:
		return 16
	case it.Kind == transcript.Text && last.Kind == transcript.Text:
		return 16
	}
	return 8
}

// px is a size of Qoder's chat, made for its 14 of text, in this one's.
func (a *app) px(v float32) float32 { return v * a.settings.FontSize / 14 }

// groupHead is the line of a group of steps: a badge counting its tools,
// which turns into an arrow under the pointer, and what it did.
func (a *app) groupHead(c *ui.Context, ch *chat, items []*transcript.Item, r tRow) {
	p := a.pal
	steps := items[r.item:r.end]
	summary := a.groupSummary(ch, steps, r.live, r.open)
	tools := 0
	for _, it := range steps {
		if it.Kind == transcript.Tool {
			tools++
		}
	}
	b := ui.ButtonBase(c).MinHeight(32).Padding(6, 0).Gap(8).AlignItems(ui.Center).Justify(ui.Start).
		Label(summary).Expanded(r.open)
	hover := b.Hovered()
	progress := b.Animate("open", b2f(r.open), 150*time.Millisecond)
	col := p.faint
	if hover {
		col = p.muted
	}
	b.Children(func() {
		ui.Box(c).Size(20, 20).Radius(6).Border(1, p.border).Background(p.base).Center().Shrink(0).
			Shadow(0, 1, 2, 0, ui.RGBA(0, 0, 0, 0.06)).Children(func() {
			if r.live && !hover {
				ui.Spinner(c).Size(12, 12)
				return
			}
			if tools > 0 && !r.open && !hover {
				ui.Text(c, strconv.Itoa(tools)).Font(a.settings.CodeFontFamily).FontSize(10).TextColor(col).FontFeatures("tnum")
				return
			}
			ui.Icon(c, iconChevronRight).FontSize(12).TextColor(col).Rotate(90 * progress)
		})
		// What failed, in the color of a failure, to find at a glance.
		head, failed, ok := strings.Cut(summary, ", ")
		if !ok || !strings.HasSuffix(failed, " failed") {
			t := ui.Text(c, summary).FontSize(a.px(13)).TextColor(col).SingleLine().Shrink(1).MinWidth(0)
			if r.live && !r.open {
				a.glinting(c, t)
			}
			return
		}
		ui.RichText(c, ui.Span{Text: head + ", "}, ui.Span{Text: failed, Color: p.danger.Alpha(0.85)}).
			FontSize(a.px(13)).TextColor(col).SingleLine().Grow(1).Shrink(1).MinWidth(0)
	})
	if b.Clicked() {
		if ch.groups == nil {
			ch.groups = map[*transcript.Item]bool{}
		}
		ch.groups[steps[0]] = !r.open
		if r.open {
			// Folding a group folds its steps.
			for _, it := range steps {
				delete(ch.open, it)
			}
		}
	}
}

// groupSummary says what a group of steps does, or did.
func (a *app) groupSummary(ch *chat, steps []*transcript.Item, live, open bool) string {
	if live {
		if open {
			return "Running"
		}
		for i := len(steps) - 1; i >= 0; i-- {
			it := steps[i]
			if it.Kind == transcript.Tool && !it.Finished {
				return a.runningSummary(it)
			}
		}
		if last := steps[len(steps)-1]; last.Kind == transcript.Thinking && last.Streaming {
			return "Thinking"
		}
		return "Running"
	}
	tools, failed := 0, 0
	for _, it := range steps {
		if it.Kind == transcript.Tool {
			tools++
			if a.toolStatus(ch, it) == toolFailed {
				failed++
			}
		}
	}
	if tools == 0 {
		return "Thought"
	}
	s := "Ran " + plural(tools, "tool")
	if failed > 0 {
		s += fmt.Sprintf(", %d failed", failed)
	}
	return s
}

func plural(n int, what string) string {
	if n == 1 {
		return "1 " + what
	}
	return strconv.Itoa(n) + " " + what + "s"
}

// runningSummary says what a tool that runs does.
func (a *app) runningSummary(it *transcript.Item) string {
	s := "Calling " + toolTitle(it.ToolName)
	switch {
	case it.ToolName == "Bash":
		s = "Terminal command running"
	case toolLabels[it.ToolName] != "":
		s = toolLabels[it.ToolName] + " in progress"
	}
	in := it.Input
	var detail string
	switch it.ToolName {
	case "Bash":
		detail = oneLine(str(in, "command"))
	case "Grep", "Glob":
		detail = str(in, "pattern")
	default:
		if path := str(in, "file_path", "notebook_path", "path"); path != "" {
			detail = filepath.Base(path)
		} else {
			detail = oneLine(str(in, "query", "url", "skill", "prompt", "description"))
		}
	}
	if detail != "" {
		s += " · " + detail
	}
	return s
}

// toolLabels name what tools do, as Qoder's.
var toolLabels = map[string]string{
	"Read":         "Read file",
	"Write":        "Write file",
	"Edit":         "Edit file",
	"MultiEdit":    "Edit file",
	"NotebookEdit": "Edit notebook",
	"Grep":         "Search content",
	"Glob":         "Find files",
	"LS":           "List directory",
	"WebFetch":     "Open webpage",
	"WebSearch":    "Search web",
	"TodoWrite":    "Update todos",
	"Skill":        "Use skill",
	"Agent":        "Subagent",
	"Task":         "Subagent",
	"TaskCreate":   "Add task",
	"TaskUpdate":   "Update task",
	"mcp_get":      "Look up tool",
	"mcp_call":     "Call tool",
}

type toolState uint8

const (
	toolRunning toolState = iota
	toolDone
	toolFailed
)

// toolStatus is how a tool's call went: it runs while the turn does and
// no result came, and failed without one once the turn ended.
func (a *app) toolStatus(ch *chat, it *transcript.Item) toolState {
	switch {
	case it.IsError:
		return toolFailed
	case it.Finished:
		return toolDone
	case ch.busy():
		return toolRunning
	}
	return toolFailed
}

// toolName is what a tool's line calls it.
func toolName(it *transcript.Item, st toolState) string {
	if it.ToolName == "Bash" {
		return [...]string{"Terminal command running", "Terminal command ran", "Terminal command failed"}[st]
	}
	if it.ToolName == "mcp_call" {
		// The tool it calls.
		callee, _ := agent.MCPCallee(it.ToolName, it.Input)
		if _, tool, ok := mcpTool(callee); ok {
			return tool
		}
	}
	if l := toolLabels[it.ToolName]; l != "" {
		return l
	}
	return toolTitle(it.ToolName)
}

// fileBadge is the name of the file a tool reads or writes, which its
// line shows apart, else "".
func fileBadge(it *transcript.Item) string {
	switch it.ToolName {
	case "Read", "Write", "Edit", "MultiEdit", "NotebookEdit":
		if path := str(it.Input, "file_path", "notebook_path", "path"); path != "" {
			return filepath.Base(path)
		}
	}
	return ""
}

// toolIntent and toolDetail are what follow a tool's name on its line:
// why it runs, and what on, as a command or a pattern.
func (a *app) toolIntent(it *transcript.Item) string {
	in := it.Input
	switch it.ToolName {
	case "Agent", "Task":
		s := str(in, "description", "prompt")
		if it.Steps > 0 {
			s += fmt.Sprintf(" · %s", plural(it.Steps, "step"))
			if !it.Finished && it.Activity != "" {
				s += ", " + it.Activity
			}
		}
		return oneLine(s)
	}
	return oneLine(str(in, "_intent", "intent", "reason", "description"))
}

func (a *app) toolDetail(it *transcript.Item) string {
	in := it.Input
	if in == nil {
		return ""
	}
	rel := a.displayPath
	join := func(pattern, path string) string {
		if path != "" {
			return pattern + " · " + rel(path)
		}
		return pattern
	}
	if server, _, ok := mcpTool(it.ToolName); ok {
		return server
	}
	switch it.ToolName {
	case "mcp_call", "mcp_get":
		callee, _ := agent.MCPCallee(it.ToolName, in)
		server, tool, _ := mcpTool(callee)
		if it.ToolName == "mcp_get" && tool != "" {
			return tool + " · " + server
		}
		return server
	case "Bash":
		return oneLine(str(in, "command"))
	case "Read", "Write", "Edit", "MultiEdit", "NotebookEdit", "Agent", "Task":
		return ""
	case "Grep", "Glob":
		return join(str(in, "pattern"), str(in, "path"))
	case "LS":
		return rel(str(in, "path"))
	case "WebFetch":
		return str(in, "url")
	case "WebSearch":
		return str(in, "query")
	case "Skill":
		return str(in, "skill", "name")
	case "TaskCreate":
		return str(in, "subject")
	case "TaskUpdate":
		return a.taskUpdateDetail(it)
	}
	if s := a.toolSummary(it); s != a.toolIntent(it) {
		return s
	}
	return ""
}

// stepMark is the mark of a step's state: a spinner while it runs, a
// green check once done, a red cross if it failed.
func (a *app) stepMark(c *ui.Context, st toolState) {
	p := a.pal
	box := ui.Box(c).Size(12, 12).Center().Shrink(0)
	// The box stays as the step runs and ends, so its check or its cross
	// pops in as it ends; a step done before it showed shows done at once.
	target := float32(1)
	if st == toolRunning {
		target = 0.4
	}
	s := box.AnimateTo("end", target, pop)
	box.Children(func() {
		switch st {
		case toolRunning:
			ui.Spinner(c).Size(12, 12)
		case toolDone:
			ui.Icon(c, iconCheckCircle).FontSize(12).TextColor(p.success).Scale(s, s)
		default:
			ui.Icon(c, iconXCircle).FontSize(12).TextColor(p.danger).Scale(s, s)
		}
	})
}

// toolRow shows a tool's call as a line, Qoder's ToolInvocationCard: its
// state, what it does, the file it is on, why and on what; opened, its
// details grow under it.
func (a *app) toolRow(c *ui.Context, ch *chat, it *transcript.Item) {
	p := a.pal
	st := a.toolStatus(ch, it)
	open := ch.open[it]
	name := toolName(it, st)
	can := a.hasDetails(it)
	head := ui.ButtonBase(c).MinHeight(24).Padding(2, 0).Gap(8).AlignItems(ui.Center).Justify(ui.Start).Label(name).
		Expanded(open)
	progress := head.Animate("open", b2f(open), 200*time.Millisecond)
	head.Children(func() {
		a.stepMark(c, st)
		t := ui.Text(c, name).FontSize(a.px(13)).TextColor(p.muted).Shrink(0)
		if st == toolRunning {
			a.glinting(c, t)
		}
		if badge := fileBadge(it); badge != "" {
			ui.Box(c).Padding(0, 6).Radius(4).Border(1, p.border).Background(p.base).Shrink(1).MinWidth(0).
				Tooltip(str(it.Input, "file_path", "notebook_path", "path")).Children(func() {
				ui.Text(c, badge).FontSize(11).LineHeight(18.0 / 11).TextColor(p.faint).SingleLine()
			})
		}
		var spans []ui.Span
		// The row's gap stands before the first dot, a space after each.
		sep := func() ui.Span {
			if len(spans) == 0 {
				return ui.Span{Text: "· ", Color: p.quiet}
			}
			return ui.Span{Text: " · ", Color: p.quiet}
		}
		if s := a.toolIntent(it); s != "" {
			spans = append(spans, sep(), ui.Span{Text: s, Color: p.faint})
		}
		if s := a.toolDetail(it); s != "" {
			spans = append(spans, sep(), ui.Span{Text: s, Color: p.quiet})
		}
		if len(spans) > 0 {
			ui.RichText(c, spans...).FontSize(a.px(13)).SingleLine().Grow(1).Shrink(1).MinWidth(0)
		}
	})
	if head.Clicked() && can {
		ch.open[it] = !open
	}
	if !can || !open && progress == 0 {
		return
	}
	unfold(c, progress, func() ui.Element {
		return ui.Column(c).Shrink(0).Padding(4, 0, 2, 20).Children(func() { a.toolDetails(c, it, st) })
	})
}

// unfold shows what body makes under a fold that opens by progress, as
// tall and as opaque as that part of it.
func unfold(c *ui.Context, progress float32, body func() ui.Element) {
	clip := ui.Column(c).Shrink(0)
	var inner ui.Element
	clip.Children(func() { inner = body() })
	if progress < 1 {
		clip.ClipY().Height(progress * inner.Bounds().H).Opacity(progress)
	}
}

// hasDetails reports whether a tool's line opens.
func (a *app) hasDetails(it *transcript.Item) bool {
	switch it.ToolName {
	case "Edit", "Write":
		return it.Input != nil
	}
	return it.Input != nil || it.InputJSON != "" || it.Output != ""
}

// maxDetailLines is how much of a tool's input or output its details
// show, which scroll.
const maxDetailLines = 200

// toolDetails are a tool's line opened: an edit's diff in a card, a
// command as in a terminal, else what it was asked and what it gave, on a
// fill in code's small type.
func (a *app) toolDetails(c *ui.Context, it *transcript.Item, st toolState) {
	p := a.pal
	s := a.settings
	size := max(s.CodeFontSize-1.5, 9)
	mono := func(text string, col ui.Color) {
		lines := strings.Split(strings.TrimRight(text, "\n"), "\n")
		more := 0
		if len(lines) > maxDetailLines {
			more, lines = len(lines)-maxDetailLines, lines[:maxDetailLines]
		}
		ui.Text(c, strings.Join(lines, "\n")).Font(s.CodeFontFamily).FontSize(size).LineHeight(18.0 / 11).
			TextColor(col).Selectable()
		if more > 0 {
			ui.Text(c, fmt.Sprintf("… %d more lines", more)).Font(s.CodeFontFamily).FontSize(size).TextColor(p.quiet)
		}
	}
	outColor := p.faint
	if st == toolFailed {
		outColor = p.danger
	}
	in := it.Input
	var read *readFile
	if it.ToolName == "Read" && !it.IsError {
		read = a.readOf(it)
	}
	switch {
	case (it.ToolName == "Edit" || it.ToolName == "Write") && in != nil:
		e := a.itemEdit(it)
		// Framed as the command and the file read beside it, and headed
		// as the card that asked for it.
		ui.Column(c).Radius(8).Border(1, p.hairline).Background(p.base).Clip().Children(func() {
			ui.Row(c).Height(32).Padding(0, 12).Gap(8).AlignItems(ui.Center).BorderWidth(0, 0, 1, 0).BorderColor(p.hairline).
				Children(func() {
					ui.Icon(c, iconFile).FontSize(12).TextColor(p.faint).Shrink(0)
					ui.Text(c, a.displayPath(str(in, "file_path"))).FontSize(12).TextColor(p.faint).SingleLine().Grow(1).Shrink(1)
					ui.Text(c, fmt.Sprintf("+%d", e.add)).FontSize(12).TextColor(p.added).FontFeatures("tnum")
					ui.Text(c, fmt.Sprintf("−%d", e.del)).FontSize(12).TextColor(p.removed).FontFeatures("tnum")
				})
			a.editRowsView(c, e, true)
		})
		if it.IsError && it.Output != "" {
			ui.Column(c).Padding(4, 0, 0).Children(func() { mono(it.Output, p.danger) })
		}
	case it.ToolName == "Read" && !it.IsError && read != nil:
		a.readView(c, read)
	case it.ToolName == "Bash" && in != nil:
		// As in a terminal: the prompt and the command, bright, over its
		// output. Its description is already on the line above.
		ui.Scroll(c).MaxHeight(400).Radius(8).Background(p.fill3).Border(1, p.hairline).Children(func() {
			ui.Column(c).Padding(8, 12).Gap(6).Children(func() {
				ui.RichText(c,
					ui.Span{Text: "$ ", Color: p.accent},
					ui.Span{Text: strings.TrimSpace(str(in, "command")), Color: p.muted},
				).Font(s.CodeFontFamily).FontSize(size).LineHeight(18.0 / 11).Selectable()
				if it.Output != "" {
					mono(it.Output, outColor)
				}
			})
		})
	default:
		input := it.InputJSON
		if in != nil {
			input = prettyJSON(in)
		}
		fields := flatFields(in)
		ui.Column(c).Radius(8).Background(p.fill3).Border(1, p.hairline).Clip().Children(func() {
			label := func(text string) {
				ui.Text(c, text).FontSize(11).FontWeight(500).TextColor(p.quiet).Padding(8, 12, 2)
			}
			switch {
			case len(fields) > 0:
				// A flat input reads as its fields, a name beside each value.
				label("Input")
				ui.Scroll(c).MaxHeight(200).Padding(2, 12, 8).Gap(4).Children(func() {
					for i, f := range fields {
						ui.Row(c.Key(i)).Gap(12).AlignItems(ui.Start).Children(func() {
							ui.Text(c, f[0]).Font(s.CodeFontFamily).FontSize(size).LineHeight(18.0 / 11).TextColor(p.quiet).
								MinWidth(72).Shrink(0)
							ui.Column(c).Grow(1).MinWidth(0).Children(func() { mono(f[1], p.muted) })
						})
					}
				})
			case input != "" && input != "{}":
				label("Input")
				ui.Scroll(c).MaxHeight(200).Padding(0, 12, 8).Children(func() { mono(input, p.faint) })
			}
			if it.Output != "" {
				if len(fields) > 0 || input != "" && input != "{}" {
					ui.Box(c).Height(1).Background(p.border)
				}
				label("Response")
				ui.Scroll(c).MaxHeight(240).Padding(0, 12, 8).Children(func() { mono(it.Output, outColor) })
			}
		})
	}
}

// thinkingRow is the agent's thinking as a step: Thinking while it
// streams, Thought once done, opening into its text along a rule.
func (a *app) thinkingRow(c *ui.Context, ch *chat, it *transcript.Item) {
	p := a.pal
	open := ch.open[it]
	text := strings.TrimSpace(it.Text)
	label := "Thought"
	st := toolDone
	if it.Streaming {
		label, st = "Thinking", toolRunning
	}
	head := ui.ButtonBase(c).MinHeight(28).Padding(4, 0).Gap(8).AlignItems(ui.Center).Justify(ui.Start).Label(label).
		Expanded(open)
	progress := head.Animate("open", b2f(open), 200*time.Millisecond)
	col := p.faint
	if head.Hovered() && text != "" {
		col = p.muted
	}
	head.Children(func() {
		a.stepMark(c, st)
		t := ui.Text(c, label).FontSize(a.px(13)).TextColor(col)
		if it.Streaming {
			a.glinting(c, t)
		}
	})
	if head.Clicked() && text != "" {
		ch.open[it] = !open
	}
	if text == "" || !open && progress == 0 {
		return
	}
	unfold(c, progress, func() ui.Element {
		return ui.Column(c).Shrink(0).Padding(0, 0, 4, 6).Children(func() {
			ui.Column(c).BorderWidth(0, 0, 0, 1).BorderColor(p.border).Padding(0, 8, 0, 16).Children(func() {
				ui.Column(c).Gap(4).Selectable().Children(func() {
					for i, b := range a.blocks(it) {
						ui.Column(c.Key(i)).Children(func() { a.mdBlock(c, b, mdStyle{small: true}) })
					}
				})
			})
		})
	})
}

// stepView is a step of an open group, along the group's rule.
func (a *app) stepView(c *ui.Context, ch *chat, it *transcript.Item) {
	if it.Kind == transcript.Thinking {
		a.thinkingRow(c, ch, it)
		return
	}
	a.toolRow(c, ch, it)
}

// planView shows the plan of an ExitPlanMode call in a card of its own.
func (a *app) planView(c *ui.Context, ch *chat, it *transcript.Item) {
	p := a.pal
	ui.Column(c).Radius(12).Border(1, p.border).Background(p.base).Clip().Children(func() {
		ui.Row(c).MinHeight(36).Padding(0, 12).Gap(8).AlignItems(ui.Center).BorderWidth(0, 0, 1, 0).BorderColor(p.border).
			Children(func() {
				a.stepMark(c, a.toolStatus(ch, it))
				ui.Text(c, "Plan").FontSize(a.px(13)).FontWeight(600).TextColor(p.text)
			})
		ui.Column(c).Padding(12, 16).Children(func() { a.markdownView(c, a.planBlocks(it), false, false) })
	})
}

// readFile is what a Read call gave: the file's lines, numbered, and
// their text highlighted as the file's language.
type readFile struct {
	path  string
	nums  string
	spans []ui.Span
	// lines says which lines they are, of how many.
	lines string
	more  int // lines left out
}

// readEntry is a Read call's file as read at a Rev of its item.
type readEntry struct {
	rev int
	r   *readFile
}

// readOf reads the result of a Read call, kept by item until it changes;
// nil when it is not a file's lines.
func (a *app) readOf(it *transcript.Item) *readFile {
	a.cache.colored(a.pal)
	if e, ok := a.cache.reads[it]; ok && e.rev == it.Rev {
		return e.r
	}
	var rf *readFile
	if r, ok := agent.DecodeRead(it.Structured, it.Output); ok {
		rf = &readFile{path: str(it.Input, "file_path", "notebook_path", "path")}
		if rf.path == "" {
			rf.path = r.Path
		}
		code := strings.Split(strings.TrimSuffix(r.Content, "\n"), "\n")
		n := len(code)
		if n > maxDetailLines {
			rf.more, code = n-maxDetailLines, code[:maxDetailLines]
		}
		nums := make([]string, len(code))
		for i := range code {
			nums[i] = strconv.Itoa(r.StartLine + i)
			code[i] = strings.ReplaceAll(code[i], "\t", "    ")
		}
		rf.nums = strings.Join(nums, "\n")
		rf.lines = plural(n, "line")
		switch {
		case r.Whole():
		case r.TotalLines > 0:
			rf.lines = fmt.Sprintf("Lines %d–%d of %d", r.StartLine, r.StartLine+n-1, r.TotalLines)
		default:
			rf.lines = fmt.Sprintf("Lines %d–%d", r.StartLine, r.StartLine+n-1)
		}
		rf.spans = a.codeSpans(highlight.LexOrPlain(highlight.Lexer(rf.path), strings.Join(code, "\n")))
	}
	if len(a.cache.reads) > 400 {
		clear(a.cache.reads)
	}
	a.cache.reads[it] = readEntry{it.Rev, rf}
	return rf
}

// readView shows the file a Read call gave as the file it is: its path
// over its lines, numbered and highlighted.
func (a *app) readView(c *ui.Context, r *readFile) {
	p := a.pal
	s := a.settings
	size := max(s.CodeFontSize-1.5, 9)
	ui.Column(c).Radius(8).Border(1, p.hairline).Background(p.fill3).Clip().Children(func() {
		ui.Row(c).Height(30).Padding(0, 12).Gap(8).AlignItems(ui.Center).BorderWidth(0, 0, 1, 0).BorderColor(p.hairline).
			Children(func() {
				ui.Icon(c, iconFile).FontSize(12).TextColor(p.faint)
				ui.Text(c, a.displayPath(r.path)).FontSize(12).TextColor(p.muted).SingleLine().Grow(1).Shrink(1).MinWidth(0)
				ui.Text(c, r.lines).FontSize(11.5).TextColor(p.quiet).FontFeatures("tnum").Shrink(0)
			})
		ui.Scroll(c).MaxHeight(320).Children(func() {
			ui.Row(c).Padding(8, 0).Children(func() {
				ui.Text(c, r.nums).Font(s.CodeFontFamily).FontSize(size).LineHeight(18.0/11).TextColor(p.quiet).
					TextAlign(ui.End).FontFeatures("tnum").Padding(0, 12).Shrink(0)
				ui.ScrollHorizontal(c).Grow(1).MinWidth(0).Children(func() {
					ui.RichText(c, r.spans...).Font(s.CodeFontFamily).FontSize(size).LineHeight(18.0/11).NoWrap().
						TextColor(p.text).Padding(0, 12, 0, 0).Selectable()
				})
			})
			if r.more > 0 {
				ui.Text(c, fmt.Sprintf("… %d more lines", r.more)).Font(s.CodeFontFamily).FontSize(size).
					TextColor(p.quiet).Padding(0, 12, 8)
			}
		})
	})
}

// displayPath is a path as short as it reads: in the project, from its
// folder, else from ~.
func (a *app) displayPath(path string) string {
	if a.proj != nil {
		if rel, err := filepath.Rel(a.proj.root, path); err == nil && rel != "." && !strings.HasPrefix(rel, "..") {
			return rel
		}
	}
	return shortenHome(path)
}

// flatFields are a tool's input as its fields, names and values, when
// each value is a string, a number or a boolean; nil otherwise.
func flatFields(in map[string]any) [][2]string {
	if len(in) == 0 || len(in) > 12 {
		return nil
	}
	keys := slices.Sorted(maps.Keys(in))
	out := make([][2]string, 0, len(keys))
	for _, k := range keys {
		var v string
		switch x := in[k].(type) {
		case string:
			v = x
		case float64:
			v = strconv.FormatFloat(x, 'f', -1, 64)
		case bool:
			v = strconv.FormatBool(x)
		case nil:
			continue
		default:
			return nil
		}
		out = append(out, [2]string{k, v})
	}
	return out
}
