package main

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"maps"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"time"

	"qogo/internal/sessions"
	"qogo/internal/settings"
	"qogo/internal/transcript"
)

// saveEvery is how often the state of the chats is saved, as it changes.
const saveEvery = time.Second

// interruptedNotice ends a chat whose turn was cut off as Qogo quit.
const interruptedNotice = "Cut off when Qogo quit"

// working is how many chats run a turn or wait for an answer.
func (a *app) working() int {
	n := 0
	for _, ch := range a.chats {
		if ch.busy() || len(ch.perms) > 0 || ch.pending != nil {
			n++
		}
	}
	return n
}

// shutdown saves the window's state and ends what it runs, once, as the
// app quits.
func (a *app) shutdown() {
	if a.down {
		return
	}
	a.down = true
	a.saveState()
	a.closeAll()
}

// saveState puts what the chats, the projects and the history keep
// between launches in the settings, saving them when it changed.
func (a *app) saveState() {
	a.savedAt = time.Now()
	s := a.settings
	changed := false
	chats := maps.Clone(s.Chats)
	if chats == nil {
		chats = map[string]*settings.Chat{}
	}
	for _, ch := range a.chats {
		if r := a.chatRecord(ch); r != nil {
			chats[ch.id] = r
		} else {
			delete(chats, ch.id)
		}
	}
	for _, p := range a.projects {
		limit := p.limit
		if limit == chatBatch {
			limit = 0
		}
		terms := p.st.Terminals
		if p.termsRestored {
			terms = len(p.terms)
		}
		if p.st.Limit != limit || p.st.ChangesFile != p.git.chosen || p.st.Terminals != terms {
			p.st.Limit, p.st.ChangesFile, p.st.Terminals = limit, p.git.chosen, terms
			changed = true
		}
	}
	if w := a.window; !slices.Equal(w.History, a.hist) || w.HistAt != a.histAt {
		w.History, w.HistAt = slices.Clone(a.hist), a.histAt
		changed = true
	}
	old := s.Chats
	s.Chats = chats
	s.PruneChats()
	if len(s.Chats) == 0 {
		s.Chats = nil
	}
	if changed || !reflect.DeepEqual(old, s.Chats) {
		s.Changed()
		a.pruneImages()
	}
}

// chatRecord is what ch keeps between launches, nil for nothing: a new
// chat keeps what it was given to send, a session its model and mode too.
func (a *app) chatRecord(ch *chat) *settings.Chat {
	r := &settings.Chat{Folder: ch.proj.root, OnDisk: ch.onDisk, Modified: ch.modified.Round(0), Model: ch.model,
		Mode: ch.mode, Draft: ch.draft, Attach: a.saveImages(ch.attach), Unread: ch.unread,
		Interrupted: ch.interrupted || ch.busy() || len(ch.perms) > 0, TasksFolded: ch.tasksFolded}
	// A message waiting for the agent to start never reached qodercli.
	queue := ch.queue
	if ch.pending != nil {
		queue = append([]outgoing{*ch.pending}, queue...)
	}
	for i := range queue {
		r.Queue = append(r.Queue, settings.Message{Text: queue[i].text, Attach: a.saveImages(queue[i].attach)})
	}
	if !ch.onDisk && r.Draft == "" && len(r.Attach) == 0 && len(r.Queue) == 0 {
		return nil
	}
	if ch.loading {
		// Its view is not made yet: what it kept stays.
		if old := a.settings.Chats[ch.id]; old != nil {
			r.Opened, r.Groups, r.Scroll = old.Opened, old.Groups, old.Scroll
		}
		return r
	}
	if len(ch.open) > 0 || len(ch.groups) > 0 {
		index := make(map[*transcript.Item]int, len(ch.tr.Items))
		for i, it := range ch.tr.Items {
			index[it] = i
		}
		for it, on := range ch.open {
			if i, ok := index[it]; ok && on {
				r.Opened = append(r.Opened, i)
			}
		}
		slices.Sort(r.Opened)
		for it, on := range ch.groups {
			if i, ok := index[it]; ok {
				if r.Groups == nil {
					r.Groups = map[int]bool{}
				}
				r.Groups[i] = on
			}
		}
	}
	switch first, last := ch.list.Visible(); {
	case ch.scrollTo >= 0:
		r.Scroll = &ch.scrollTo
	case last >= first && !ch.list.AtEnd() && first < len(ch.rows) && ch.rows[first].kind != rowStatus:
		i := ch.rows[first].item
		r.Scroll = &i
	}
	return r
}

