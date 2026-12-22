package main

import (
	"bytes"
	"fmt"
	"hash/fnv"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/egoist/mygo/ui"

	"qogo/internal/git"
	"qogo/internal/highlight"
	"qogo/internal/linediff"
)

// gitState is what the app knows of a project's Git work tree: its
// status, read again in the background, and the diff of the file chosen.
type gitState struct {
	repo    *git.Repo
	opened  bool // tried to open the work tree
	noRepo  bool
	stale   bool
	reading bool
	readAt  time.Time
	status  *git.Status
	branch  string
	err     string

	// lines counts what each changed file adds and removes, read again
	// only once linesOf, the files' sizes and times, changes.
	lines   map[string]git.Lines
	linesOf uint64

	chosen string // the file whose diff shows
	diff   *fileDiff
	list   ui.ListState
	// diffList is the place in the diff shown, kept as it is read again.
	diffList ui.ListState
}

// fileDiff is a file's changes, as rows to show.
type fileDiff struct {
	path   string
	rows   []diffRow
	binary bool
	err    string
	add    int
	del    int
	// width is the length of its longest line, in characters.
	width int
	// spans are its rows' text colored in the palette pal, made as they
	// show.
	pal   *palette
	spans [][]ui.Span
	// read is what the diff was read of, to read it again only once that
	// changes.
	read diffSource
}

// diffSource is what a file's diff depends on: the commit compared with,
// the file's state in Git, and its size and time in the work tree.
type diffSource struct {
	head  string
	entry git.Entry
	size  int64
	mod   time.Time
}

// sourceOf is what the diff of path read now would depend on.
func sourceOf(path string, st *git.Status) diffSource {
	var src diffSource
	if st != nil {
		src.head = st.Head
	}
	if e := entryOf(st, path); e != nil {
		src.entry = *e
	}
	if info, err := os.Stat(path); err == nil {
		src.size, src.mod = info.Size(), info.ModTime()
	}
	return src
}

type diffRow struct {
	kind   byte // ' ', '-', '+', '@' for a header of a run of changes
	old    int  // the line's number in the old text, from 1, 0 for none
	new    int
	text   string
	tokens []highlight.Token
	skip   int // how many lines a '@' row leaves out
}

// gitPoll is how often the status is read again while the panel shows
// the changes.
const gitPoll = 3 * time.Second

// gitChanged reads the status of the project shown again soon.
func (a *app) gitChanged() {
	if a.proj != nil {
		a.proj.git.stale = true
	}
}

// refreshGit reads the status of the project shown again in the
// background when it may have changed: after a turn, and every few
// seconds while the changes show.
func (a *app) refreshGit() {
	if a.proj == nil {
		return
	}
	g := &a.proj.git
	if g.reading || g.noRepo {
		return
	}
	showing := a.window.PanelOpen && a.window.PanelTab != "terminal"
	if !g.stale && !(showing && time.Since(g.readAt) > gitPoll) {
		return
	}
	g.stale, g.reading, g.readAt = false, true, time.Now()
	root, repo, chosen, prev := a.proj.root, g.repo, g.chosen, g.diff
	prevLines, prevLinesOf := g.lines, g.linesOf
	go func() {
		var err error
		if repo == nil {
			repo, err = git.Open(root)
		}
		var st *git.Status
		if err == nil {
			st, err = repo.Status()
		}
		var d *fileDiff
		// The diff shown stays while what it was read of does, rather
		// than read, lexed and compared again each poll.
		if err == nil && chosen != "" && (prev == nil || prev.path != chosen || prev.err != "" ||
			prev.read != sourceOf(chosen, st)) {
			d = readDiff(repo, chosen, st)
		}
		lines, linesOf := prevLines, prevLinesOf
		if err == nil {
			if sig := changesSignature(st); lines == nil || sig != linesOf {
				lines, linesOf = countLines(repo, st), sig
			}
		}
		a.post(func() {
			g.reading = false
			if repo == nil {
				g.noRepo = true
				return
			}
			g.repo = repo
			if err != nil {
				g.err = err.Error()
				return
			}
			g.err = ""
			g.status = st
			g.branch = st.Branch
			g.lines, g.linesOf = lines, linesOf
			if d != nil && g.chosen == d.path {
				g.diff = d
			}
			if g.chosen != "" && entryOf(st, g.chosen) == nil {
				g.chosen, g.diff = "", nil
			}
			if g.chosen == "" && len(st.Entries) > 0 {
				a.chooseChange(g, st.Entries[0].Path)
			}
		})
		a.invalidate()
	}()
}

