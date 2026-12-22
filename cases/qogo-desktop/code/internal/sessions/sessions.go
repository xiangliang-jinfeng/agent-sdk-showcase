// Package sessions reads the sessions qodercli keeps of a folder: one
// transcript a session, a JSON object a line, in
// ~/.qoder/projects/<the folder's path, with each character other than a
// letter or a digit a dash>/<session id>.jsonl.
package sessions

import (
	"bufio"
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"qogo/internal/agent"
	"qogo/internal/transcript"
)

// Session is a session of a folder.
type Session struct {
	ID       string
	Title    string
	Modified time.Time
	Path     string
}

// Root is the folder of qodercli's sessions: ~/.qoder/projects.
func Root() string {
	home, _ := os.UserHomeDir()
	return filepath.Join(home, ".qoder", "projects")
}

// Slug is the name of the folder of dir's sessions.
func Slug(dir string) string {
	var b strings.Builder
	for _, r := range dir {
		if r < 128 && (r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9') {
			b.WriteRune(r)
		} else {
			b.WriteByte('-')
		}
	}
	return b.String()
}

// Dir is the folder of dir's sessions under root.
func Dir(root, dir string) string { return filepath.Join(root, Slug(dir)) }

// List returns the sessions of dir under root, the one changed last first.
func List(root, dir string) []Session {
	folder := Dir(root, dir)
	entries, err := os.ReadDir(folder)
	if err != nil {
		return nil
	}
	var out []Session
	for _, e := range entries {
		name := e.Name()
		if e.IsDir() || !strings.HasSuffix(name, ".jsonl") {
			continue
		}
		info, err := e.Info()
		if err != nil || info.Size() == 0 {
			continue
		}
		p := filepath.Join(folder, name)
		title, ok := cachedTitle(p, info.Size(), info.ModTime())
		if !ok {
			continue
		}
		out = append(out, Session{ID: strings.TrimSuffix(name, ".jsonl"), Title: title, Modified: info.ModTime(), Path: p})
	}
	slices.SortStableFunc(out, func(a, b Session) int { return b.Modified.Compare(a.Modified) })
	return out
}

// titles are the titles read of transcripts, by path, kept while their
// size and time stay, so that listing the sessions again, as after each
// turn, reads only those that changed.
var titles struct {
	sync.Mutex
	m map[string]titled
}

type titled struct {
	size  int64
	mod   time.Time
	title string
	ok    bool
}

func cachedTitle(path string, size int64, mod time.Time) (string, bool) {
	titles.Lock()
	t, hit := titles.m[path]
	titles.Unlock()
	if hit && t.size == size && t.mod.Equal(mod) {
		return t.title, t.ok
	}
	title, ok := readTitle(path)
	titles.Lock()
	if titles.m == nil {
		titles.m = map[string]titled{}
	}
	titles.m[path] = titled{size, mod, title, ok}
	titles.Unlock()
	return title, ok
}

// entry is the fields of a transcript's line that title it.
type entry struct {
	Type        string `json:"type"`
	CustomTitle string `json:"customTitle"`
	AITitle     string `json:"aiTitle"`
	Summary     string `json:"summary"`
	LastPrompt  string `json:"lastPrompt"`
}

// readTitle reads a session's title: the one given it, else the AI's,
// else its summary, else the last prompt, else the first message typed.
// ok is false for a transcript with no message of the user's.
func readTitle(path string) (title string, ok bool) {
	f, err := os.Open(path)
	if err != nil {
		return "", false
	}
	defer f.Close()
	var custom, ai, summary, last, first string
	r := bufio.NewReaderSize(f, 1<<16)
	var buf []byte // a line longer than the reader's buffer
	for {
		chunk, err := r.ReadSlice('\n')
		if len(chunk) == 0 && err != nil {
			break
		}
		// qodercli writes the type first: a line of no type that titles,
		// such as a tool's long output, is passed over unread rather than
		// copied and searched.
		kind, known := lineType(chunk)
		// Decided now: kind is of the reader's buffer, which the rest of
		// a long line overwrites.
		isTitle, isUser := known && titling(kind), known && string(kind) == "user"
		want := !known || isTitle || first == "" && isUser
		line := chunk
		if err == bufio.ErrBufferFull {
			if want {
				buf = append(buf[:0], chunk...)
			}
			for err == bufio.ErrBufferFull {
				chunk, err = r.ReadSlice('\n')
				if want {
					buf = append(buf, chunk...)
				}
			}
			line = buf
		}
		if want {
			switch {
			case isTitle || !known && (bytes.Contains(line, []byte(`"type":"custom-title"`)) ||
				bytes.Contains(line, []byte(`"type":"ai-title"`)) ||
				bytes.Contains(line, []byte(`"type":"summary"`)) ||
				bytes.Contains(line, []byte(`"type":"last-prompt"`))):
				var e entry
				json.Unmarshal(line, &e)
				switch e.Type {
				case "custom-title":
					custom = e.CustomTitle
				case "ai-title":
					ai = e.AITitle
				case "summary":
					summary = e.Summary
				case "last-prompt":
					last = e.LastPrompt
				}
			case first == "" && isUser:
				if m, ok := agent.DecodeMessage(line); ok && !m.Synthetic && !m.Sidechain {
					first = m.Human
					if first == "" {
						first = m.Text()
					}
				}
			}
		}
		if err != nil {
			break
		}
	}
	first, _ = transcript.Prompt(first)
	last, _ = transcript.Prompt(last)
	for _, t := range []string{custom, ai, summary, first, last} {
		if t = oneLine(t); t != "" {
			return t, true
		}
	}
	return "", false
}

// lineType is the type of a transcript's line that starts with it, as
// qodercli writes them; known is false for a line that does not.
func lineType(line []byte) (kind []byte, known bool) {
	const prefix = `{"type":"`
	if !bytes.HasPrefix(line, []byte(prefix)) {
		return nil, false
	}
	rest := line[len(prefix):]
	end := bytes.IndexByte(rest, '"')
	if end < 0 {
		return nil, false
	}
	return rest[:end], true
}

// titling reports whether a line of the type titles its session.
func titling(kind []byte) bool {
	switch string(kind) {
	case "custom-title", "ai-title", "summary", "last-prompt":
		return true
	}
	return false
}

func oneLine(s string) string {
	s = strings.Join(strings.Fields(s), " ")
	if r := []rune(s); len(r) > 120 {
		s = string(r[:120]) + "…"
	}
	return s
}

// Load reads a session's transcript.
func Load(path string) (*transcript.Transcript, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	t := transcript.New()
	r := bufio.NewReaderSize(f, 1<<16)
	for {
		line, err := r.ReadBytes('\n')
		if len(line) > 0 {
			if m, ok := agent.DecodeMessage(line); ok {
				t.AddMessage(m)
			}
		}
		if err != nil {
			break
		}
	}
	// What was cut short when the session last ran is done.
	for _, it := range t.Items {
		if it.Kind == transcript.Tool {
			it.Finished = true
		}
	}
	t.EndTurns()
	return t, nil
}

// Rename gives the session of the transcript at path a title, as
// qodercli's rename does: a custom-title line at its end, which titles it
// before any other.
func Rename(path, id, title string) error {
	line, err := json.Marshal(struct {
		Type        string `json:"type"`
		SessionID   string `json:"sessionId"`
		CustomTitle string `json:"customTitle"`
	}{"custom-title", id, title})
	if err != nil {
		return err
	}
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_APPEND, 0)
	if err != nil {
		return err
	}
	// One write, so that it does not interleave with another's line.
	_, err = f.Write(append(line, '\n'))
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	return err
}
