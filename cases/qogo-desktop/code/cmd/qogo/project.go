package main

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"qogo/internal/sessions"
	"qogo/internal/settings"
)

// chatBatch is how many chats of a project the sidebar shows, and how
// many more each "Show more" adds.
const chatBatch = 10

// project is a folder of the sidebar: its sessions on disk, its Git work
// tree and its terminals. Its chats are those of the app whose proj it is.
type project struct {
	root string
	st   *settings.Project
	// listed are its sessions on disk, listing set while they are read,
	// and listedOnce once they were.
	listed     []listedSession
	listing    bool
	listedOnce bool

	git gitState
	// files are its files, for the composer's mentions.
	files    fileIndex
	terms    []*termSession
	termShow *termSession
	// termsRestored is set once the terminals of the last launch were
	// opened again, or one was opened.
	termsRestored bool
	// limit is how many of its chats the sidebar shows.
	limit int
	// rev counts the changes of listed and of the chats archived; ents are
	// its entries as made at entsRev, with entsOpen those of its open chats.
	rev         int
	ents        []entry
	entsRev     int
	entsOpen    []entry
	entsScratch []entry
}

func newProject(st *settings.Project) *project {
	return &project{root: st.Folder, st: st, limit: chatBatch, entsRev: -1}
}

// projectOf returns the project of dir, nil for none.
func (a *app) projectOf(dir string) *project {
	for _, p := range a.projects {
		if p.root == dir {
			return p
		}
	}
	return nil
}

// loadProjects makes the projects of the settings whose folders are on
// disk those of the sidebar.
func (a *app) loadProjects() {
	for _, st := range a.settings.Projects {
		if info, err := os.Stat(st.Folder); err == nil && info.IsDir() && a.projectOf(st.Folder) == nil {
			a.projects = append(a.projects, newProject(st))
		}
	}
}

// addProject adds dir to the sidebar, if not there, and returns its
// project.
func (a *app) addProject(dir string) *project {
	if p := a.projectOf(dir); p != nil {
		return p
	}
	p := newProject(a.settings.AddProject(dir))
	a.projects = append(a.projects, p)
	return p
}

// removeProject takes p out of the sidebar, ending its agents and its
// terminals; its sessions stay on disk.
func (a *app) removeProject(p *project) {
	a.chats = slices.DeleteFunc(a.chats, func(ch *chat) bool {
		if ch.proj != p {
			return false
		}
		if ch.run != nil {
			go ch.run.Close()
			ch.run = nil
		}
		return true
	})
	closeTerminals(p)
	a.projects = slices.DeleteFunc(a.projects, func(q *project) bool { return q == p })
	a.settings.RemoveProject(p.root)
	if a.proj != p {
		return
	}
	a.proj, a.cur = nil, nil
	if list := a.orderedProjects(); len(list) > 0 {
		a.proj = list[0]
		a.newChatIn(list[0])
		return
	}
	a.window.Folder, a.window.Session = "", ""
	a.settings.Changed()
}

// latest is when p, whose chats are entries, the latest first, last
// changed: its latest chat, else when it was added.
func latest(p *project, entries []entry) time.Time {
	for _, e := range entries {
		// A new chat not yet sent to is no activity.
		if ch := e.ch; ch != nil && !ch.onDisk && len(ch.tr.Items) == 0 {
			continue
		}
		if e.modified.After(p.st.Added) {
			return e.modified
		}
		break
	}
	return p.st.Added
}

// orderedProjects are the projects as the sidebar lists them: the pinned
// first, then the one changed last first.
func (a *app) orderedProjects() []*project {
	entries := map[*project][]entry{}
	for _, p := range a.projects {
		entries[p] = a.entries(p)
	}
	return a.orderProjects(entries)
}

// orderProjects orders the projects by their chats, entries.
func (a *app) orderProjects(entries map[*project][]entry) []*project {
	out := slices.Clone(a.projects)
	last := map[*project]time.Time{}
	for _, p := range out {
		last[p] = latest(p, entries[p])
	}
	slices.SortStableFunc(out, func(x, y *project) int {
		if x.st.Pinned != y.st.Pinned {
			if x.st.Pinned {
				return -1
			}
			return 1
		}
		return last[y].Compare(last[x])
	})
	return out
}

