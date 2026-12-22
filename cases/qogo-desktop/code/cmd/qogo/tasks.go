package main

import (
	"fmt"
	"slices"
	"time"

	"github.com/egoist/mygo/ui"

	"qogo/internal/agent"
	"qogo/internal/transcript"
)

// task is a task of the agent's list, as TaskCreate made it and
// TaskUpdate changed it.
type task struct {
	id      string
	subject string
	// active is what the task says while in progress, as "Running tests".
	active string
	status string // pending, in_progress or completed
}

// readTasks follows the task tools of a transcript's items into the
// list they make: a task made by each TaskCreate that ran, changed by
// each TaskUpdate that did. A task made again under an ID of the list
// starts a new list.
//
// subjects are the subject of the task each TaskUpdate changed, as the
// task was then.
func readTasks(items []*transcript.Item) (tasks []task, subjects map[*transcript.Item]string) {
	subjects = map[*transcript.Item]string{}
	find := func(id string) int {
		for i := range tasks {
			if tasks[i].id == id {
				return i
			}
		}
		return -1
	}
	for _, it := range items {
		if it.Kind != transcript.Tool || it.IsError || it.Input == nil {
			continue
		}
		switch it.ToolName {
		case "TaskCreate":
			made, ok := agent.DecodeTaskCreate(it.Structured, it.Output)
			if !ok {
				continue
			}
			if find(made.ID) >= 0 {
				tasks = nil
			}
			subject := str(it.Input, "subject")
			if subject == "" {
				subject = made.Subject
			}
			tasks = append(tasks, task{id: made.ID, subject: subject, active: str(it.Input, "activeForm"), status: "pending"})
		case "TaskUpdate":
			u, ok := agent.DecodeTaskUpdate(it.Structured, it.Output)
			if !ok {
				u.ID = str(it.Input, "taskId")
			}
			i := find(u.ID)
			if i >= 0 {
				subjects[it] = tasks[i].subject
			}
			if !ok || i < 0 {
				continue
			}
			st := u.Status
			if st == "" {
				st = str(it.Input, "status")
			}
			switch st {
			case "deleted":
				tasks = append(tasks[:i], tasks[i+1:]...)
				continue
			case "":
			default:
				tasks[i].status = st
			}
			if s := str(it.Input, "subject"); s != "" {
				tasks[i].subject = s
			}
			if s := str(it.Input, "activeForm"); s != "" {
				tasks[i].active = s
			}
		}
	}
	return tasks, subjects
}

// chatTasks are a chat's tasks, read again only when a task tool's item
// came or changed: a reply that streams leaves them be.
func chatTasks(ch *chat) []task {
	sig := 0
	for _, it := range ch.tr.Items {
		if it.Kind == transcript.Tool && (it.ToolName == "TaskCreate" || it.ToolName == "TaskUpdate") {
			sig = sig*31 + it.Rev + 1
		}
	}
	if sig != ch.taskSig || ch.taskSubjects == nil {
		ch.tasks, ch.taskSubjects = readTasks(ch.tr.Items)
		ch.taskSig = sig
	}
	return ch.tasks
}

// openTasks are the chat's tasks while any is left to do and the turn
// that runs, or ran last, worked on them: a list a turn before left
// unfinished does not come back.
func openTasks(ch *chat) []task {
	tasks := chatTasks(ch)
	left := false
	for _, t := range tasks {
		left = left || t.status != "completed"
	}
	if !left || !lastTurnTasks(ch.tr.Items) {
		return nil
	}
	return tasks
}

// lastTurnTasks reports whether the last turn used the task tools.
func lastTurnTasks(items []*transcript.Item) bool {
	for i := len(items) - 1; i >= 0 && items[i].Kind != transcript.User; i-- {
		if n := items[i].ToolName; n == "TaskCreate" || n == "TaskUpdate" {
			return true
		}
	}
	return false
}