// changesSignature sums up what the changed files' counts depend on:
// HEAD, and each file's state, size and time.
func changesSignature(st *git.Status) uint64 {
	h := fnv.New64a()
	io.WriteString(h, st.Head)
	for _, e := range st.Entries {
		src := sourceOf(e.Path, nil)
		fmt.Fprintf(h, "\x00%s\x00%c%c%d %d", e.Path, e.X, e.Y, src.size, src.mod.UnixNano())
	}
	return h.Sum64()
}

// countLines counts the lines each changed file adds and removes: as Git
// counts them, and every line of a file it does not track yet.
func countLines(repo *git.Repo, st *git.Status) map[string]git.Lines {
	lines, err := repo.NumStat()
	if err != nil {
		// Before the first commit, nothing is counted against HEAD.
		lines = map[string]git.Lines{}
	}
	for _, e := range st.Entries {
		if !e.Untracked() {
			continue
		}
		info, err := os.Stat(e.Path)
		if err != nil || !info.Mode().IsRegular() || info.Size() > 4<<20 {
			continue
		}
		data, err := os.ReadFile(e.Path)
		if err != nil {
			continue
		}
		if bytes.IndexByte(data, 0) >= 0 {
			lines[e.Path] = git.Lines{Binary: true}
			continue
		}
		n := bytes.Count(data, []byte{'\n'})
		if len(data) > 0 && data[len(data)-1] != '\n' {
			n++
		}
		lines[e.Path] = git.Lines{Add: n}
	}
	return lines
}

func entryOf(st *git.Status, path string) *git.Entry {
	if st == nil {
		return nil
	}
	for i := range st.Entries {
		if st.Entries[i].Path == path {
			return &st.Entries[i]
		}
	}
	return nil
}

// chooseChange shows the diff of a changed file of g's work tree.
func (a *app) chooseChange(g *gitState, path string) {
	if g.chosen != path {
		g.diffList = ui.ListState{}
	}
	g.chosen = path
	if g.diff != nil && g.diff.path != path {
		g.diff = nil
	}
	repo, st := g.repo, g.status
	if repo == nil {
		return
	}
	go func() {
		d := readDiff(repo, path, st)
		a.post(func() {
			if g.chosen == path {
				g.diff = d
			}
		})
	}()
}

// diffContext is how many unchanged lines show around a change.
const diffContext = 3

