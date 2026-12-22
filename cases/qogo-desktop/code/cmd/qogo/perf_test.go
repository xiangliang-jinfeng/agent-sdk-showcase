package main

import (
	"bytes"
	"fmt"
	"image/png"
	"strings"
	"testing"
	"time"

	"qogo/internal/agent"
	"qogo/internal/sessions"
)

// bigWindow is a window of many projects, each of many sessions, showing
// a long chat.
func bigWindow(b *testing.B) *harness {
	t := &testing.T{}
	dir := b.TempDir()
	hn := newHarness(t, dir)
	hn.tt.SetSize(1400, 900)
	hn.tt.Frame()
	a := hn.a
	for i := range 20 {
		pr := a.addProject(fmt.Sprintf("%s/p%02d", dir, i))
		pr.listedOnce = true
		pr.rev++
		for j := range 300 {
			pr.listed = append(pr.listed, sessions.Session{ID: fmt.Sprintf("p%d-s%d", i, j),
				Title: fmt.Sprintf("Session %d of project %d about something", j, i), Modified: time.Now().Add(-time.Duration(i*300+j) * time.Minute)})
		}
	}
	hn.send("start")
	r := hn.run(0)
	hn.until("sent", func() bool { return len(r.sentCopy()) == 1 })
	var evs []agent.Event
	for k := range 150 {
		id := fmt.Sprint("m", k)
		evs = append(evs,
			agent.MessageEvent{Message: agent.Message{Role: "assistant", ID: id, Content: []agent.Block{
				{Type: "text", Text: "Some **text** with `code` and a list:\n\n- one\n- two\n\n```go\nfunc f() int {\n\treturn 1\n}\n```"},
				{Type: "tool_use", ID: "t" + id, Name: "Edit", Input: []byte(`{"file_path":"/x/main.go","old_string":"a\nb\nc","new_string":"a\nB\nc"}`)},
			}}},
			agent.MessageEvent{Message: agent.Message{Role: "user", Content: []agent.Block{{Type: "tool_result", ToolUseID: "t" + id, Content: []byte(`"ok"`)}}}},
		)
	}
	hn.emit(r, evs...)
	return hn
}

// refresh moves the clock on by one refresh of the display, drawing the
// frame a window would: Frame, with the clock standing still, draws again
// and again while a spinner turns.
func (hn *harness) refresh() { hn.tt.Advance(time.Second / 60) }

// go test -run '^$' -bench Frame ./cmd/qogo
func BenchmarkFrame(b *testing.B) {
	hn := bigWindow(b)
	for b.Loop() {
		hn.refresh()
	}
}

func BenchmarkEntries(b *testing.B) {
	hn := bigWindow(b)
	for b.Loop() {
		hn.a.entries(hn.a.proj)
	}
}

func BenchmarkBarItems(b *testing.B) {
	hn := bigWindow(b)
	for _, query := range []string{"", "session", "no-match"} {
		b.Run("query="+query, func(b *testing.B) {
			hn.a.bar.query = query
			for b.Loop() {
				hn.a.barItems()
			}
		})
	}
}

func BenchmarkMentionAt(b *testing.B) {
	text := strings.Repeat("Explain the code in this project. ", 120)
	for b.Loop() {
		mentionAt(text, len(text))
	}
}

func TestDuckAssetDimensions(t *testing.T) {
	for _, tc := range []struct {
		name       string
		png        []byte
		wantPixels int
	}{
		{"dark application icon", duckDarkPNG, 1024},
		{"light application icon", duckLightPNG, 1024},
		{"display", duckDisplayPNG, 192},
	} {
		cfg, err := png.DecodeConfig(bytes.NewReader(tc.png))
		if err != nil {
			t.Fatalf("%s: %v", tc.name, err)
		}
		if cfg.Width != tc.wantPixels || cfg.Height != tc.wantPixels {
			t.Errorf("%s is %dx%d, want %dx%d", tc.name, cfg.Width, cfg.Height, tc.wantPixels, tc.wantPixels)
		}
	}
	if w, h := duck.Size(); w != 192 || h != 192 {
		t.Errorf("decoded display bitmap is %dx%d, want 192x192", w, h)
	}
}

