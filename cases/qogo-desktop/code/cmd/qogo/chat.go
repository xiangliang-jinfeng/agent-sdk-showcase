package main

import (
	"crypto/rand"
	"fmt"
	"os"
	"slices"
	"strings"
	"time"

	"github.com/egoist/mygo/ui"

	"qogo/internal/agent"
	"qogo/internal/sessions"
	"qogo/internal/settings"
	"qogo/internal/transcript"
)

// chat is a session of the agent in a project's folder: one on disk, one
// running, or a new one not yet sent to.
type chat struct {
	id    string
	proj  *project
	title string
	// customTitle is set for a title the user gave, which the agent's
	// does not replace; renameTo is one to write once the turn ends.
	customTitle bool
	renameTo    string
	tr          *transcript.Transcript
	// onDisk is set for a session qodercli keeps, which the agent
	// resumes, rather than starts.
	onDisk bool
	// loading is set while its transcript is read.
	loading bool
	// run is the agent while it runs; starting is set while it starts.
	run      runner
	starting bool
	// slot is the agent started last, whose events are followed.
	slot *runSlot
	// warm is set for an agent started ahead of a message, as qodercli
	// takes seconds to start, which ends when the chat is left without
	// one; pending is the message that waits for the agent to start.
	warm    bool
	pending *outgoing
	// perms are the agent's questions waiting for an answer.
	perms []*agent.Permission
	// queue are the messages sent while a turn ran, which go once it ends.
	queue []outgoing
	// attach are the images the composer will send with the draft.
	attach []attachment
	// undoAttach and redoAttach are the changes to attach that Undo and
	// Redo take back and make again while the draft is still editedDraft,
	// its text as the last change was made.
	undoAttach, redoAttach []attachEdit
	editedDraft            string
	model                  string
	mode                   string
	draft                  string
	// slash is the menu of skills over the composer.
	slash slashMenu
	// sendNow is set by Enter in the composer, for the next frame to send.
	sendNow bool
	// caretEnd puts the composer's caret at the end of the draft in the
	// next frame, as after the draft is written for the user.
	caretEnd bool
	// mention is the menu of files to mention of the composer's.
	mention mentionMenu
	// menuShown is set while the composer shows the menu of skills or of
	// files, over which the empty chat's prompts step back.
	menuShown bool
	list      ui.ListState
	// unread is set for a turn that ended or asks something while the chat
	// was not shown.
	unread   bool
	modified time.Time
	// turnAt is when the turn that runs, or ran last, began.
	turnAt time.Time
	// answers are the choices made on the questions of AskUserQuestion,
	// by request and question.
	answers map[string]map[string]string
	// open are the items the user opened, as a tool's output.
	open map[*transcript.Item]bool
	// groups are the groups of steps the user opened or folded, by their
	// first item; rows are the rows of the transcript's list, made again
	// each frame.
	groups map[*transcript.Item]bool
	rows   []tRow
	// tasks are the agent's task list, read from its transcript as its
	// task tools' items were at taskSig, and taskSubjects the subject of
	// the task each update changed.
	tasks        []task
	taskSubjects map[*transcript.Item]string
	taskSig      int
	// tasksFolded folds the task list to its line.
	tasksFolded bool
	// interrupted is set for a turn cut off as Qogo quit, until the next
	// message.
	interrupted bool
	// scrollTo is the item to scroll to once the chat shows, -1 for none,
	// and kept what the last launch kept of the chat, until its transcript
	// is read.
	scrollTo int
	kept     *settings.Chat
	// arriving are the items that came while the chat showed, which come
	// into view from the frame they first show in.
	arriving map[*transcript.Item]time.Time
}

// listedSession is a session of a project on disk.
type listedSession = sessions.Session

