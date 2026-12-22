package markdown

import (
	"fmt"
	"reflect"
	"strings"
	"testing"
)

func TestParse(t *testing.T) {
	doc := Parse("# Title\n\nSome **bold**, *it*, `code` and [a link](https://x.dev).\nNext line.\n\n" +
		"```go\nfunc main() {}\n```\n\n- one\n- two\n  1. nested\n\n3. three\n4. four\n\n> quoted\n\n---\n\n" +
		"| a | b |\n|:-|-:|\n| 1 | **2** |\n\n- [x] done\n- [ ] todo\n\n~~gone~~")
	kinds := []Kind{Heading, Paragraph, Code, List, List, Quote, Rule, Table, List, Paragraph}
	if len(doc) != len(kinds) {
		t.Fatalf("%d blocks: %+v", len(doc), doc)
	}
	for i, k := range kinds {
		if doc[i].Kind != k {
			t.Errorf("block %d is %v, want %v", i, doc[i].Kind, k)
		}
	}
	if h := doc[0]; h.Level != 1 || h.PlainText() != "Title" {
		t.Errorf("heading %+v", h)
	}
	p := doc[1].Spans
	want := []Span{{Text: "Some "}, {Text: "bold", Bold: true}, {Text: ", "}, {Text: "it", Italic: true}, {Text: ", "},
		{Text: "code", Code: true}, {Text: " and "}, {Text: "a link", Link: "https://x.dev"}, {Text: ". Next line."}}
	if len(p) != len(want) {
		t.Fatalf("spans %+v", p)
	}
	for i := range want {
		if p[i] != want[i] {
			t.Errorf("span %d = %+v, want %+v", i, p[i], want[i])
		}
	}
	if c := doc[2]; c.Lang != "go" || c.Text != "func main() {}" {
		t.Errorf("code %+v", c)
	}
	if l := doc[3]; l.Ordered || len(l.Items) != 2 || len(l.Items[1]) != 2 || l.Items[1][1].Kind != List || !l.Items[1][1].Ordered {
		t.Errorf("list %+v", l)
	}
	if l := doc[4]; !l.Ordered || l.Start != 3 {
		t.Errorf("ordered list %+v", l)
	}
	if q := doc[5]; len(q.Children) != 1 || q.Children[0].PlainText() != "quoted" {
		t.Errorf("quote %+v", q)
	}
	if tb := doc[7]; len(tb.Rows) != 2 || tb.Align[0] != "left" || tb.Align[1] != "right" || !tb.Rows[0][0][0].Bold || !tb.Rows[1][1][0].Bold {
		t.Errorf("table %+v", tb)
	}
	if tl := doc[8]; tl.Checks[0] == nil || !*tl.Checks[0] || tl.Checks[1] == nil || *tl.Checks[1] || tl.Items[0][0].PlainText() != "done" {
		t.Errorf("tasks %+v", tl)
	}
	if s := doc[9].Spans[0]; !s.Strike || s.Text != "gone" {
		t.Errorf("strike %+v", s)
	}
}

// Text that streams in may stop anywhere, as in an open code block.
func TestPartial(t *testing.T) {
	doc := Parse("Run:\n\n```sh\nls -la")
	if len(doc) != 2 || doc[1].Kind != Code || doc[1].Text != "ls -la" {
		t.Errorf("%+v", doc)
	}
	if Parse("") != nil {
		t.Error("blocks of nothing")
	}
}

// TestDocStreams parses documents as they stream, a few bytes at a time,
// and wants at each step the blocks that parsing the whole text gives.
func TestDocStreams(t *testing.T) {
	docs := []string{
		"# Title\n\nSome **bold**, *it*, `code` and [a link](https://x.dev).\nNext line.\n\n" +
			"```go\nfunc main() {}\n\nfunc other() {}\n```\n\n- one\n- two\n  1. nested\n\n3. three\n4. four\n\n> quoted\n\n> again\n\n---\n\n" +
			"| a | b |\n|:-|-:|\n| 1 | **2** |\n\n- [x] done\n- [ ] todo\n\n~~gone~~\n\nThe end.\n",
		"Intro.\n\n~~~\ncode\n\nnot a heading\n# still code\n~~~\n\nAfter.\n\n    indented\n\n    code\n\nPara\n\n1. a\n\n2. b\n\n   more of b\n\nDone.\n",
		"Text\n\n<details>\n\nhidden\n\n</details>\n\nMore [x].\n\n[x]: https://x.dev\n",
		"````md\n```go\nx\n```\n\nstill\n````\n\nout\n",
		"a\n\n\nb\n\n\n\n# c\n",
		"See [x].\n\nMore.\n\n[x]: https://x.dev\n\nAfter [x].\n",
	}
	for _, src := range docs {
		var d Doc
		for n := 0; n <= len(src); n += 3 {
			got, want := d.Parse(src[:n]), Parse(src[:n])
			if !reflect.DeepEqual(got, want) {
				t.Fatalf("at %d of %q:\n got %+v\nwant %+v", n, src[:n], got, want)
			}
		}
		if got, want := d.Parse(src), Parse(src); !reflect.DeepEqual(got, want) {
			t.Fatalf("whole %q:\n got %+v\nwant %+v", src, got, want)
		}
		// A text that changed rather than grew.
		if got, want := d.Parse("Other."), Parse("Other."); !reflect.DeepEqual(got, want) {
			t.Fatalf("changed: got %+v want %+v", got, want)
		}
	}
}

// go test -run '^$' -bench Streaming ./internal/markdown
// BenchmarkStreaming parses a long reply at each delta as it streams, as
// a Doc and whole, per delta.
func BenchmarkStreaming(b *testing.B) {
	var sb strings.Builder
	for i := range 200 {
		fmt.Fprintf(&sb, "## Step %d\n\nSome **prose** about `step %d`, long enough to wrap once or twice.\n\n- a\n- b\n\n```go\nfunc step%d(x int) int {\n\treturn x * %d\n}\n```\n\n", i, i, i, i)
	}
	src := sb.String()
	const chunk = 32
	for _, whole := range []bool{false, true} {
		name := "Doc"
		if whole {
			name = "Whole"
		}
		b.Run(name, func(b *testing.B) {
			n := 0
			for b.Loop() {
				var d Doc
				for i := chunk; i < len(src); i += chunk {
					if whole {
						Parse(src[:i])
					} else {
						d.Parse(src[:i])
					}
					n++
				}
			}
			b.ReportMetric(float64(b.Elapsed().Nanoseconds())/float64(n), "ns/delta")
		})
	}
}