// restoreState makes the window as the last launch left it: the history,
// the projects' views, and the chats that kept something to show.
func (a *app) restoreState() {
	w := a.window
	a.hist = slices.Clone(w.History)
	a.histAt = min(max(w.HistAt, 0), max(len(a.hist)-1, 0))
	for _, p := range a.projects {
		if p.st.Limit > chatBatch {
			p.limit = p.st.Limit
		}
		p.git.chosen = p.st.ChangesFile
	}
	for _, id := range slices.Sorted(maps.Keys(a.settings.Chats)) {
		r := a.settings.Chats[id]
		p := a.projectOf(r.Folder)
		if p == nil || a.chatByID(id) != nil {
			continue
		}
		if r.OnDisk && id != w.Session && r.Draft == "" && len(r.Attach) == 0 && len(r.Queue) == 0 && !r.Unread &&
			!r.Interrupted {
			// Only its model and mode, which it takes once opened.
			continue
		}
		ch := a.newChatState(p, id)
		a.chats = append(a.chats, ch)
		if r.OnDisk {
			ch.onDisk, ch.loading = true, true
			a.loadChat(ch, filepath.Join(sessions.Dir(a.sessionsRoot, p.root), id+".jsonl"))
		}
	}
	a.pruneImages()
	if dir := a.settings.ImageCacheDir(); dir != "" {
		go pruneImageCache(dir)
	}
}

// applyRecord gives a chat made for session id what it kept.
func (a *app) applyRecord(ch *chat) {
	r := a.settings.Chats[ch.id]
	if r == nil {
		return
	}
	if r.Model != "" {
		ch.model = r.Model
	}
	if r.Mode != "" {
		ch.mode = r.Mode
	}
	ch.modified = r.Modified
	ch.draft = r.Draft
	ch.attach = a.loadImages(r.Attach)
	for _, m := range r.Queue {
		ch.queue = append(ch.queue, outgoing{text: m.Text, attach: a.loadImages(m.Attach)})
	}
	ch.unread, ch.interrupted, ch.tasksFolded = r.Unread, r.Interrupted, r.TasksFolded
	if r.Scroll != nil {
		ch.scrollTo = *r.Scroll
	}
	ch.kept = r
}

// applyView opens what the user had opened in ch's transcript, once it
// is read, and says when its turn was cut off.
func applyView(ch *chat) {
	r := ch.kept
	ch.kept = nil
	if r == nil {
		return
	}
	items := ch.tr.Items
	for _, i := range r.Opened {
		if i >= 0 && i < len(items) {
			ch.open[items[i]] = true
		}
	}
	for i, on := range r.Groups {
		if i >= 0 && i < len(items) {
			if ch.groups == nil {
				ch.groups = map[*transcript.Item]bool{}
			}
			ch.groups[items[i]] = on
		}
	}
	if ch.interrupted {
		ch.tr.AddNotice(interruptedNotice)
	}
}

// scrollRow is the row of ch's list that shows item, the last before it
// when it is in a group folded.
func scrollRow(rows []tRow, item int) int {
	r := 0
	for i, row := range rows {
		if row.kind == rowStatus || row.item > item {
			break
		}
		r = i
	}
	return r
}

// saveImages keeps the images in files of the attachments folder, which
// they are written to once.
func (a *app) saveImages(attach []attachment) []settings.Image {
	dir := a.settings.AttachmentsDir()
	if dir == "" || len(attach) == 0 {
		return nil
	}
	var out []settings.Image
	for i := range attach {
		at := &attach[i]
		if at.file == "" {
			data, err := base64.StdEncoding.DecodeString(at.src.Data)
			if err != nil {
				continue
			}
			sum := sha256.Sum256(data)
			name := hex.EncodeToString(sum[:12]) + imageExt(at.src.MediaType)
			os.MkdirAll(dir, 0o755)
			if _, err := os.Stat(filepath.Join(dir, name)); err != nil {
				if os.WriteFile(filepath.Join(dir, name), data, 0o644) != nil {
					continue
				}
			}
			at.file = name
		}
		out = append(out, settings.Image{Name: at.name, File: at.file})
	}
	return out
}

// loadImages reads the images kept, leaving out those gone.
func (a *app) loadImages(images []settings.Image) []attachment {
	dir := a.settings.AttachmentsDir()
	var out []attachment
	for _, im := range images {
		data, err := os.ReadFile(filepath.Join(dir, filepath.Base(im.File)))
		if err != nil {
			continue
		}
		if at, err := newAttachment(im.Name, data); err == nil {
			at.file = im.File
			out = append(out, at)
		}
	}
	return out
}

// pruneImages removes the files of the attachments folder no chat keeps.
func (a *app) pruneImages() {
	dir := a.settings.AttachmentsDir()
	if dir == "" {
		return
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	used := map[string]bool{}
	for _, r := range a.settings.Chats {
		for _, im := range r.Attach {
			used[im.File] = true
		}
		for _, m := range r.Queue {
			for _, im := range m.Attach {
				used[im.File] = true
			}
		}
	}
	for _, ch := range a.chats {
		for _, at := range ch.attach {
			used[at.file] = true
		}
	}
	for _, e := range entries {
		if !used[e.Name()] {
			os.Remove(filepath.Join(dir, e.Name()))
		}
	}
}

func imageExt(mediaType string) string {
	switch mediaType {
	case "image/jpeg":
		return ".jpg"
	case "image/gif":
		return ".gif"
	case "image/webp":
		return ".webp"
	}
	return ".png"
}
