package main

import (
	"slices"
	"sort"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/egoist/mygo/ui"
)

// commandBar is the bar ⌘K opens over the window, to go to a chat of any
// project or run a command by typing a few letters of its name.
type commandBar struct {
	open  bool
	query string
	// sel is the item chosen, by its index among the items.
	sel  int
	list ui.ListState
	// moved is set when the keys moved the choice, for the list to bring
	// it into view.
	moved bool
	// matched are the chats best matching matchedQuery, of the projects'
	// entries matchedOf, kept while neither changes.
	matched      []barMatch
	matchedQuery string
	matchedOf    []barSource
	// sources is scratch for the projects' entries of this frame.
	sources []barSource
}

// barMatch is a chat matching the bar's query, by its score.
type barMatch struct {
	pr    *project
	e     entry
	score int
}

// barSource is a project's entries as the bar matched them: the same
// project with the same slice of entries has the same chats.
type barSource struct {
	pr  *project
	at  *entry
	len int
}

// barItem is a chat, a project or a command of the bar.
type barItem struct {
	icon          *ui.SVG
	title, detail string
	keys          string
	group         string
	run           func()
	// st is a chat's status, which it shows as the sidebar does.
	st    status
	score int
	at    time.Time
}

// barRecent is how many chats the bar offers before a query.
const barRecent = 8

// barLimit is how many chats it offers for a query.
const barLimit = 60

func (a *app) openCommandBar() {
	b := &a.bar
	if b.open {
		b.open = false
		return
	}
	*b = commandBar{open: true}
	// The chats of every project, those never listed too.
	for _, pr := range a.projects {
		if !pr.listedOnce {
			a.refreshSessions(pr, "")
		}
	}
}

// barCommands are the commands the bar runs, those that apply now.
func (a *app) barCommands() []barItem {
	hasProj := a.proj != nil
	type cmd struct {
		icon        *ui.SVG
		title, keys string
		on          bool
		run         func()
	}
	cmds := []cmd{
		{iconPlus, "New Chat", "⌘N", hasProj, a.newChat},
		{iconFolderPlus, "Add Project…", "⌘O", true, a.chooseFolder},
		{iconSidebar, "Toggle Sidebar", "⌘B", hasProj, a.toggleSidebar},
		{iconArrowDown, "Next Chat", "⇧⌘]", hasProj, func() { a.stepChat(1) }},
		{iconArrowUp, "Previous Chat", "⇧⌘[", hasProj, func() { a.stepChat(-1) }},
		{iconArrowLeft, "Back", "⌘[", a.canGo(-1), func() { a.goHistory(-1) }},
		{iconArrowRight, "Forward", "⌘]", a.canGo(1), func() { a.goHistory(1) }},
		{iconDiff, "Show Changes", "⇧⌘G", hasProj, func() { a.showPanel("changes") }},
		{iconTerminal, "Show Terminal", "⌃`", hasProj, func() { a.showPanel("terminal") }},
		{iconTerminal, "New Terminal", "⌃⇧`", hasProj, func() { a.newTerminal() }},
		{iconStop, "Stop Agent", "Esc", a.cur != nil && a.cur.busy(), func() { a.stop(a.cur) }},
		{iconSettings, "Settings…", "⌘,", true, a.openSettings},
		{iconSun, "Appearance: Light", "", a.settings.Appearance != "light", func() { a.setAppearance("light") }},
		{iconMoon, "Appearance: Dark", "", a.settings.Appearance != "dark", func() { a.setAppearance("dark") }},
		{iconMonitor, "Appearance: System", "", a.settings.Appearance != "", func() { a.setAppearance("") }},
	}
	var out []barItem
	for _, c := range cmds {
		if c.on {
			out = append(out, barItem{icon: c.icon, title: c.title, keys: c.keys, group: "Commands", run: c.run})
		}
	}
	for _, pr := range a.orderedProjects() {
		pr := pr
		out = append(out, barItem{icon: iconFolder, title: "New Chat in " + a.nameOf(pr), detail: shortenHome(pr.root),
			group: "Commands", run: func() { a.newChatIn(pr) }})
	}
	return out
}