// readDiff compares a file in the work tree with HEAD.
func readDiff(repo *git.Repo, path string, st *git.Status) *fileDiff {
	d := &fileDiff{path: path, read: sourceOf(path, st)}
	e := entryOf(st, path)
	old := ""
	if e == nil || !e.Untracked() {
		text, ok, err := repo.Show("HEAD", path)
		if err != nil {
			d.err = err.Error()
			return d
		}
		if ok {
			old = text
		}
	}
	data, err := os.ReadFile(path)
	if err != nil && !os.IsNotExist(err) {
		d.err = err.Error()
		return d
	}
	if bytes.IndexByte(data, 0) >= 0 || strings.IndexByte(old, 0) >= 0 {
		d.binary = true
		return d
	}
	new := strings.ReplaceAll(string(data), "\r\n", "\n")
	olds, news := splitLines(old), splitLines(new)
	lexer := highlight.Lexer(path)
	var oldLex, newLex []highlight.Line
	if lexer != nil && len(olds)+len(news) < 20000 {
		oldLex, newLex = highlight.Lex(lexer, old), highlight.Lex(lexer, new)
	}
	tok := func(lines []highlight.Line, i int) []highlight.Token {
		if i < len(lines) {
			return lines[i].Tokens
		}
		return nil
	}
	hunks := linediff.Hunks(olds, news)
	// shown is how many of the old lines the rows have shown or passed.
	shown := 0
	for hi, h := range hunks {
		start := max(h.A-diffContext, shown)
		if start > shown {
			// Lines left out.
			d.rows = append(d.rows, diffRow{kind: '@', skip: start - shown})
		}
		for i := start; i < h.A; i++ {
			j := i - h.A + h.B
			d.rows = append(d.rows, diffRow{kind: ' ', old: i + 1, new: j + 1, text: olds[i], tokens: tok(oldLex, i)})
		}
		for k := 0; k < h.ALen; k++ {
			i := h.A + k
			d.rows = append(d.rows, diffRow{kind: '-', old: i + 1, text: olds[i], tokens: tok(oldLex, i)})
		}
		for k := 0; k < h.BLen; k++ {
			j := h.B + k
			d.rows = append(d.rows, diffRow{kind: '+', new: j + 1, text: news[j], tokens: tok(newLex, j)})
		}
		d.add += h.BLen
		d.del += h.ALen
		end := min(h.A+h.ALen+diffContext, len(olds))
		if hi+1 < len(hunks) {
			end = min(end, hunks[hi+1].A)
		}
		for i := h.A + h.ALen; i < end; i++ {
			j := i - h.A - h.ALen + h.B + h.BLen
			d.rows = append(d.rows, diffRow{kind: ' ', old: i + 1, new: j + 1, text: olds[i], tokens: tok(oldLex, i)})
		}
		shown = max(end, h.A+h.ALen)
	}
	if shown < len(olds) && len(hunks) > 0 {
		d.rows = append(d.rows, diffRow{kind: '@', skip: len(olds) - shown})
	}
	for _, r := range d.rows {
		d.width = max(d.width, textWidth(r.text))
	}
	return d
}

// changesView is the panel's tab of the project's changes: the files
// that differ from HEAD over the diff of the one chosen.
func (a *app) changesView(c *ui.Context) {
	p := a.pal
	g := &a.proj.git
	switch {
	case g.noRepo:
		a.panelEmpty(c, iconBranch, "Not a Git repository", "The changes show for a folder under Git.")
		return
	case g.status == nil && g.err != "":
		a.panelMessage(c, g.err)
		return
	case g.status == nil:
		ui.Column(c).Grow(1).Center().Children(func() { ui.Spinner(c) })
		return
	case len(g.status.Entries) == 0:
		detail := "Nothing differs from the last commit."
		if g.branch != "" {
			detail = "Nothing differs from the last commit on " + g.branch + "."
		}
		a.panelEmpty(c, iconCheckCircle, "No changes", detail)
		return
	}
	entries := g.status.Entries
	_, h := c.Size()
	ui.List(c.Key("changed-files"), &g.list, len(entries), func(i int) {
		a.changeRow(c, entries[i])
	}).MaxHeight(max(h*0.3, 120)).Shrink(0).Padding(4, 6).BorderWidth(0, 0, 1, 0).BorderColor(p.border).
		Role(ui.RoleTabList).Label("Changed files")
	d := g.diff
	switch {
	case d == nil:
		ui.Column(c).Grow(1).Center().Children(func() {
			if g.chosen != "" {
				ui.Spinner(c)
			}
		})
	case d.err != "":
		a.panelMessage(c, d.err)
	case d.binary:
		a.panelMessage(c, "A binary file.")
	default:
		a.diffView(c, d)
	}
}

// panelEmpty is the panel with nothing to show: an icon over a title and
// a line saying why.
func (a *app) panelEmpty(c *ui.Context, icon *ui.SVG, title, detail string) {
	p := a.pal
	ui.Column(c).Grow(1).Center().Padding(24).Gap(6).Children(func() {
		ui.Box(c).Size(40, 40).Radius(12).Background(p.hover).Center().Margin(0, 0, 6).Children(func() {
			ui.Icon(c, icon).FontSize(18).TextColor(p.muted)
		})
		ui.Text(c, title).FontSize(13.5).FontWeight(600).TextColor(p.text)
		ui.Text(c, detail).FontSize(12.5).TextColor(p.muted).TextAlign(ui.Center).MaxWidth(280)
	})
}

