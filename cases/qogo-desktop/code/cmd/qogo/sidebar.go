package main

import (
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/egoist/mygo/ui"
)

// sideKind is what a row of the sidebar shows.
type sideKind int

const (
	sideSection sideKind = iota // a section's title: Pinned, Projects
	sideProject                 // a project's header
	sideChat                    // a chat
	sideMore                    // "Show more" or "Show less" under a project's chats
	sideNote                    // a line of text, as "No chats yet"
)

// sideRow is a row of the sidebar.
type sideRow struct {
	kind  sideKind
	key   string
	text  string
	proj  *project
	e     entry
	inPin bool // a chat of the Pinned section
	less  bool // "Show less", rather than more
}

// sidebar is the left of the window under its controls: a new chat, the
// search, and the chats, pinned ones over those of each project.
func (a *app) sidebar(c *ui.Context) {
	ui.Column(c).Padding(4, 8, 8).Gap(2).Shrink(0).Children(func() {
		if a.navRow(c, iconSquarePen, "New chat", "⌘N").Clicked() {
			a.newChat()
		}
		if a.navRow(c, iconSearch, "Search", "⌘G").Clicked() {
			a.openCommandBar()
		}
	})
	rows := a.sideRowsCached()
	a.sidebarList.Key = func(i int) any { return rows[i].key }
	ui.List(c.Key("chats"), &a.sidebarList, len(rows), func(i int) {
		a.sideRowView(c, rows[i])
	}).Grow(1).Padding(4, 8, 8).Role(ui.RoleTabList).Label("Chats").
		// The thumb at the sidebar's very edge, clear of the rows' fills
		// rather than touching them, the rows keeping their width.
		ScrollbarInsets(0, -3, 0, 0)
	a.sidebarFooter(c)
}

// sidebarFooter is the account qodercli is logged in as, kept from the
// last run until it tells again: one button whose menu has the settings
// and the appearance, or, with no account, signs in.
func (a *app) sidebarFooter(c *ui.Context) {
	p := a.pal
	acct, loggedOut := a.cat.signedIn()
	name := acct.Name
	if name == "" {
		name = acct.Email
	}
	ui.Box(c).Height(1).Margin(0, 12).Background(p.border.Alpha(0.7)).Shrink(0)
	ui.Row(c).Padding(6, 8, 8).Gap(2).AlignItems(ui.Center).Shrink(0).Children(func() {
		b := ui.ButtonBase(c.Key("account")).Height(44).Padding(0, 8, 0, 6).Radius(10).Gap(10).AlignItems(ui.Center).
			Grow(1).Shrink(1).MinWidth(0).Transition(hoverFade)
		if b.Hovered() {
			b.Background(p.hover)
		}
		switch {
		case name != "":
			b.Label("Account: " + name).Tooltip("Account and settings")
		case loggedOut:
			b.Label("Sign in to Qoder").Tooltip("Runs qodercli login in a terminal")
		default:
			b.Label("Qoder").Tooltip("Settings")
		}
		b.Children(func() {
			if name == "" {
				ui.Box(c).Size(28, 28).Radius(8).Background(p.fill3).Center().Shrink(0).Children(func() {
					ui.Image(c, duck).Size(20, 20)
				})
				ui.Column(c).Grow(1).Shrink(1).MinWidth(0).Children(func() {
					ui.Text(c, "Qoder").FontSize(13).FontWeight(500).TextColor(p.text).SingleLine()
					if loggedOut {
						ui.Text(c, "Sign in to continue").FontSize(11).TextColor(p.accent).SingleLine()
					}
				})
				return
			}
			// A person's avatar is a rounded square, an agent's a circle.
			ui.Avatar(c, name, nil).Size(28, 28).Radius(8).FontSize(11.5).Shrink(0)
			ui.Column(c).Grow(1).Shrink(1).MinWidth(0).Gap(1).Children(func() {
				ui.Row(c).Gap(6).AlignItems(ui.Center).MinWidth(0).Children(func() {
					ui.Text(c, name).FontSize(13).FontWeight(500).TextColor(p.text).SingleLine().Shrink(1).MinWidth(0)
					if plan := acct.SubscriptionType; plan != "" {
						ui.Text(c, plan).FontSize(10).FontWeight(600).TextColor(p.accent).Padding(1, 6).Radius(5).
							Background(p.accent.Alpha(0.12)).SingleLine().Shrink(0)
					}
				})
				sub := acct.OrganizationName
				if acct.Email != "" && acct.Email != name {
					sub = acct.Email
				}
				if sub != "" {
					ui.Text(c, sub).FontSize(11).TextColor(p.faint).SingleLine()
				}
			})
		})
		if name == "" && loggedOut {
			if b.Clicked() {
				a.signIn()
			}
		} else {
			b.Menu(func(m *ui.Menu) {
				if acct.Email != "" {
					m.Item(acct.Email).Disabled(true)
					m.Separator()
				}
				a.settingsMenu(m)
			})
		}
		a.smallButton(c.Key("settings"), iconSettings, "Settings", true).Menu(func(m *ui.Menu) { a.settingsMenu(m) })
	})
}