// barItems are what the bar offers for its query: the chats that match,
// the latest first, then the commands, the best matches first.
func (a *app) barItems() []barItem {
	q := strings.ToLower(strings.TrimSpace(a.bar.query))
	limit := barLimit
	if q == "" {
		limit = barRecent
	}
	matches := a.barMatches(q, limit)
	chats := make([]barItem, 0, len(matches))
	for _, x := range matches {
		pr, e := x.pr, x.e
		name := a.nameOf(pr)
		detail := name
		if e.modified != unsent {
			detail += " · " + ago(e.modified)
		}
		chats = append(chats, barItem{icon: iconMessage, title: a.entryTitle(e), detail: detail, group: "Chats",
			st: chatStatus(e.ch), score: x.score, at: e.modified, run: func() {
				a.openEntry(pr, e)
				if a.settings.SidebarOpen {
					for i, row := range a.sideRowsCached() {
						if row.kind == sideChat && row.proj == pr && row.e.id == e.id {
							a.sidebarList.ScrollIntoView(i)
							break
						}
					}
				}
			}})
	}
	var cmds []barItem
	for _, it := range a.barCommands() {
		if score, ok := fuzzy(q, it.title); ok {
			it.score = score
			cmds = append(cmds, it)
		}
	}
	slices.SortStableFunc(cmds, func(x, y barItem) int { return y.score - x.score })
	// A command named by the query comes before the chats.
	if q != "" && len(cmds) > 0 && (len(chats) == 0 || cmds[0].score > chats[0].score) {
		return append(cmds, chats...)
	}
	return append(chats, cmds...)
}

// barMatches are the limit chats best matching q, the best first, worked
// out again only as q or the chats change rather than at each frame the
// bar shows.
func (a *app) barMatches(q string, limit int) []barMatch {
	b := &a.bar
	of := b.sources[:0]
	for _, pr := range a.projects {
		ents := a.entries(pr)
		src := barSource{pr: pr, len: len(ents)}
		if len(ents) > 0 {
			src.at = &ents[0]
		}
		of = append(of, src)
	}
	if b.matched != nil && q == b.matchedQuery && slices.Equal(of, b.matchedOf) {
		b.sources = of
		return b.matched
	}
	b.sources, b.matchedOf = b.matchedOf, of
	b.matchedQuery = q
	matches := make([]barMatch, 0, limit)
	for _, pr := range a.projects {
		for _, e := range a.entries(pr) {
			score, ok := fuzzyFolded(q, e.foldedTitle)
			if !ok {
				continue
			}
			at := sort.Search(len(matches), func(i int) bool {
				x := matches[i]
				return score > x.score || score == x.score && e.modified.After(x.e.modified)
			})
			if at >= limit {
				continue
			}
			if len(matches) < limit {
				matches = append(matches, barMatch{})
			}
			copy(matches[at+1:], matches[at:len(matches)-1])
			matches[at] = barMatch{pr: pr, e: e, score: score}
		}
	}
	b.matched = matches
	return matches
}

// fuzzy scores how well s matches the query q: its letters in order,
// higher for those that run together or begin words. ok is false where
// they are not all there.
func fuzzy(q, s string) (score int, ok bool) {
	if q == "" {
		return 0, true
	}
	return fuzzyFolded(strings.ToLower(q), strings.ToLower(s))
}

func fuzzyFolded(ql, sl string) (score int, ok bool) {
	if ql == "" {
		return 0, true
	}
	if i := strings.Index(sl, ql); i >= 0 {
		score = 1000 - i
		if i == 0 || !isWordRune(sl[i-1]) {
			score += 500
		}
		return score, true
	}
	si := 0
	run := 0
	for _, r := range ql {
		if r == ' ' {
			continue
		}
		j := strings.IndexRune(sl[si:], r)
		if j < 0 {
			return 0, false
		}
		at := si + j
		switch {
		case j == 0:
			run++
			score += 10 * run
		default:
			run = 0
		}
		if at == 0 || !isWordRune(sl[at-1]) {
			score += 15
		}
		_, n := utf8.DecodeRuneInString(sl[at:])
		si = at + n
	}
	return score, true
}