func (a *app) panelMessage(c *ui.Context, msg string) {
	ui.Column(c).Grow(1).Center().Padding(20).Children(func() {
		ui.Text(c, msg).TextColor(a.pal.muted).TextAlign(ui.Center)
	})
}

// letterColor is the color of a changed file's letter.
func (a *app) letterColor(l byte) ui.Color {
	switch l {
	case 'A', 'U', '?':
		return a.pal.added
	case 'D':
		return a.pal.removed
	case 'C':
		return a.pal.danger
	}
	return a.pal.warning
}

// letterName says what a changed file's letter means.
func letterName(l byte) string {
	switch l {
	case 'A':
		return "Added"
	case '?', 'U':
		return "Untracked"
	case 'D':
		return "Deleted"
	case 'R':
		return "Renamed"
	case 'C':
		return "Conflicted"
	}
	return "Modified"
}

func (a *app) changeRow(c *ui.Context, e git.Entry) {
	p := a.pal
	rel := e.Path
	if r, err := filepath.Rel(a.proj.root, e.Path); err == nil {
		rel = r
	}
	g := &a.proj.git
	on := g.chosen == e.Path
	// The file shown is marked by a fill that slides from the one before.
	var row ui.Element
	marked(c, "change", on, p.active, 6, func() ui.Element {
		row = ui.ButtonBase(c).MinHeight(30).Padding(5, 8).Radius(6).Gap(8).AlignItems(ui.Center).Label(rel).
			Role(ui.RoleTab).Checked(on)
		return row
	})
	if !on && row.Hovered() {
		row.Background(p.hover)
	}
	row.Transition(hoverFade).Children(func() {
		l := e.Letter()
		col := a.letterColor(l)
		ui.Box(c).Size(16, 16).Radius(4).Background(col.Alpha(0.14)).Center().Shrink(0).Tooltip(letterName(l)).
			Children(func() { ui.Text(c, string(l)).FontSize(10).FontWeight(700).TextColor(col) })
		ui.Text(c, filepath.Base(rel)).FontSize(12.5).TextColor(p.text).SingleLine().Shrink(0)
		dir := filepath.Dir(rel)
		if dir == "." {
			dir = ""
		}
		ui.Text(c, dir).FontSize(11.5).TextColor(p.faint).SingleLine().Grow(1).Shrink(1)
		// What it adds and removes, as the diff's header counts them.
		if n, ok := g.lines[e.Path]; ok && !n.Binary && n.Add+n.Del > 0 {
			ui.Row(c).Gap(6).Shrink(0).Children(func() {
				if n.Add > 0 {
					ui.Text(c, fmt.Sprintf("+%d", n.Add)).FontSize(11.5).TextColor(p.added).FontFeatures("tnum")
				}
				if n.Del > 0 {
					ui.Text(c, fmt.Sprintf("−%d", n.Del)).FontSize(11.5).TextColor(p.removed).FontFeatures("tnum")
				}
			})
		}
	})
	if row.Clicked() {
		path := e.Path
		a.post(func() { a.chooseChange(g, path) })
	}
	row.ContextMenu(func(m *ui.Menu) {
		if a.cur != nil && m.Item("Mention in Chat").Chosen() {
			ch := a.cur
			if ch.draft != "" && !strings.HasSuffix(ch.draft, " ") {
				ch.draft += " "
			}
			ch.draft += "@" + rel + " "
			a.focusComposer = true
		}
		if m.Item("Copy Path").Chosen() {
			c.WriteClipboard(rel)
		}
		if m.Item("Reveal in Finder").Chosen() {
			a.host.reveal(e.Path)
		}
	})
}

// textWidth is how many columns a line takes, a tab four.
func textWidth(s string) int {
	n := 0
	for _, r := range s {
		switch {
		case r == '\t':
			n += 4
		case r >= 0x1100 && r <= 0xffdc:
			// Wide, as CJK.
			n += 2
		default:
			n++
		}
	}
	return n
}

