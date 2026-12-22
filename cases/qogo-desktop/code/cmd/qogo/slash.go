package main

import (
	"strings"
	"unicode/utf8"

	"github.com/egoist/mygo/ui"

	"qogo/internal/agent"
)

// slashMenu is the menu of the CLI's skills that a draft starting with
// "/" opens over the composer.
type slashMenu struct {
	sel int
	// closed is the draft Escape closed the menu for; it opens again as
	// the draft changes.
	closed string
	// done is the skill chosen, whose name the composer writes.
	done string
}

// slashLimit is how many skills the menu shows at most.
const slashLimit = 50

// slashMatches are the CLI's skills whose names the draft begins, while
// the user writes a skill's name: "/" and letters with no space yet.
func (a *app) slashMatches(ch *chat) []agent.Skill {
	d := ch.draft
	if !strings.HasPrefix(d, "/") || strings.ContainsAny(d, " \n\t") || d == ch.slash.closed {
		return nil
	}
	_, skills, _ := a.cat.get()
	q := strings.ToLower(d[1:])
	var prefix, inside []agent.Skill
	for _, c := range skills {
		name := strings.ToLower(c.Name)
		switch {
		case strings.HasPrefix(name, q):
			prefix = append(prefix, c)
		case strings.Contains(name, q):
			inside = append(inside, c)
		}
	}
	out := append(prefix, inside...)
	// The skill written whole leaves nothing to choose.
	if len(out) == 1 && strings.EqualFold(out[0].Name, d[1:]) {
		return nil
	}
	return out[:min(len(out), slashLimit)]
}

// slashKey takes a key of the composer's while the menu shows: the
// arrows choose, and Tab and Enter write the skill. It reports whether
// it took the key.
func (ch *chat) slashKey(ev ui.InputEvent, matches []agent.Skill) bool {
	if len(matches) == 0 || ev.Kind != ui.InputKeyDown || ev.Mods&^ui.Shift != 0 {
		return false
	}
	m := &ch.slash
	switch ev.Key {
	case ui.KeyDown:
		m.sel = (m.sel + 1) % len(matches)
	case ui.KeyUp:
		m.sel = (m.sel - 1 + len(matches)) % len(matches)
	case ui.KeyTab, ui.KeyEnter:
		m.done = matches[clampInt(m.sel, 0, len(matches)-1)].Name
	default:
		return false
	}
	return true
}

// slashView shows the menu above the composer, whose box is at, and
// writes the skill clicked.
func (a *app) slashView(c *ui.Context, ch *chat, matches []agent.Skill, above float32) {
	m := &ch.slash
	m.sel = clampInt(m.sel, 0, len(matches)-1)
	rows := make([]suggestion, len(matches))
	// The letters typed after the "/", set apart in each name.
	typed := ""
	if len(ch.draft) > 1 {
		typed = ch.draft
	}
	for i, cmd := range matches {
		rows[i] = suggestion{key: cmd.Name, icon: iconSparkles, label: "/" + cmd.Name, hint: cmd.ArgumentHint,
			desc: cmd.Description, match: typed}
	}
	if i := a.suggestView(c.Key("slash"), "Skills", rows, m.sel, above); i >= 0 {
		m.done = matches[i].Name
		a.focusComposer = true
	}
}

// completeSlash writes the skill chosen in the menu as the draft's
// start, and reports where the caret goes, -1 for nothing chosen.
func (ch *chat) completeSlash() int {
	m := &ch.slash
	if m.done == "" {
		return -1
	}
	ch.draft = "/" + m.done + " "
	m.done, m.sel = "", 0
	return utf8.RuneCountInString(ch.draft)
}