// settingsMenu opens the settings, or chooses the appearance.
func (a *app) settingsMenu(m *ui.Menu) {
	if m.Item("Settings…").Chosen() {
		a.post(func() { a.run("file.settings") })
	}
	m.Submenu("Appearance", func(m *ui.Menu) {
		for _, ap := range []struct{ id, label, value string }{
			{"system", "System", ""}, {"light", "Light", "light"}, {"dark", "Dark", "dark"},
		} {
			if m.Item(ap.label).Checked(a.settings.Appearance == ap.value).Chosen() {
				id := "view.appearance." + ap.id
				a.post(func() { a.run(id) })
			}
		}
	})
	m.Separator()
	if m.Item("Install 'qogo' Command").Chosen() {
		a.post(func() { a.run("file.installCLI") })
	}
}

// sideMemo is what the sidebar's rows were made from, for a frame that
// changed none of it to keep them, and the names of the projects.
type sideMemo struct {
	projs   []sideInput
	spare   []sideInput // the buffer the next frame's inputs go in
	rows    []sideRow
	names   map[*project]string
	current *chat
}

// sideInput is what a project gives the sidebar's rows.
type sideInput struct {
	pr                 *project
	ents               *entry // the entries kept, the same while unchanged
	n, limit           int
	collapsed, pinned  bool
	listing, listedOne bool
	pinnedChats        string
}

// sideRowsCached returns the sidebar's rows, made again only when a
// project, its entries or how it shows them changed.
func (a *app) sideRowsCached() []sideRow {
	m := &a.sideMemo
	in := m.spare[:0]
	same := len(m.projs) == len(a.projects) && m.rows != nil && m.current == a.cur
	for i, pr := range a.projects {
		ents := a.entries(pr)
		var first *entry
		if len(ents) > 0 {
			first = &ents[0]
		}
		x := sideInput{pr: pr, ents: first, n: len(ents), limit: pr.limit, collapsed: pr.st.Collapsed,
			pinned: pr.st.Pinned, listing: pr.listing, listedOne: pr.listedOnce}
		if len(pr.st.PinnedChats) > 0 {
			x.pinnedChats = strings.Join(pr.st.PinnedChats, "\x00")
		}
		if same && m.projs[i] != x {
			same = false
		}
		in = append(in, x)
	}
	if same {
		m.spare = in
		a.names = m.names
		return m.rows
	}
	a.names = a.projectNames()
	m.projs, m.spare = in, m.projs
	m.rows, m.names, m.current = a.sideRows(), a.names, a.cur
	return m.rows
}

