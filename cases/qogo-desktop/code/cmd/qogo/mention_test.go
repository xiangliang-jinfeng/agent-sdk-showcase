package main

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/egoist/mygo/ui"
)

func TestMentionAt(t *testing.T) {
	for _, tc := range []struct {
		text  string
		caret int
		start int
		query string
	}{
		{"@", 1, 0, ""},
		{"look at @mai", 12, 8, "mai"},
		{"look at @mai now", 12, 8, "mai"},
		{"mail@host", 9, -1, ""},
		{"no mention", 10, -1, ""},
		{"@a @b", 2, 0, "a"},
		{"", 0, -1, ""},
		{"你好 @文档.go 后续", 9, 3, "文档.go"},
		{"你好 @文档.go 后续", 6, 3, "文档"},
		{"你好 @文档.go 后续", 3, -1, ""},
		{"你好 @文档.go 后续", 4, 3, ""},
		{"@é🙂", 3, 0, "é🙂"},
		{"@e\u0301", 3, 0, "e\u0301"},
		{"前\u3000@路", 4, 2, "路"},
		{"前\u00a0@路", 4, 2, "路"},
		{"你好\n@文", 5, 3, "文"},
		{"😀mail@主机", 8, -1, ""},
		{"你好 @文 后续", 7, -1, ""},
		{"@文🙂", -1, -1, ""},
		{"@文🙂", 0, -1, ""},
		{"@文🙂", 4, -1, ""},
		{"@文🙂", len("@文🙂"), -1, ""}, // Byte offsets are not rune offsets.
		{"plain 日本🙂", -1, -1, ""},
		{"plain 日本🙂", 0, -1, ""},
		{"plain 日本🙂", 1000, -1, ""},
		{"", -1, -1, ""},
		{"", 1, -1, ""},
	} {
		start, q := mentionAt(tc.text, tc.caret)
		if start != tc.start || q != tc.query {
			t.Errorf("mentionAt(%q, %d) = %d, %q; want %d, %q", tc.text, tc.caret, start, q, tc.start, tc.query)
		}
	}
}

func TestMatchFiles(t *testing.T) {
	files := []string{"cmd/qogo/main.go", "README.md", "internal/agent/main_test.go", "docs/domain.md", "x/y/zmain.go"}
	got := matchFiles(files, "main")
	want := []string{"cmd/qogo/main.go", "internal/agent/main_test.go", "x/y/zmain.go", "docs/domain.md"}
	if len(got) < 3 || !slices.Equal(got[:3], want[:3]) {
		t.Errorf("matchFiles(main) = %q", got)
	}
	if got := matchFiles(files, "rdm"); !slices.Equal(got, []string{"README.md"}) {
		t.Errorf("matchFiles(rdm) = %q", got)
	}
	if got := matchFiles(files, ""); got[0] != "README.md" {
		t.Errorf("matchFiles() = %q", got)
	}
}

// "@" offers the project's files; typing narrows them, and Tab writes the
// one chosen in place of the word typed.
func TestMentionMenu(t *testing.T) {
	dir := t.TempDir()
	for _, f := range []string{"main.go", "internal/server.go", "node_modules/x/index.js"} {
		os.MkdirAll(filepath.Join(dir, filepath.Dir(f)), 0o755)
		os.WriteFile(filepath.Join(dir, f), nil, 0o644)
	}
	hn := newHarness(t, dir)
	hn.tt.Frame()
	hn.click("Message")
	hn.tt.Type("look at @")
	hn.until("the files", func() bool { hn.tt.Frame(); return hn.tt.HasText("server.go") })
	if !hn.tt.HasText("main.go") || hn.tt.HasText("index.js") {
		t.Fatalf("texts %q", hn.tt.Texts())
	}
	hn.tt.Type("serv")
	hn.tt.Frame()
	if hn.tt.HasText("main.go") {
		t.Errorf("not narrowed: %q", hn.tt.Texts())
	}
	hn.tt.Key(0, ui.KeyTab)
	hn.tt.Frame()
	hn.tt.Frame()
	if hn.a.cur.draft != "look at @internal/server.go " {
		t.Fatalf("draft %q", hn.a.cur.draft)
	}
	hn.tt.Type("please")
	hn.tt.Frame()
	if hn.a.cur.draft != "look at @internal/server.go please" || hn.tt.HasText("main.go") {
		t.Errorf("draft %q, texts %q", hn.a.cur.draft, hn.tt.Texts())
	}

	hn.tt.Type(" @ma")
	hn.tt.Frame()
	hn.tt.Key(0, ui.KeyEscape)
	hn.tt.Frame()
	if hn.tt.HasText("main.go") {
		t.Errorf("Escape left the menu: %q", hn.tt.Texts())
	}
}

// A message queued goes back to the composer with Edit.
func TestQueueEdit(t *testing.T) {
	hn := newHarness(t, t.TempDir())
	hn.tt.Frame()
	hn.send("first")
	r := hn.run(0)
	hn.until("sent", func() bool { return len(r.sentCopy()) == 1 })
	hn.send("second")
	hn.click("Edit")
	hn.tt.Frame()
	if len(hn.a.cur.queue) != 0 || hn.a.cur.draft != "second" {
		t.Errorf("queue %+v, draft %q", hn.a.cur.queue, hn.a.cur.draft)
	}
}

func TestMentionAtPlainDraftAllocs(t *testing.T) {
	for _, tc := range []struct{ name, unit string }{
		{"ASCII", "a long plain draft without mentions\n"},
		{"Unicode", "日本語 🙂 café e\u0301 plain draft\n"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			draft := strings.Repeat(tc.unit, 4096)
			n := utf8.RuneCountInString(draft)
			for _, caret := range []int{-1, 0, n / 2, n, n + 1, len(draft) + 1} {
				var start int
				var query string
				allocs := testing.AllocsPerRun(100, func() {
					start, query = mentionAt(draft, caret)
				})
				if start != -1 || query != "" {
					t.Fatalf("caret %d: got %d, %q, want -1, empty", caret, start, query)
				}
				if allocs != 0 {
					t.Errorf("caret %d: %g allocations, want zero", caret, allocs)
				}
			}
		})
	}
}

func TestCompleteMentionUnicodeCaret(t *testing.T) {
	for _, tc := range []struct{ draft, want, beforeCaret string }{
		{"你好 @文档 后续", "你好 @目录/é🙂.go 后续", "你好 @目录/é🙂.go"},
		{"你好 @文档", "你好 @目录/é🙂.go ", "你好 @目录/é🙂.go "},
		{"你好 @文档.go", "你好 @目录/é🙂.go .go", "你好 @目录/é🙂.go "},
	} {
		ch := &chat{draft: tc.draft}
		start, query := mentionAt(ch.draft, 6)
		if start != 3 || query != "文档" {
			t.Fatalf("mentionAt(%q, 6) = %d, %q", ch.draft, start, query)
		}
		ch.mention = mentionMenu{start: start, end: 6, done: "目录/é🙂.go", sel: 2}
		caret := ch.completeMention()
		if ch.draft != tc.want || caret != utf8.RuneCountInString(tc.beforeCaret) {
			t.Errorf("completion of %q = %q, caret %d; want %q, caret %d", tc.draft, ch.draft, caret, tc.want, utf8.RuneCountInString(tc.beforeCaret))
		}
		if ch.mention.done != "" || ch.mention.sel != 0 || ch.completeMention() != -1 {
			t.Error("completion did not clear the selected mention")
		}
	}
}
