package main

import (
	"io/fs"
	"os/exec"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/egoist/mygo/ui"
)

// fileIndex is the files of a project, by their paths from its folder,
// listed off the main thread and again once they are a while old.
type fileIndex struct {
	mu      sync.Mutex
	files   []string
	at      time.Time
	listing bool
}

// fileIndexAge is how long a project's files are taken as listed.
const fileIndexAge = 20 * time.Second

// fileWalkLimit is how many files a folder that is no Git repository is
// walked for, at most.
const fileWalkLimit = 20000

// projectFiles returns the files of p as last listed, and lists them again
// in the background when they are old, drawing a frame once they are.
func (a *app) projectFiles(p *project) []string {
	x := &p.files
	x.mu.Lock()
	defer x.mu.Unlock()
	if !x.listing && time.Since(x.at) > fileIndexAge {
		x.listing = true
		root := p.root
		go func() {
			files := listFiles(root)
			x.mu.Lock()
			x.files, x.at, x.listing = files, time.Now(), false
			x.mu.Unlock()
			a.invalidate()
		}()
	}
	return x.files
}

// listFiles lists the files of the folder at root: those Git tracks or
// does not ignore, else those found walking it, but for hidden folders and
// the usual folders of dependencies and builds.
func listFiles(root string) []string {
	cmd := exec.Command("git", "ls-files", "--cached", "--others", "--exclude-standard", "-z")
	cmd.Dir = root
	if out, err := cmd.Output(); err == nil {
		var files []string
		for _, f := range strings.Split(string(out), "\x00") {
			if f != "" {
				files = append(files, f)
			}
		}
		slices.Sort(files)
		return slices.Compact(files)
	}
	var files []string
	filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		name := d.Name()
		if d.IsDir() {
			if p != root && (strings.HasPrefix(name, ".") || skipDirs[name]) {
				return filepath.SkipDir
			}
			return nil
		}
		if rel, err := filepath.Rel(root, p); err == nil {
			files = append(files, filepath.ToSlash(rel))
		}
		if len(files) >= fileWalkLimit {
			return filepath.SkipAll
		}
		return nil
	})
	return files
}

var skipDirs = map[string]bool{"node_modules": true, "vendor": true, "dist": true, "build": true, "target": true,
	"out": true, "__pycache__": true}

// mentionMenu is the menu of the project's files that "@" opens in the
// composer, to mention one.
type mentionMenu struct {
	sel int
	// closed is the draft Escape closed the menu for; it opens again as
	// the draft changes.
	closed string
	// done is the file chosen, which the composer writes in place of the
	// word typed.
	done string
	// start and end are the word "@…" being typed, in runes of the draft.
	start, end int
	// memo is the files matched for memoQ among memoOf, kept as the frames
	// go by with the same word and the same files.
	memo   []string
	memoQ  string
	memoOf []string
}

// mentionLimit is how many files the menu shows at most.
const mentionLimit = 50

// mentionAt finds the mention being typed at the caret of text: an "@" at
// the start of a word, and what follows it to the caret. It returns where
// the "@" is, in runes, or -1 for none.
func mentionAt(text string, caret int) (start int, query string) {
	if !strings.Contains(text, "@") {
		return -1, ""
	}
	runes := []rune(text)
	if caret < 0 || caret > len(runes) {
		return -1, ""
	}
	i := caret
	for i > 0 && !unicode.IsSpace(runes[i-1]) {
		i--
	}
	if i == caret || runes[i] != '@' {
		return -1, ""
	}
	return i, string(runes[i+1 : caret])
}

// matchFiles ranks the files that match q: its letters in order in a
// file's path, best where they make up the start of its name, then where
// they are in its name, then the shortest path. An empty q matches the
// files nearest the top.
func matchFiles(files []string, q string) []string {
	q = strings.ToLower(q)
	type hit struct {
		f     string
		score int
	}
	var hits []hit
	for _, f := range files {
		lf := strings.ToLower(f)
		base := path.Base(lf)
		score := 0
		switch {
		case q == "":
			score = strings.Count(f, "/") * 100
		case strings.HasPrefix(base, q):
			score = 0
		case strings.Contains(base, q):
			score = 1000
		case strings.Contains(lf, q):
			score = 2000
		case subsequence(lf, q):
			score = 3000
		default:
			continue
		}
		hits = append(hits, hit{f, score + len(f)})
	}
	slices.SortStableFunc(hits, func(a, b hit) int { return a.score - b.score })
	out := make([]string, 0, min(len(hits), mentionLimit))
	for _, h := range hits[:min(len(hits), mentionLimit)] {
		out = append(out, h.f)
	}
	return out
}

// sameSlice reports whether a and b are the same slice, not only equal.
func sameSlice(a, b []string) bool {
	return len(a) == len(b) && (len(a) == 0 || &a[0] == &b[0])
}

// subsequence reports whether the letters of q are in s, in order.
func subsequence(s, q string) bool {
	for _, r := range q {
		i := strings.IndexRune(s, r)
		if i < 0 {
			return false
		}
		s = s[i+utf8.RuneLen(r):]
	}
	return true
}

// mentionMatches are the files to mention for the word being typed at the
// caret, nil while none is.
func (a *app) mentionMatches(ch *chat, caret int) []string {
	m := &ch.mention
	if ch.draft == m.closed || ch.proj == nil {
		return nil
	}
	start, q := mentionAt(ch.draft, caret)
	if start < 0 || strings.ContainsAny(q, "\n\t") {
		return nil
	}
	m.start, m.end = start, caret
	all := a.projectFiles(ch.proj)
	if m.memo == nil || m.memoQ != q || !sameSlice(m.memoOf, all) {
		m.memo, m.memoQ, m.memoOf = matchFiles(all, q), q, all
	}
	files := m.memo
	// The file written whole leaves nothing to choose.
	if len(files) == 1 && files[0] == q {
		return nil
	}
	return files
}