func isWordRune(b byte) bool {
	r := rune(b)
	return b >= utf8.RuneSelf || unicode.IsLetter(r) || unicode.IsDigit(r)
}

// commandBarView shows the bar while open: a field over what matches it,
// which the arrows choose among and Enter runs.
func (a *app) commandBarView(c *ui.Context) {
	b := &a.bar
	if !b.open {
		return
	}
	p := a.pal
	items := a.barItems()
	b.sel = clampInt(b.sel, 0, len(items)-1)
	_, h := c.Size()
	choose := func(i int) {
		if i < 0 || i >= len(items) {
			return
		}
		b.open = false
		run := items[i].run
		a.post(run)
	}
	ui.Overlay(c, func() {
		back := ui.Column(c).Absolute().Left(0).Top(0).Right(0).Bottom(0).AlignItems(ui.Center).
			Padding(max(h*0.12, 48), 16, 16).Background(p.scrim).Modal()
		back.Children(func() {
			panel := ui.Column(c).Width(620).MaxWidthPercent(100).MaxHeight(min(492, h*0.7)).Radius(12).
				Background(p.surface).Border(1, p.border).Shadow(0, 24, 64, 0, p.shadow).Clip().
				Role(ui.RoleDialog).Label("Go to chat or command")
			opening(back, panel)
			panel.Children(func() {
				ui.Row(c).Height(48).Padding(0, 14, 0, 16).Gap(10).AlignItems(ui.Center).Shrink(0).
					BorderWidth(0, 0, 1, 0).BorderColor(p.border).Children(func() {
					ui.Icon(c, iconSearch).FontSize(15).TextColor(p.faint)
					in := ui.TextInputBase(c.Key("bar-query"), &b.query).Grow(1).FontSize(14.5).
						Placeholder("Search chats and commands…").Label("Search chats and commands").AutoFocus()
					if in.Changed() {
						b.sel, b.moved = 0, true
					}
					composing := in.Composing()
					in.HandleInput(func(ev ui.InputEvent) bool {
						if ev.Kind != ui.InputKeyDown || composing {
							return false
						}
						switch ev.Key {
						case ui.KeyDown:
							b.sel, b.moved = min(b.sel+1, len(items)-1), true
						case ui.KeyUp:
							b.sel, b.moved = max(b.sel-1, 0), true
						case ui.KeyEnter:
							choose(b.sel)
						default:
							return false
						}
						return true
					})
				})
				if len(items) == 0 {
					ui.Text(c, "Nothing matches “"+strings.TrimSpace(b.query)+"”").FontSize(13).TextColor(p.muted).
						Padding(28, 16).TextAlign(ui.Center).FillWidth()
					return
				}
				// Rows: a group's title before its first item.
				type row struct {
					item  int
					group string
				}
				var rows []row
				for i, it := range items {
					if i == 0 || items[i-1].group != it.group {
						rows = append(rows, row{-1, it.group})
					}
					rows = append(rows, row{i, ""})
				}
				if b.moved {
					b.moved = false
					for ri, r := range rows {
						if r.item == b.sel {
							b.list.ScrollIntoView(max(ri-1, 0))
							b.list.ScrollIntoView(ri)
						}
					}
				}
				b.list.Key = func(i int) any {
					if r := rows[i]; r.item < 0 {
						return "g:" + r.group
					}
					return i
				}
				ui.List(c.Key("bar-items"), &b.list, len(rows), func(ri int) {
					r := rows[ri]
					if r.item < 0 {
						ui.Text(c, r.group).FontSize(11).FontWeight(600).TextColor(p.faint).Padding(10, 10, 4)
						return
					}
					i := r.item
					it := items[i]
					// The chosen row's fill slides to it as the arrows move.
					var btn ui.Element
					marked(c, "bar", i == b.sel, p.active, 7, func() ui.Element {
						btn = ui.ButtonBase(c).Height(36).Padding(0, 10).Radius(7).Gap(10).AlignItems(ui.Center).
							Justify(ui.Start).Label(it.title).Selected(i == b.sel)
						return btn
					})
					switch {
					case i == b.sel:
						// Clear, over the marker, rather than the theme's selected fill.
						btn.Background(ui.Transparent)
					case btn.Hovered():
						btn.Background(p.hover)
					}
					btn.Children(func() {
						col := p.muted
						if i == b.sel {
							col = p.accent
						}
						ui.Icon(c, it.icon).FontSize(14).TextColor(col)
						a.matchText(c, b.query, it.title).FontSize(13).TextColor(p.text).SingleLine().Shrink(1)
						ui.Text(c, it.detail).FontSize(11.5).TextColor(p.faint).SingleLine().Shrink(2).Grow(1)
						a.statusMark(c, it.st)
						if it.keys != "" {
							// A keycap a key, as the foot shows them.
							ui.Row(c).Gap(3).Shrink(0).Children(func() {
								for _, k := range it.keys {
									a.keycap(c, string(k))
								}
							})
						}
					})
					if btn.Clicked() {
						choose(i)
					}
				}).Grow(1).Shrink(1).MinHeight(0).Padding(4, 6, 6)
				// The keys it takes, along its foot.
				a.keyHints(c, 32, [][2]string{{"↑↓", "Choose"}, {"↵", "Open"}, {"esc", "Close"}})
			})
			if panel.PressedOutside() || back.OverlayShortcut(0, ui.KeyEscape) {
				b.open = false
			}
		})
	})
}