// sideRows are the rows of the sidebar: the chats pinned, then each
// project's header and, unless collapsed, its chats.
func (a *app) sideRows() []sideRow {
	var pinned, rest []sideRow
	all := map[*project][]entry{}
	for _, pr := range a.projects {
		all[pr] = a.entries(pr)
	}
	for _, pr := range a.orderProjects(all) {
		// Only the chats the sidebar shows are kept; n counts them all.
		limit := pr.limit
		if pr.st.Collapsed {
			limit = 0
		}
		var shown []entry
		n := 0
		if len(pr.st.PinnedChats) == 0 {
			// Every chat shows under the project, the first limit of them.
			n = len(all[pr])
			shown = all[pr][:min(limit, n)]
		} else {
			for _, e := range all[pr] {
				if isPinned(pr, e.id) {
					pinned = append(pinned, sideRow{kind: sideChat, key: "pin:" + e.id, proj: pr, e: e, inPin: true})
					continue
				}
				if n < limit {
					shown = append(shown, e)
				}
				n++
			}
		}
		rest = append(rest, sideRow{kind: sideProject, key: "p:" + pr.root, proj: pr})
		if pr.st.Collapsed {
			continue
		}
		for _, e := range shown {
			rest = append(rest, sideRow{kind: sideChat, key: "c:" + e.id, proj: pr, e: e})
		}
		if ch := a.cur; ch != nil && ch.proj == pr && !isPinned(pr, ch.id) &&
			!slices.ContainsFunc(shown, func(e entry) bool { return e.id == ch.id }) {
			for _, e := range all[pr] {
				if e.id == ch.id {
					rest = append(rest, sideRow{kind: sideChat, key: "c:" + e.id, proj: pr, e: e})
					break
				}
			}
		}
		switch {
		case n == 0:
			msg := "No chats yet"
			if pr.listing && !pr.listedOnce {
				msg = "Loading…"
			}
			rest = append(rest, sideRow{kind: sideNote, key: "n:" + pr.root, text: msg})
		case len(shown) < n:
			rest = append(rest, sideRow{kind: sideMore, key: "m:" + pr.root, proj: pr, text: "Show more"})
		case n > chatBatch:
			rest = append(rest, sideRow{kind: sideMore, key: "m:" + pr.root, proj: pr, text: "Show less", less: true})
		}
	}
	slices.SortStableFunc(pinned, func(x, y sideRow) int { return y.e.modified.Compare(x.e.modified) })
	var rows []sideRow
	if len(pinned) > 0 {
		rows = append(rows, sideRow{kind: sideSection, key: "s:pinned", text: "Pinned"})
		rows = append(rows, pinned...)
	}
	rows = append(rows, sideRow{kind: sideSection, key: "s:projects", text: "Projects"})
	rows = append(rows, rest...)
	return rows
}

// nameOf is pr's name in the sidebar.
func (a *app) nameOf(pr *project) string {
	if n, ok := a.names[pr]; ok {
		return n
	}
	return filepath.Base(pr.root)
}

func (a *app) entryTitle(e entry) string {
	if e.title == "" {
		return "New chat"
	}
	return e.title
}

func (a *app) sideRowView(c *ui.Context, r sideRow) {
	p := a.pal
	switch r.kind {
	case sideSection:
		a.sectionRow(c, r)
	case sideProject:
		a.projectRow(c, r.proj)
	case sideChat:
		a.chatRow(c, r)
	case sideMore:
		b := ui.ButtonBase(c).Height(28).Padding(0, 8, 0, 28).Radius(7).Justify(ui.Start).AlignItems(ui.Center).
			Label(r.text)
		col := p.faint
		if b.Hovered() {
			col = p.text
		}
		b.Children(func() { ui.Text(c, r.text).FontSize(12).TextColor(col) })
		if b.Clicked() {
			if r.less {
				r.proj.limit = chatBatch
			} else {
				r.proj.limit += chatBatch
			}
		}
	case sideNote:
		ui.Text(c, r.text).FontSize(13).TextColor(p.faint).Padding(6, 8, 6, 28)
	}
}

// sectionRow is a section's title; Projects' holds buttons, shown as the
// pointer rests on it, to add a project and to show or hide every
// project's chats.
func (a *app) sectionRow(c *ui.Context, r sideRow) {
	p := a.pal
	row := ui.Row(c).Height(28).Margin(2, 0, 2).Padding(0, 0, 0, 8).Gap(0).AlignItems(ui.Center)
	hover := row.Hovered()
	row.Children(func() {
		ui.Text(c, r.text).FontSize(12).FontWeight(600).TextColor(p.faint).Grow(1)
		if r.key != "s:projects" {
			return
		}
		allCollapsed := len(a.projects) > 0
		for _, pr := range a.projects {
			allCollapsed = allCollapsed && pr.st.Collapsed
		}
		icon, label := iconCollapseAll, "Collapse All"
		if allCollapsed {
			icon, label = iconExpandAll, "Expand All"
		}
		if len(a.projects) > 0 && a.smallButton(c, icon, label, hover).Clicked() {
			a.setAllCollapsed(!allCollapsed)
		}
		if a.smallButton(c, iconFolderPlus, "Add Project…", hover).Clicked() {
			a.chooseFolder()
		}
	})
}