// mentionKey takes a key of the composer's while the menu shows: the
// arrows choose, and Tab and Enter write the file. It reports whether it
// took the key.
func (ch *chat) mentionKey(ev ui.InputEvent, matches []string) bool {
	if len(matches) == 0 || ev.Kind != ui.InputKeyDown || ev.Mods&^ui.Shift != 0 {
		return false
	}
	m := &ch.mention
	switch ev.Key {
	case ui.KeyDown:
		m.sel = (m.sel + 1) % len(matches)
	case ui.KeyUp:
		m.sel = (m.sel - 1 + len(matches)) % len(matches)
	case ui.KeyTab, ui.KeyEnter:
		m.done = matches[clampInt(m.sel, 0, len(matches)-1)]
	default:
		return false
	}
	return true
}

// completeMention writes the file chosen in the menu in place of the word
// typed, and reports where the caret goes, -1 for nothing chosen.
func (ch *chat) completeMention() int {
	m := &ch.mention
	if m.done == "" {
		return -1
	}
	runes := []rune(ch.draft)
	start, end := clampInt(m.start, 0, len(runes)), clampInt(m.end, 0, len(runes))
	if end < start {
		end = start
	}
	insert := "@" + m.done
	rest := string(runes[end:])
	if rest == "" || !unicode.IsSpace([]rune(rest)[0]) {
		insert += " "
	}
	ch.draft = string(runes[:start]) + insert + rest
	m.done, m.sel = "", 0
	return start + utf8.RuneCountInString(insert)
}

// mentionView shows the menu above the composer, whose box is at, and
// writes the file clicked.
func (a *app) mentionView(c *ui.Context, ch *chat, files []string, above float32) {
	m := &ch.mention
	m.sel = clampInt(m.sel, 0, len(files)-1)
	rows := make([]suggestion, len(files))
	for i, f := range files {
		dir := path.Dir(f)
		if dir == "." {
			dir = ""
		}
		rows[i] = suggestion{key: f, icon: iconFile, label: path.Base(f), desc: dir, match: m.memoQ}
	}
	if i := a.suggestView(c.Key("mention"), "Files", rows, m.sel, above); i >= 0 {
		m.done = files[i]
		a.focusComposer = true
	}
}

// suggestion is a row of a menu over the composer.
type suggestion struct {
	key   string
	icon  *ui.SVG
	label string
	// mono shows the label in the code's font.
	mono bool
	hint string // what follows the label, as a command's arguments
	desc string
	// match is what was typed, whose letters the label sets apart.
	match string
}

// suggestView is a menu over the composer, whose box is at, as Qoder's
// suggestion menu: a row a line, the one chosen filled, the keys under
// them. It returns the row clicked, -1 for none.
func (a *app) suggestView(c *ui.Context, label string, rows []suggestion, sel int, above float32) int {
	p := a.pal
	clicked := -1
	ui.Column(c).Absolute().Left(0).Right(0).Bottom(above+8).MaxHeight(340).MaxWidth(560).Radius(10).
		Background(p.surface).Border(1, p.border).Shadow(0, 12, 32, -12, p.shadow).Shadow(0, 4, 12, -6, p.shadow).
		Clip().Role(ui.RoleList).Label(label).Transition(menuMotion).Children(func() {
		ui.Scroll(c).Shrink(1).MinHeight(0).Padding(4).Children(func() {
			for i, s := range rows {
				// The row chosen is marked by a fill that slides as the
				// arrows move the choice.
				var row ui.Element
				marked(c.Key(s.key), "suggest", i == sel, p.active, 6, func() ui.Element {
					row = ui.ButtonBase(c).Height(30).Padding(0, 10).Radius(6).Gap(8).AlignItems(ui.Center).
						Justify(ui.Start).Label(s.label).Selected(i == sel).Transition(hoverFade)
					return row
				})
				switch {
				case i == sel:
					// The marker under it shows it chosen.
					row.Background(ui.Transparent)
				case row.Hovered():
					row.Background(p.hover)
				}
				if i == sel {
					row.ScrollIntoView()
				}
				row.Children(func() {
					if s.icon != nil {
						ui.Icon(c, s.icon).FontSize(14).TextColor(p.faint).Shrink(0)
					}
					t := a.matchText(c, s.match, s.label).FontSize(13).TextColor(p.text).SingleLine().Shrink(0).MaxWidth(320)
					if s.mono {
						t.Font(a.settings.CodeFontFamily).FontSize(a.settings.CodeFontSize)
					}
					if s.hint != "" {
						ui.Text(c, s.hint).FontSize(11).TextColor(p.quiet).SingleLine().Shrink(0).MaxWidth(160)
					}
					ui.Text(c, oneLine(s.desc)).FontSize(11).TextColor(p.faint).SingleLine().Grow(1).Shrink(1).
						MinWidth(0)
				})
				if row.Clicked() {
					clicked = i
				}
			}
		})
		a.keyHints(c, 30, [][2]string{{"↑↓", "Choose"}, {"↵", "Select"}, {"esc", "Close"}})
	})
	return clicked
}

// menuMotion brings a menu over the composer up into view.
var menuMotion = ui.ElementTransition{Duration: 160 * time.Millisecond, Ease: easeRise,
	Enter: &ui.Motion{Y: 6, Scale: 0.98}, Exit: &ui.Motion{Y: 4, Scale: 0.98}}