// keyHints is the foot of a menu, h DIPs high: each key it takes in a
// keycap, then what the key does.
func (a *app) keyHints(c *ui.Context, h float32, keys [][2]string) {
	p := a.pal
	ui.Row(c).Height(h).Padding(0, 14).Gap(14).AlignItems(ui.Center).Shrink(0).
		BorderWidth(1, 0, 0, 0).BorderColor(p.border).Background(p.hover).Children(func() {
		for _, k := range keys {
			ui.Row(c).Gap(5).AlignItems(ui.Center).Children(func() {
				a.keycap(c, k[0])
				ui.Text(c, k[1]).FontSize(11).TextColor(p.faint)
			})
		}
	})
}

// keycap shows a key, or keys pressed together, on a cap.
func (a *app) keycap(c *ui.Context, key string) {
	p := a.pal
	ui.Text(c, key).FontSize(10.5).FontWeight(500).TextColor(p.muted).Padding(1, 5).MinWidth(18).
		TextAlign(ui.Center).Radius(4).Border(1, p.border).Background(p.surface)
}

func clampInt(v, lo, hi int) int { return max(lo, min(v, hi)) }

// matchMask marks the runes of s that the query q matched, as fuzzy
// matches them: q's letters together where they are, else each in order.
// It is nil where q is empty or does not match s.
func matchMask(q, s string) []bool {
	if strings.TrimSpace(q) == "" {
		return nil
	}
	rs, qs := []rune(s), []rune(strings.ToLower(q))
	low := make([]rune, len(rs))
	for i, r := range rs {
		low[i] = unicode.ToLower(r)
	}
	mask := make([]bool, len(rs))
	// Together, as a run of s.
	for i := 0; i+len(qs) <= len(low); i++ {
		if slices.Equal(low[i:i+len(qs)], qs) {
			for j := range qs {
				mask[i+j] = true
			}
			return mask
		}
	}
	// Each in order, spaces aside.
	i := 0
	for _, r := range qs {
		if r == ' ' {
			continue
		}
		for i < len(low) && low[i] != r {
			i++
		}
		if i == len(low) {
			return nil
		}
		mask[i] = true
		i++
	}
	return mask
}

// matchText shows s with the letters the query q matched in it set apart,
// as a menu shows what was typed in what it offers.
func (a *app) matchText(c *ui.Context, q, s string) ui.Element {
	mask := matchMask(q, s)
	if mask == nil {
		return ui.Text(c, s)
	}
	p := a.pal
	var spans []ui.Span
	rs := []rune(s)
	for i := 0; i < len(rs); {
		j := i
		for j < len(rs) && mask[j] == mask[i] {
			j++
		}
		sp := ui.Span{Text: string(rs[i:j]), Color: p.text}
		if mask[i] {
			sp.Weight, sp.Color = 650, p.accent
		}
		spans = append(spans, sp)
		i = j
	}
	return ui.RichText(c, spans...)
}