// Hidden icons retain their layout space to prevent the row from shifting on hover.
func (a *app) smallButton(c *ui.Context, icon *ui.SVG, label string, shown bool) ui.Element {
	p := a.pal
	b := ui.ButtonBase(c).Size(28, 28).Radius(7).Justify(ui.Center).AlignItems(ui.Center).Label(label).Tooltip(label).
		Shrink(0)
	col := p.functional
	if b.Pressed() {
		b.Background(p.pressed)
		col = p.text
	} else if b.Hovered() {
		b.Background(p.hover)
		col = p.text
	}
	// It fades in as the pointer comes over its row, and out as it goes.
	if f := b.Animate("shown", b2f(shown), 120*time.Millisecond); f < 1 {
		b.Opacity(f)
	}
	pressable(b, 0.88)
	b.Children(func() { ui.Icon(c, icon).FontSize(13).TextColor(col) })
	return b
}

// projectRow is a project's header, its folder open or shut as its chats
// show: a click shows or hides them. As the pointer rests on it, it offers
// its menu and a new chat in it.
func (a *app) projectRow(c *ui.Context, pr *project) {
	p := a.pal
	name := a.nameOf(pr)
	row := ui.Row(c).Height(28).Radius(7).Gap(2).AlignItems(ui.Center).Padding(0, 4, 0, 0).Margin(0, 0, 2).
		Transition(hoverFade)
	hover := row.Hovered()
	if hover {
		row.Background(p.hover)
	}
	row.Children(func() {
		label := "Collapse " + name
		if pr.st.Collapsed {
			label = "Expand " + name
		}
		b := ui.ButtonBase(c).Grow(1).MinWidth(0).Height(28).Padding(0, 4, 0, 8).Gap(6).AlignItems(ui.Center).
			Label(label).Tooltip(shortenHome(pr.root))
		b.Children(func() {
			folder := iconFolderOpen
			if pr.st.Collapsed {
				folder = iconFolder
			}
			col := p.muted
			if hover || a.proj == pr {
				col = p.text
			}
			ui.Icon(c, folder).FontSize(14).TextColor(p.muted).Shrink(0).ContentTransition(ui.ContentTransition{})
			ui.Text(c, name).FontSize(13).TextColor(col).SingleLine().Shrink(1)
			if pr.st.Pinned {
				ui.Icon(c, iconPin).FontSize(10.5).TextColor(p.faint).Tooltip("Pinned")
			}
			ui.Box(c).Grow(1)
			if pr.st.Collapsed && !hover {
				a.statusMark(c, a.projectStatus(pr))
			}
		})
		if b.Clicked() {
			a.toggleCollapsed(pr)
		}
		b.ContextMenu(func(m *ui.Menu) { a.projectMenu(c, m, pr) })
		a.smallButton(c, iconMore, "Project Actions", hover).Menu(func(m *ui.Menu) { a.projectMenu(c, m, pr) })
		if a.smallButton(c, iconPlus, "New Chat in "+name, hover).Clicked() {
			a.newChatIn(pr)
		}
	})
}

func (a *app) projectMenu(c *ui.Context, m *ui.Menu, pr *project) {
	if m.Item("New Chat").Chosen() {
		a.post(func() { a.newChatIn(pr) })
	}
	m.Separator()
	if m.Item("Pin Project").Checked(pr.st.Pinned).Chosen() {
		pr.st.Pinned = !pr.st.Pinned
		a.settings.Changed()
	}
	if m.Item("Reveal in Finder").Chosen() {
		a.host.reveal(pr.root)
	}
	if m.Item("Copy Path").Chosen() {
		c.WriteClipboard(pr.root)
	}
	archived := a.archived(pr)
	m.Submenu("Archived Chats", func(m *ui.Menu) {
		if len(archived) == 0 {
			m.Item("None").Disabled(true)
		}
		for _, s := range archived {
			if m.Item("Restore “" + s.Title + "”").Chosen() {
				id := s.ID
				a.post(func() { a.unarchive(pr, id) })
			}
		}
	})
	m.Separator()
	if m.Item("Remove from Sidebar").Chosen() {
		a.post(func() { a.removeProject(pr) })
	}
}

// status is how a chat stands, as the sidebar marks it.
type status int

const (
	statusIdle status = iota
	statusUnread
	statusRunning
	statusWaiting
)

func chatStatus(ch *chat) status {
	switch {
	case ch == nil:
		return statusIdle
	case len(ch.perms) > 0:
		return statusWaiting
	case ch.busy():
		return statusRunning
	case ch.unread:
		return statusUnread
	}
	return statusIdle
}

// projectStatus is the most pressing status of pr's chats, which its
// header shows while they are hidden.
func (a *app) projectStatus(pr *project) status {
	st := statusIdle
	for _, ch := range a.chats {
		if ch.proj == pr {
			st = max(st, chatStatus(ch))
		}
	}
	return st
}