// tasksView is the agent's task list in the tray over the composer: a
// line counting what is done, which folds it, over a row a task.
func (a *app) tasksView(c *ui.Context, ch *chat, tasks []task) {
	p := a.pal
	done := 0
	for _, t := range tasks {
		if t.status == "completed" {
			done++
		}
	}
	open := !ch.tasksFolded
	head := ui.ButtonBase(c).Height(34).Padding(0, 12).Gap(8).AlignItems(ui.Center).Justify(ui.Start).
		Label("Tasks").Expanded(open)
	progress := head.Animate("open", b2f(open), 150*time.Millisecond)
	col := p.muted
	if head.Hovered() {
		col = p.text
	}
	head.Children(func() {
		ui.Icon(c, iconListChecks).FontSize(13).TextColor(p.faint)
		ui.Text(c, "Tasks").FontSize(a.px(13)).FontWeight(500).TextColor(col)
		ui.Text(c, fmt.Sprintf("%d of %d done", done, len(tasks))).FontSize(12).TextColor(p.faint).FontFeatures("tnum").
			ContentTransition(ui.ContentTransition{Numeric: true})
		ui.Box(c).Grow(1)
		ui.Icon(c, iconChevronRight).FontSize(12).TextColor(p.faint).Rotate(90 * progress)
		// A line along the head's foot grows as the tasks get done.
		frac := head.AnimateTo("done", float32(done)/float32(max(len(tasks), 1)), ui.Smooth)
		w := max(head.Bounds().W-24, 0)
		ui.Box(c).Absolute().Left(12).Bottom(0).Width(w).Height(2).Radius(1).Background(p.fill3).PassThrough().
			Children(func() {
				ui.Box(c).Width(w * frac).Height(2).Radius(1).Background(p.success.Alpha(0.7))
			})
	})
	if head.Clicked() {
		ch.tasksFolded = open
	}
	if !open && progress == 0 {
		return
	}
	unfold(c, progress, func() ui.Element {
		return ui.Scroll(c).MaxHeight(176).Shrink(0).Children(func() {
			ui.Column(c).Padding(0, 12, 6).Gap(2).Children(func() {
				for i, t := range tasks {
					a.taskRow(c.Key(i), ch, t)
				}
			})
		})
	})
}

func (a *app) taskRow(c *ui.Context, ch *chat, t task) {
	p := a.pal
	ui.Row(c).MinHeight(24).Gap(8).AlignItems(ui.Center).Children(func() {
		mark := ui.Box(c).Size(14, 14).Center().Shrink(0)
		// The mark pops as the task's status changes (see statusMark).
		st := float32(slices.Index([]string{"pending", "in_progress", "completed"}, t.status))
		if far := min(1, abs(mark.AnimateTo("status", st, pop)-st)); far > 0 {
			sc := 1 - 0.6*far
			mark.Scale(sc, sc)
		}
		mark.Children(func() {
			switch t.status {
			case "completed":
				ui.Icon(c, iconCheck).FontSize(13).TextColor(p.success)
			case "in_progress":
				if ch.busy() {
					ui.Spinner(c).Size(12, 12)
				} else {
					ui.Box(c).Size(8, 8).Radius(4).Background(p.accent)
				}
			default:
				ui.Box(c).Size(10, 10).Radius(5).Border(1.2, p.quiet)
			}
		})
		text, col := t.subject, p.muted
		switch t.status {
		case "in_progress":
			if t.active != "" {
				text = t.active
			}
			col = p.text
		case "completed":
			col = p.faint
		}
		tx := ui.Text(c, text).FontSize(a.px(12.5)).TextColor(col).SingleLine().Shrink(1).MinWidth(0).
			ContentTransition(ui.ContentTransition{})
		switch {
		case t.status == "completed":
			tx.Strikethrough()
		case t.status == "in_progress" && ch.busy():
			a.glintingTo(c, tx, p.accent)
		}
	})
}

// taskStatusWords say a task's status as the list does.
var taskStatusWords = map[string]string{"in_progress": "started", "completed": "done", "pending": "to do",
	"deleted": "removed"}

// taskUpdateDetail says what a TaskUpdate call did: the task, by its
// subject as it was then where the chat shown has it, and what became of
// it.
func (a *app) taskUpdateDetail(it *transcript.Item) string {
	in := it.Input
	what := str(in, "subject")
	if what == "" && a.cur != nil {
		chatTasks(a.cur)
		what = a.cur.taskSubjects[it]
	}
	if what == "" {
		what = "#" + str(in, "taskId")
	}
	st := str(in, "status")
	if w, ok := taskStatusWords[st]; ok {
		st = w
	}
	if st == "" {
		return what
	}
	return what + " → " + st
}