func newID() string {
	var b [16]byte
	rand.Read(b[:])
	b[6] = b[6]&0x0f | 0x40
	b[8] = b[8]&0x3f | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

func (a *app) newChatState(p *project, id string) *chat {
	ch := &chat{id: id, proj: p, tr: transcript.New(), model: a.settings.Model, mode: a.settings.PermissionMode,
		answers: map[string]map[string]string{}, open: map[*transcript.Item]bool{}, scrollTo: -1}
	ch.list.FollowEnd = true
	a.applyRecord(ch)
	return ch
}

// newChat shows a new chat in the project shown.
func (a *app) newChat() {
	if a.proj != nil {
		a.newChatIn(a.proj)
	}
}

// newChatIn shows a new chat in p, not yet sent to: the one already new,
// if any.
func (a *app) newChatIn(p *project) {
	for _, ch := range a.chats {
		if ch.proj == p && !ch.onDisk && len(ch.tr.Items) == 0 {
			a.show(ch)
			return
		}
	}
	ch := a.newChatState(p, newID())
	a.chats = append(a.chats, ch)
	a.show(ch)
}

// show makes ch the chat shown.
func (a *app) show(ch *chat) {
	if prev := a.cur; prev != nil && prev != ch {
		a.cool(prev)
	}
	a.record(ch.id)
	a.cur = ch
	a.proj = ch.proj
	a.window.Folder = ch.proj.root
	ch.proj.git.stale = true
	ch.unread = false
	a.window.Session = ch.id
	a.settings.Changed()
	a.focusComposer = true
	a.warmUp(ch)
}

// warmUp starts the agent of ch ahead of a message, so that the message
// does not wait for qodercli to start.
func (a *app) warmUp(ch *chat) {
	if ch.run != nil || ch.pending != nil {
		return
	}
	ch.warm = true
	if !ch.starting {
		a.startChat(ch)
	}
}

// cool ends the agent of ch when it was started ahead of a message that
// never came; one still starting ends once it runs.
func (a *app) cool(ch *chat) {
	if !ch.warm || ch.pending != nil {
		return
	}
	ch.warm = false
	if ch.run != nil {
		ch.slot.closed = true
		go ch.run.Close()
		ch.run = nil
	}
}

// chatByID returns the chat of session id open, nil for none.
func (a *app) chatByID(id string) *chat {
	for _, ch := range a.chats {
		if ch.id == id {
			return ch
		}
	}
	return nil
}

// openSession shows a session of p, reading its transcript the first
// time.
func (a *app) openSession(p *project, s listedSession) {
	if ch := a.chatByID(s.ID); ch != nil {
		a.show(ch)
		return
	}
	ch := a.newChatState(p, s.ID)
	ch.onDisk, ch.title, ch.modified, ch.loading = true, s.Title, s.Modified, true
	a.chats = append(a.chats, ch)
	a.show(ch)
	a.loadChat(ch, s.Path)
}

// loadChat reads the transcript of ch at path, in the background.
func (a *app) loadChat(ch *chat, path string) {
	go func() {
		tr, err := sessions.Load(path)
		a.post(func() {
			ch.loading = false
			if err != nil {
				a.fail("Could not read the session: %v", err)
				return
			}
			// What came while it loaded, as a message sent at once, follows.
			tr.Items = append(tr.Items, ch.tr.Items...)
			tr.Running = ch.tr.Running
			ch.tr = tr
			applyView(ch)
			if ch.scrollTo < 0 {
				ch.list.ScrollToEnd()
			}
		})
	}()
}

// refreshSessions lists p's sessions again, in the background, and shows
// the one named show once listed, if no chat is shown and p is the
// project shown.
func (a *app) refreshSessions(p *project, show string) {
	if p.listing {
		return
	}
	p.listing = true
	root, dir := a.sessionsRoot, p.root
	go func() {
		list := sessions.List(root, dir)
		a.post(func() {
			p.listing, p.listedOnce = false, true
			p.listed = list
			p.rev++
			for _, s := range list {
				if ch := a.chatByID(s.ID); ch != nil && ch.title == "" {
					ch.title = s.Title
				}
			}
			if a.cur == nil && a.proj == p {
				if ch := a.chatByID(show); ch != nil && ch.proj == p && !slices.Contains(p.st.Archived, show) {
					a.show(ch)
					return
				}
				for _, s := range list {
					if s.ID == show && !slices.Contains(p.st.Archived, s.ID) {
						a.openSession(p, s)
						return
					}
				}
				a.newChatIn(p)
			}
		})
	}()
}

// entry is a row of the sidebar: a chat open, or a session on disk.
type entry struct {
	id          string
	title       string
	foldedTitle string
	modified    time.Time
	ch          *chat
	listed      *listedSession
}

// unsent is when a chat not yet sent to changed: after any other, for it
// to come first, and the same at each frame, for the entries to be kept.
var unsent = time.Date(9999, 1, 1, 0, 0, 0, 0, time.UTC)

// entries are p's chats, the latest first: those open, which a new one
// empty is not but when shown, and its other sessions, but those
// archived. They are made again only when p's sessions on disk or the
// entries of its open chats changed.
func (a *app) entries(p *project) []entry {
	clear(p.entsScratch)
	open := p.entsScratch[:0]
	for _, ch := range a.chats {
		if ch.proj != p || !ch.onDisk && len(ch.tr.Items) == 0 && ch != a.cur {
			continue
		}
		t := ch.title
		if t == "" {
			t = ch.firstMessage()
		}
		m := ch.modified
		if m.IsZero() {
			m = unsent
		}
		open = append(open, entry{id: ch.id, title: t, modified: m, ch: ch})
	}
	if p.entsRev == p.rev && slices.Equal(open, p.entsOpen) {
		p.entsScratch = open
		return p.ents
	}
	var out []entry
	seen := map[string]bool{}
	for _, id := range p.st.Archived {
		seen[id] = true
	}
	for _, e := range open {
		if !seen[e.id] {
			seen[e.id] = true
			out = append(out, e)
		}
	}
	for i := range p.listed {
		s := &p.listed[i]
		if seen[s.ID] {
			continue
		}
		out = append(out, entry{id: s.ID, title: s.Title, modified: s.Modified, listed: s})
	}
	slices.SortStableFunc(out, func(x, y entry) int { return y.modified.Compare(x.modified) })
	for i := range out {
		out[i].foldedTitle = strings.ToLower(a.entryTitle(out[i]))
	}
	p.entsScratch, p.entsOpen = p.entsOpen, open
	p.ents, p.entsRev = out, p.rev
	return out
}

// firstMessage is the chat's first message of the user's, on a line.
func (ch *chat) firstMessage() string {
	for _, it := range ch.tr.Items {
		if it.Kind == transcript.User {
			return strings.Join(strings.Fields(it.Text), " ")
		}
	}
	return ""
}

// busy reports whether the chat's agent works on a turn.
func (ch *chat) busy() bool { return ch.tr.Running }

// outgoing is a message of the user's to send: its text, and the images
// that go with it.
type outgoing struct {
	text   string
	attach []attachment
}

// images are the images of the message, as the agent takes them.
func (m outgoing) images() []agent.ImageSource {
	var out []agent.ImageSource
	for _, at := range m.attach {
		out = append(out, at.src)
	}
	return out
}

// send sends a message of the user's in ch, with the images attached: at
// once, starting the agent when it does not run, or once the turn that
// runs ends.
func (a *app) send(ch *chat, text string, attach ...attachment) {
	m := outgoing{text: strings.TrimSpace(text), attach: attach}
	if m.text == "" && len(attach) == 0 {
		return
	}
	if ch.busy() {
		ch.queue = append(ch.queue, m)
		return
	}
	n := len(ch.tr.Items)
	ch.tr.AddUser(m.text, m.images()...)
	a.arrived(ch, n)
	ch.interrupted = false
	ch.modified = time.Now()
	ch.turnAt = ch.modified
	ch.list.ScrollToEnd()
	if ch.title == "" {
		ch.title = ch.firstMessage()
	}
	switch {
	case ch.run != nil:
		a.deliver(ch, m)
	case ch.starting:
		ch.pending = &m
	default:
		ch.pending = &m
		a.startChat(ch)
	}
}

// deliver hands a message to the running agent.
func (a *app) deliver(ch *chat, m outgoing) {
	ch.warm = false
	ch.onDisk = true
	if err := ch.run.Send(m.text, m.images()...); err != nil {
		ch.tr.Apply(agent.Exit{Err: err})
		ch.run = nil
	}
}

// startChat starts the agent of ch, resuming its session when qodercli
// keeps it, and sends the message pending once it runs.
func (a *app) startChat(ch *chat) {
	ch.starting = true
	opts := agent.Options{Dir: ch.proj.root, Model: ch.model, PermissionMode: ch.mode}
	if ch.onDisk {
		opts.Resume = ch.id
	} else {
		opts.SessionID = ch.id
	}
	override, find, start, env := a.settings.QodercliPath, a.findCLI, a.start, a.env
	// exited is set once the agent ended, as it may before Start returns.
	slot := &runSlot{}
	ch.slot = slot
	go func() {
		opts.Path = find(override)
		if opts.Path == "" {
			a.post(func() {
				ch.starting = false
				// An agent started ahead of a message fails quietly; the
				// message says why.
				if ch.pending != nil {
					ch.pending = nil
					ch.tr.Apply(agent.Exit{Err: fmt.Errorf("qodercli was not found: install it from qoder.com/cli, or choose where it is in Settings")})
				}
			})
			return
		}
		opts.Env = env()
		run, err := start(opts, func(e agent.Event) { a.post(func() { a.onEvent(ch, slot, e) }) })
		a.post(func() {
			ch.starting = false
			m := ch.pending
			ch.pending = nil
			if err != nil {
				if m != nil {
					ch.tr.Apply(agent.Exit{Err: err})
				}
				return
			}
			if slot.exited {
				return
			}
			// The chat was left before its agent ran.
			if m == nil && !ch.warm {
				slot.closed = true
				go run.Close()
				return
			}
			slot.run = run
			ch.run = run
			// The model or the mode changed while it started.
			if model := ch.model; model != "" && model != opts.Model {
				go run.SetModel(model)
			}
			if mode := ch.mode; mode != "" && mode != opts.PermissionMode {
				go run.SetPermissionMode(mode)
			}
			if m != nil {
				a.deliver(ch, *m)
			}
		})
	}()
}

type runSlot struct {
	run    runner
	exited bool
	// closed is set for an agent ended as it was not needed, whose events
	// but what it offers are not followed.
	closed bool
}

// onEvent follows an event of ch's agent, on the main thread.
func (a *app) onEvent(ch *chat, slot *runSlot, e agent.Event) {
	defer a.arrived(ch, len(ch.tr.Items))
	if slot.closed {
		if r, ok := e.(agent.Ready); ok && r.Err == nil {
			a.cat.set(r)
		}
		return
	}
	switch e := e.(type) {
	case agent.Init:
		if e.SessionID != "" && e.SessionID != ch.id {
			delete(a.settings.Chats, ch.id)
			ch.id = e.SessionID
			if a.cur == ch {
				a.window.Session = ch.id
				a.settings.Changed()
			}
		}
		if ch.model == "" {
			ch.model = e.Model
		}
	case agent.Ready:
		if e.Err != nil {
			a.fail("The agent did not start: %v", e.Err)
			return
		}
		a.cat.set(e)
	case *agent.Permission:
		ch.perms = append(ch.perms, e)
		if a.cur != ch {
			ch.unread = true
		}
	case agent.Canceled:
		ch.perms = slices.DeleteFunc(ch.perms, func(p *agent.Permission) bool { return p.RequestID == e.RequestID })
	case agent.Title:
		if !ch.customTitle {
			ch.title = e.Title
		}
	case agent.Result:
		// What the turn took is the wait from the message on, which the
		// CLI's own count, of the model's work alone, is not.
		if !ch.turnAt.IsZero() {
			e.DurationMS = int(time.Since(ch.turnAt).Milliseconds())
		}
		if e.IsError && (notSignedIn(e.Text) || slices.ContainsFunc(e.Errors, notSignedIn)) {
			a.cat.signedOut()
		}
		ch.tr.Apply(e)
		ch.perms = nil
		ch.modified = time.Now()
		if a.cur != ch {
			ch.unread = true
		}
		if t := ch.renameTo; t != "" {
			ch.renameTo = ""
			a.writeTitle(ch.proj, ch.id, t)
		}
		a.refreshSessions(ch.proj, "")
		ch.proj.git.stale = true
		if len(ch.queue) > 0 {
			next := ch.queue[0]
			ch.queue = ch.queue[1:]
			a.send(ch, next.text, next.attach...)
		}
	case agent.Exit:
		slot.exited = true
		if notSignedIn(e.Stderr) || e.Err != nil && notSignedIn(e.Err.Error()) {
			a.cat.signedOut()
		}
		ch.tr.Apply(e)
		ch.perms = nil
		if ch.run == slot.run {
			ch.run = nil
		}
		ch.proj.git.stale = true
	default:
		ch.tr.Apply(e)
	}
}

// stop interrupts the turn that runs in ch.
func (a *app) stop(ch *chat) {
	if ch.run == nil || !ch.tr.Running {
		return
	}
	run := ch.run
	ch.perms = nil
	go func() {
		if err := run.Interrupt(); err != nil {
			a.post(func() { a.fail("Could not stop the agent: %v", err) })
		}
	}()
}

// answer answers a question of ch's agent.
func (a *app) answer(ch *chat, p *agent.Permission, d agent.Decision) {
	ch.perms = slices.DeleteFunc(ch.perms, func(q *agent.Permission) bool { return q == p })
	delete(ch.answers, p.RequestID)
	if ch.run == nil {
		return
	}
	if err := ch.run.Answer(p, d); err != nil {
		a.fail("Could not answer the agent: %v", err)
	}
}

// setModel sets the model of ch, and of the chats to come.
func (a *app) setModel(ch *chat, model string) {
	ch.model = model
	a.settings.Model = model
	a.settings.Changed()
	if run := ch.run; run != nil {
		go func() {
			if err := run.SetModel(model); err != nil {
				a.post(func() { a.fail("Could not change the model: %v", err) })
			}
		}()
	}
}

// setMode sets how ch's agent may use tools, and the chats' to come.
func (a *app) setMode(ch *chat, mode string) {
	ch.mode = mode
	a.settings.PermissionMode = mode
	a.settings.Changed()
	if run := ch.run; run != nil {
		go func() {
			if err := run.SetPermissionMode(mode); err != nil {
				a.post(func() { a.fail("Could not change the permission mode: %v", err) })
			}
		}()
	}
}

// closeChats ends the agents of every chat.
func (a *app) closeChats() {
	for _, ch := range a.chats {
		if ch.run != nil {
			go ch.run.Close()
			ch.run = nil
		}
	}
}

// probe asks the CLI once for what it offers, as no chat has started yet,
// so that the model menu lists the models.
func (a *app) probe() {
	// The agent of the chat shown, started ahead of a message, tells.
	if a.proj != nil {
		return
	}
	// What the last run kept shows meanwhile.
	if !a.cat.needsProbe() {
		return
	}
	override, find, start, cat, env := a.settings.QodercliPath, a.findCLI, a.start, a.cat, a.env
	dir := ""
	if a.proj != nil {
		dir = a.proj.root
	} else {
		dir, _ = os.UserHomeDir()
	}
	go func() {
		path := find(override)
		if path == "" {
			return
		}
		done := make(chan struct{})
		var once bool
		run, err := start(agent.Options{Path: path, Dir: dir, Env: env(), Args: []string{"--no-session-persistence"}},
			func(e agent.Event) {
				if r, ok := e.(agent.Ready); ok && !once {
					once = true
					if r.Err == nil {
						cat.set(r)
						a.invalidate()
					}
					close(done)
				}
			})
		if err != nil {
			return
		}
		select {
		case <-done:
		case <-time.After(90 * time.Second):
		}
		run.Close()
	}()
}

// modelName is the name of a model to show.
func (a *app) modelName(value string) string {
	models, _, _ := a.cat.get()
	for _, m := range models {
		if m.Value == value {
			return m.Name()
		}
	}
	if value == "" {
		for _, m := range models {
			if m.IsDefault {
				return m.Name()
			}
		}
		return "Default model"
	}
	return value
}

// modes are the permission modes, as the composer offers them.
var modes = []struct{ value, name, hint string }{
	{"default", "Ask", "Ask before running commands and editing files"},
	{"acceptEdits", "Accept edits", "Edit files without asking"},
	{"plan", "Plan", "Plan first, without changing anything"},
	{"bypassPermissions", "Bypass", "Run every tool without asking"},
}

func modeName(value string) string {
	for _, m := range modes {
		if m.value == value {
			return m.name
		}
	}
	return "Ask"
}