// projectNames are the names the sidebar gives the projects: their
// folders', with the folder above for those that share one.
func (a *app) projectNames() map[*project]string {
	count := map[string]int{}
	for _, p := range a.projects {
		count[filepath.Base(p.root)]++
	}
	names := map[*project]string{}
	for _, p := range a.projects {
		name := filepath.Base(p.root)
		if count[name] > 1 {
			name += " — " + shortenHome(filepath.Dir(p.root))
		}
		names[p] = name
	}
	return names
}

// toggleCollapsed shows or hides p's chats.
func (a *app) toggleCollapsed(p *project) {
	p.st.Collapsed = !p.st.Collapsed
	if !p.st.Collapsed && !p.listedOnce {
		a.refreshSessions(p, "")
	}
	a.settings.Changed()
}

// setAllCollapsed shows or hides the chats of every project.
func (a *app) setAllCollapsed(collapsed bool) {
	for _, p := range a.projects {
		if p.st.Collapsed != collapsed {
			a.toggleCollapsed(p)
		}
	}
}

// isPinned reports whether the session id of p shows above the projects.
func isPinned(p *project, id string) bool { return slices.Contains(p.st.PinnedChats, id) }

func (a *app) togglePin(p *project, id string) {
	settings.Toggle(&p.st.PinnedChats, id)
	a.settings.Changed()
}

// archive hides the session id of p from the sidebar, ending its agent;
// its transcript stays, for qodercli to resume.
func (a *app) archive(p *project, id string) {
	if !slices.Contains(p.st.Archived, id) {
		p.st.Archived = append(p.st.Archived, id)
	}
	p.rev++
	p.st.PinnedChats = slices.DeleteFunc(p.st.PinnedChats, func(s string) bool { return s == id })
	a.settings.Changed()
	ch := a.chatByID(id)
	if ch == nil {
		return
	}
	if ch.run != nil {
		go ch.run.Close()
		ch.run = nil
	}
	a.chats = slices.DeleteFunc(a.chats, func(o *chat) bool { return o == ch })
	if a.cur == ch {
		a.cur = nil
		a.newChatIn(p)
	}
}

// unarchive shows the session id of p in the sidebar again.
func (a *app) unarchive(p *project, id string) {
	p.st.Archived = slices.DeleteFunc(p.st.Archived, func(s string) bool { return s == id })
	p.rev++
	a.settings.Changed()
}

// archived are p's sessions the sidebar hides.
func (a *app) archived(p *project) []listedSession {
	var out []listedSession
	for _, s := range p.listed {
		if slices.Contains(p.st.Archived, s.ID) {
			out = append(out, s)
		}
	}
	return out
}

// transcriptPath is where qodercli keeps the session id of p.
func (a *app) transcriptPath(p *project, id string) string {
	return filepath.Join(sessions.Dir(a.sessionsRoot, p.root), id+".jsonl")
}

// canRename reports whether the session of e is on disk, which a rename
// is written to.
func canRename(e entry) bool { return e.listed != nil || e.ch != nil && e.ch.onDisk }

// rename gives the session of e in p a title of the user's, written to
// its transcript as qodercli's rename writes it: at once, or, while its
// agent works on a turn, once the turn ends, so that the two do not
// write the file at the same time.
func (a *app) rename(p *project, e entry, title string) {
	title = strings.Join(strings.Fields(title), " ")
	if title == "" || title == e.title || !canRename(e) {
		return
	}
	for i := range p.listed {
		if p.listed[i].ID == e.id {
			p.listed[i].Title = title
		}
	}
	p.rev++
	if ch := e.ch; ch != nil {
		ch.title, ch.customTitle = title, true
		if ch.busy() {
			ch.renameTo = title
			return
		}
	}
	a.writeTitle(p, e.id, title)
}

func (a *app) writeTitle(p *project, id, title string) {
	path := a.transcriptPath(p, id)
	go func() {
		if err := sessions.Rename(path, id, title); err != nil {
			a.post(func() { a.fail("Could not rename the chat: %v", err) })
		}
	}()
}