// rowSpans returns the text of a diff's row i, colored by its tokens.
func (a *app) rowSpans(d *fileDiff, i int) []ui.Span {
	if d.pal != a.pal || len(d.spans) != len(d.rows) {
		d.pal, d.spans = a.pal, make([][]ui.Span, len(d.rows))
	}
	if d.spans[i] == nil {
		r := d.rows[i]
		d.spans[i] = tokenSpans(highlight.Line{Text: r.text, Tokens: r.tokens}, a.pal)
	}
	return d.spans[i]
}

// diffView shows a file's diff, a line a row, numbered on both sides.
// Only the rows in view are built, so a long diff scrolls as a short one.
func (a *app) diffView(c *ui.Context, d *fileDiff) {
	p := a.pal
	s := a.settings
	ui.Row(c).Padding(7, 12).Gap(8).AlignItems(ui.Center).BorderWidth(0, 0, 1, 0).BorderColor(p.border).Children(func() {
		rel, _ := filepath.Rel(a.proj.root, d.path)
		ui.Icon(c, iconFile).FontSize(12).TextColor(p.faint)
		ui.Text(c, rel).FontSize(12).FontWeight(600).TextColor(p.text).SingleLine().Grow(1).Shrink(1)
		ui.Text(c, "+"+itoa(d.add)).FontSize(11.5).FontWeight(500).TextColor(p.added)
		ui.Text(c, "−"+itoa(d.del)).FontSize(11.5).FontWeight(500).TextColor(p.removed)
	})
	if len(d.rows) == 0 {
		a.panelMessage(c, "No changes in the text.")
		return
	}
	numSize := s.CodeFontSize - 1
	gutter := float32(len(itoa(maxLine(d))))*numSize*0.62 + 14
	// A monospaced character is about 0.62 of its size wide.
	width := 2*gutter + 22 + float32(d.width)*s.CodeFontSize*0.62 + 28
	list := ui.List(c.Key("diff:"+d.path), &a.proj.git.diffList, len(d.rows)).Grow(1).Padding(4, 0).RowWidth(width)
	list.Rows(func(row ui.ListRow) {
		c := row.Context
		i := row.Index
		r := d.rows[i]
		line := ui.Row(c).AlignItems(ui.Center)
		var mark string
		switch r.kind {
		case '-':
			line.Background(p.removedBg)
			mark = "−"
		case '+':
			line.Background(p.addedBg)
			mark = "+"
		case '@':
			line.Height(24).Background(p.hover)
		}
		line.Children(func() {
			num := func(n int) {
				t := ""
				if n > 0 {
					t = itoa(n)
				}
				ui.Text(c, t).Font(s.CodeFontFamily).FontSize(numSize).TextColor(p.faint).FontFeatures("tnum").
					Width(gutter).TextAlign(ui.End).Shrink(0)
			}
			if r.kind == '@' {
				ui.Box(c).Width(2 * gutter).Center().Shrink(0).Children(func() {
					ui.Icon(c, iconMore).FontSize(12).TextColor(p.faint)
				})
				ui.Text(c, plural(r.skip, "unchanged line")).FontSize(11.5).TextColor(p.faint).Padding(0, 0, 0, 22)
				return
			}
			num(r.old)
			num(r.new)
			col := p.faint
			if r.kind == '+' {
				col = p.added
			} else if r.kind == '-' {
				col = p.removed
			}
			ui.Text(c, mark).Font(s.CodeFontFamily).FontSize(s.CodeFontSize).TextColor(col).Width(22).TextAlign(ui.Center).Shrink(0)
			ui.RichText(c, a.rowSpans(d, i)...).Font(s.CodeFontFamily).FontSize(s.CodeFontSize).LineHeight(1.5).
				NoWrap().TextColor(p.text).Padding(0, 12, 0, 0)
		})
	})
}

func maxLine(d *fileDiff) int {
	n := 0
	for _, r := range d.rows {
		n = max(n, r.old, r.new)
	}
	return n
}

func itoa(n int) string { return strconv.Itoa(n) }