// statusMark shows a status, nothing for idle; it reports whether it
// showed one.
func (a *app) statusMark(c *ui.Context, st status) bool {
	p := a.pal
	box := func(build func()) {
		b := ui.Box(c).Size(20, 20).Center().Shrink(0)
		// A value springs to the status, so that as it changes, the mark
		// pops in, from small while the value is still far from it.
		far := min(1, abs(b.AnimateTo("status", float32(st), pop)-float32(st)))
		if far > 0 {
			sc := 1 - 0.6*far
			b.Scale(sc, sc)
		}
		b.Children(build)
	}
	switch st {
	case statusWaiting:
		box(func() { ui.Icon(c, iconCircleHelp).FontSize(14).TextColor(p.warning).Tooltip("Waiting for you") })
	case statusRunning:
		box(func() { ui.Spinner(c).Size(12, 12) })
	case statusUnread:
		box(func() { ui.Box(c).Size(8, 8).Radius(4).Background(p.info).Tooltip("Finished") })
	default:
		return false
	}
	return true
}

// chatRow is a chat: its title, and its status, or its menu as the
// pointer rests on it. A double click renames it: while renamed, a text
// input takes its title.
func (a *app) chatRow(c *ui.Context, r sideRow) {
	p := a.pal
	e, pr := r.e, r.proj
	on := a.cur != nil && a.cur.id == e.id
	title := a.entryTitle(e)
	indent := float32(28)
	if r.inPin {
		indent = 8
	}
	if a.renaming == e.id {
		ui.Row(c).Padding(2, 4, 2, indent-4).Children(func() {
			in := ui.TextInput(c.Key("rename"), &a.renameText).AutoFocus().Label("Chat title").Grow(1)
			switch {
			case in.Submitted():
				text := a.renameText
				a.renaming = ""
				a.post(func() { a.rename(pr, e, text) })
			case in.Shortcut(0, ui.KeyEscape):
				a.renaming = ""
			}
		})
		return
	}
	// The chat shown is marked by a fill that slides from the chat shown
	// before.
	var row ui.Element
	marked(c, "chat", on, p.active, 7, func() ui.Element {
		row = ui.Row(c).Height(28).Radius(7).Gap(2).AlignItems(ui.Center).Padding(0, 4, 0, 0).Transition(hoverFade)
		return row
	}).Margin(0, 0, 2)
	hover := row.Hovered()
	if !on && hover {
		row.Background(p.hover)
	}
	st := chatStatus(e.ch)
	row.Children(func() {
		b := ui.ButtonBase(c).Grow(1).MinWidth(0).Height(28).Padding(0, 4, 0, indent).Gap(6).AlignItems(ui.Center).
			Label(title).Role(ui.RoleTab).Checked(on)
		b.Children(func() {
			col := p.muted
			if on || hover {
				col = p.text
			}
			if r.inPin {
				// As wide as a project's folder, for the titles to line up.
				ui.Box(c).Width(14).Center().Shrink(0).Children(func() {
					ui.Icon(c, iconPin).FontSize(12).TextColor(p.faint)
				})
			}
			ui.Text(c, title).FontSize(13).TextColor(col).SingleLine().Grow(1).Shrink(1)
			if r.inPin {
				ui.Text(c, a.nameOf(pr)).FontSize(11).TextColor(p.faint).SingleLine().Shrink(2)
			}
			if !hover && st == statusIdle && !e.modified.IsZero() && e.modified != unsent {
				// How long ago it changed, over the room of the hidden menu.
				ui.Text(c, ago(e.modified)).FontSize(11).TextColor(p.faint).FontFeatures("tnum").Shrink(0).
					Margin(0, -20, 0, 4)
			}
		})
		if b.DoubleClicked() && canRename(e) {
			a.renaming, a.renameText = e.id, e.title
		} else if b.Clicked() {
			a.post(func() { a.openEntry(pr, e) })
		}
		b.ContextMenu(func(m *ui.Menu) { a.chatMenu(c, m, r) })
		menu := a.smallButton(c, iconMore, "Chat Actions", hover)
		menu.Menu(func(m *ui.Menu) { a.chatMenu(c, m, r) })
		if !hover {
			// The status takes the menu's place while the pointer is away.
			ui.Box(c).Absolute().Right(4).Top(4).PassThrough().Children(func() { a.statusMark(c, st) })
		}
	})
}