func BenchmarkDuckDisplayDecode(b *testing.B) {
	b.ReportAllocs()
	for b.Loop() {
		mustBitmap(duckDisplayPNG)
	}
}

func BenchmarkSideRows(b *testing.B) {
	hn := bigWindow(b)
	for b.Loop() {
		hn.a.sideRowsCached()
	}
}

// go test -run '^$' -bench Stream ./cmd/qogo
// BenchmarkStream draws a frame for each delta of a long reply, prose and
// code, as it streams.
func BenchmarkStream(b *testing.B) {
	t := &testing.T{}
	hn := newHarness(t, b.TempDir())
	hn.tt.SetSize(1400, 900)
	hn.tt.Frame()
	hn.send("start")
	r := hn.run(0)
	hn.until("sent", func() bool { return len(r.sentCopy()) == 1 })
	var sb strings.Builder
	for i := range 40 {
		fmt.Fprintf(&sb, "## Step %d\n\nSome **prose** about `step %d`, long enough to wrap across the width of the chat once or twice.\n\n```go\nfunc step%d(x int) int {\n\treturn x * %d\n}\n```\n\n", i, i, i, i)
	}
	text := sb.String()
	const chunk = 24
	n := 0
	for b.Loop() {
		n++
		id := fmt.Sprint("m", n)
		r.handle(agent.MessageStart{ID: id})
		r.handle(agent.BlockStart{Index: 0, Kind: "text"})
		for i := 0; i < len(text); i += chunk {
			r.handle(agent.BlockDelta{Index: 0, Kind: "text", Text: text[i:min(i+chunk, len(text))]})
			hn.refresh()
		}
	}
	b.ReportMetric(float64(b.Elapsed().Nanoseconds())/float64(b.N)/float64((len(text)+chunk-1)/chunk), "ns/delta")
}

// go test -run '^$' -bench Typing ./cmd/qogo
// BenchmarkTyping draws a frame for each letter typed in the composer of a
// long chat.
func BenchmarkTyping(b *testing.B) {
	hn := bigWindow(b)
	hn.click("Message")
	for b.Loop() {
		if len(hn.a.cur.draft) >= 400 {
			hn.a.cur.draft = ""
			hn.tt.Frame()
		}
		hn.tt.Type("a")
		hn.refresh()
		if len(hn.a.cur.draft) > 400 {
			b.Fatalf("draft reset did not reach the editor: %d bytes", len(hn.a.cur.draft))
		}
	}
}

// BenchmarkMention draws frames with the menu of a project of many files
// open, a letter typed in each.
func BenchmarkMention(b *testing.B) {
	hn := bigWindow(b)
	files := make([]string, 20000)
	for i := range files {
		files[i] = fmt.Sprintf("pkg%03d/sub%02d/file_%05d.go", i%300, i%17, i)
	}
	x := &hn.a.cur.proj.files
	x.files, x.at = files, time.Now()
	hn.click("Message")
	hn.tt.Type("@f")
	hn.tt.Frame()
	for b.Loop() {
		hn.refresh()
	}
}

// BenchmarkStreamLong draws a frame a streamed word, at the end of a long
// chat.
func BenchmarkStreamLong(b *testing.B) {
	hn := bigWindow(b)
	r := hn.a.cur.run.(*fakeRun)
	r.handle(agent.MessageStart{ID: "s"})
	r.handle(agent.BlockStart{MessageID: "s", Index: 0, Kind: "text"})
	n := 0
	for b.Loop() {
		text := "word **and** `more`. "
		if n++; n%40 == 0 {
			text = "\n\n"
		}
		r.handle(agent.BlockDelta{MessageID: "s", Index: 0, Kind: "text", Text: text})
		hn.refresh()
	}
}

// BenchmarkScroll draws a frame a step of the wheel, up a long chat.
func BenchmarkScroll(b *testing.B) {
	hn := bigWindow(b)
	dy := float32(-40)
	n := 0
	for b.Loop() {
		if n++; n%200 == 0 {
			dy = -dy
		}
		hn.tt.Scroll(800, 400, 0, dy)
		hn.refresh()
	}
}