func (a *app) chatMenu(c *ui.Context, m *ui.Menu, r sideRow) {
	e, pr := r.e, r.proj
	if m.Item("Rename…").Disabled(!canRename(e)).Chosen() {
		a.renaming, a.renameText = e.id, e.title
		a.revealRow(r)
	}
	if m.Item("Pin").Checked(isPinned(pr, e.id)).Chosen() {
		a.togglePin(pr, e.id)
	}
	if m.Item("Archive").Disabled(e.ch != nil && e.ch.busy()).Chosen() {
		id := e.id
		a.post(func() { a.archive(pr, id) })
	}
	m.Separator()
	if m.Item("Copy Session ID").Chosen() {
		c.WriteClipboard(e.id)
	}
	if m.Item("Copy Resume Command").Chosen() {
		c.WriteClipboard("qodercli --resume " + e.id)
	}
	if e.listed != nil && m.Item("Reveal Transcript in Finder").Chosen() {
		a.host.reveal(e.listed.Path)
	}
}

// revealRow shows the sidebar, scrolled to the row of r's chat, as a
// rename from elsewhere edits it there.
func (a *app) revealRow(r sideRow) {
	if !a.settings.SidebarOpen {
		a.toggleSidebar()
	}
	key := "c:" + r.e.id
	if r.inPin || isPinned(r.proj, r.e.id) {
		key = "pin:" + r.e.id
	}
	for i, row := range a.sideRows() {
		if row.key == key {
			a.sidebarList.ScrollIntoView(i)
			return
		}
	}
}

// stepChat shows the chat d rows after the one shown in the sidebar's
// order, going round, and scrolls the sidebar to it.
func (a *app) stepChat(d int) {
	var chats []sideRow
	at := -1
	for _, r := range a.sideRows() {
		if r.kind != sideChat {
			continue
		}
		if a.cur != nil && r.e.id == a.cur.id && at < 0 {
			at = len(chats)
		}
		chats = append(chats, r)
	}
	if len(chats) == 0 {
		return
	}
	i := 0
	if at >= 0 {
		i = ((at+d)%len(chats) + len(chats)) % len(chats)
	}
	r := chats[i]
	a.openEntry(r.proj, r.e)
	for j, row := range a.sideRows() {
		if row.key == r.key {
			a.sidebarList.ScrollIntoView(j)
		}
	}
}

func (a *app) openEntry(pr *project, e entry) {
	switch {
	case e.ch != nil:
		a.show(e.ch)
	case e.listed != nil:
		a.openSession(pr, *e.listed)
	}
}

func abs(v float32) float32 { return max(v, -v) }

// ago is how long ago t was, short.
func ago(t time.Time) string {
	d := time.Since(t)
	switch {
	case d < time.Minute:
		return "now"
	case d < time.Hour:
		return fmt.Sprintf("%dm", int(d.Minutes()))
	case d < 24*time.Hour:
		return fmt.Sprintf("%dh", int(d.Hours()))
	case d < 7*24*time.Hour:
		return fmt.Sprintf("%dd", int(d.Hours()/24))
	}
	return t.Format("Jan 2")
}

// shortenHome writes the home folder as ~.
func shortenHome(p string) string {
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return p
	}
	if p == home {
		return "~"
	}
	if strings.HasPrefix(p, home+string(filepath.Separator)) {
		return "~" + p[len(home):]
	}
	return p
}

// navRow is a row of the sidebar's top, its shortcut shown as the
// pointer rests on it.
func (a *app) navRow(c *ui.Context, icon *ui.SVG, label, keys string) ui.Element {
	p := a.pal
	b := ui.ButtonBase(c.Key(label)).Height(28).Padding(0, 8).Radius(7).Gap(8).AlignItems(ui.Center).
		Label(label).Tooltip(label + " (" + keys + ")").Transition(hoverFade)
	hover := b.Hovered()
	if b.Pressed() {
		b.Background(p.pressed)
	} else if hover {
		b.Background(p.hover)
	}
	pressable(b, 0.97)
	b.Children(func() {
		ui.Icon(c, icon).FontSize(14).TextColor(p.muted).Shrink(0)
		ui.Text(c, label).FontSize(13).TextColor(p.text).SingleLine().Grow(1).Shrink(1)
		// The shortcut slides in from the right as the pointer comes.
		f := b.Animate("keys", b2f(hover), 140*time.Millisecond)
		ui.Text(c, keys).FontSize(11).TextColor(p.functional).Opacity(f).Translate(4*(1-f), 0).Shrink(0)
	})
	return b
}
