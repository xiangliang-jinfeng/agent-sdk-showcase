// Package markdown parses the Markdown the agent writes into blocks of
// styled runs, for the chat to lay out: paragraphs, headings, lists,
// quotes, code, tables and rules, GitHub's way.
package markdown

import (
	"strings"

	"github.com/yuin/goldmark"
	"github.com/yuin/goldmark/ast"
	"github.com/yuin/goldmark/extension"
	east "github.com/yuin/goldmark/extension/ast"
	"github.com/yuin/goldmark/text"
)

// Kind is what a block is.
type Kind int

const (
	Paragraph Kind = iota
	Heading
	Code
	List
	Quote
	Rule
	Table
)

// Block is a block of a document.
type Block struct {
	Kind Kind
	// Level is a heading's, from 1.
	Level int
	// Spans are the text of a paragraph or a heading.
	Spans []Span
	// Lang and Text are a code block's.
	Lang string
	Text string
	// Items are a list's, each blocks; Ordered lists number them from
	// Start, and Checks are the task list's boxes, nil for an item
	// without one.
	Items   [][]Block
	Ordered bool
	Start   int
	Checks  []*bool
	// Children are a quote's.
	Children []Block
	// Rows are a table's, the first its header, each cell spans; Align
	// is each column's, "", "left", "center" or "right".
	Rows  [][][]Span
	Align []string
}

// Span is a run of text in one style.
type Span struct {
	Text   string
	Bold   bool
	Italic bool
	Code   bool
	Strike bool
	// Link is the URL a link's text goes to.
	Link string
}

var md = goldmark.New(goldmark.WithExtensions(extension.GFM))

// Parse parses a Markdown document.
func Parse(src string) []Block {
	source := []byte(src)
	doc := md.Parser().Parse(text.NewReader(source))
	return blocks(doc, source)
}

func blocks(parent ast.Node, src []byte) []Block {
	var out []Block
	for n := parent.FirstChild(); n != nil; n = n.NextSibling() {
		out = append(out, block(n, src)...)
	}
	return out
}

func block(n ast.Node, src []byte) []Block {
	switch n := n.(type) {
	case *ast.Paragraph, *ast.TextBlock:
		if spans := inlines(n, src, Span{}); len(spans) > 0 {
			return []Block{{Kind: Paragraph, Spans: spans}}
		}
	case *ast.Heading:
		return []Block{{Kind: Heading, Level: n.Level, Spans: inlines(n, src, Span{Bold: true})}}
	case *ast.FencedCodeBlock:
		return []Block{{Kind: Code, Lang: string(n.Language(src)), Text: lines(n, src)}}
	case *ast.CodeBlock:
		return []Block{{Kind: Code, Text: lines(n, src)}}
	case *ast.HTMLBlock:
		return []Block{{Kind: Code, Lang: "html", Text: lines(n, src)}}
	case *ast.ThematicBreak:
		return []Block{{Kind: Rule}}
	case *ast.Blockquote:
		return []Block{{Kind: Quote, Children: blocks(n, src)}}
	case *ast.List:
		b := Block{Kind: List, Ordered: n.IsOrdered(), Start: n.Start}
		if b.Start == 0 {
			b.Start = 1
		}
		for it := n.FirstChild(); it != nil; it = it.NextSibling() {
			b.Checks = append(b.Checks, check(it))
			b.Items = append(b.Items, blocks(it, src))
		}
		return []Block{b}
	case *east.Table:
		b := Block{Kind: Table}
		for _, a := range n.Alignments {
			switch a {
			case east.AlignLeft:
				b.Align = append(b.Align, "left")
			case east.AlignCenter:
				b.Align = append(b.Align, "center")
			case east.AlignRight:
				b.Align = append(b.Align, "right")
			default:
				b.Align = append(b.Align, "")
			}
		}
		for row := n.FirstChild(); row != nil; row = row.NextSibling() {
			var cells [][]Span
			for cell := row.FirstChild(); cell != nil; cell = cell.NextSibling() {
				base := Span{}
				if _, head := row.(*east.TableHeader); head {
					base.Bold = true
				}
				cells = append(cells, inlines(cell, src, base))
			}
			b.Rows = append(b.Rows, cells)
		}
		return []Block{b}
	default:
		return blocks(n, src)
	}
	return nil
}

// check is a task list item's box, nil for an item without one.
func check(item ast.Node) *bool {
	first := item.FirstChild()
	if first == nil {
		return nil
	}
	if box, ok := first.FirstChild().(*east.TaskCheckBox); ok {
		v := box.IsChecked
		return &v
	}
	return nil
}

func lines(n ast.Node, src []byte) string {
	var b strings.Builder
	ls := n.Lines()
	for i := 0; i < ls.Len(); i++ {
		seg := ls.At(i)
		b.Write(seg.Value(src))
	}
	return strings.TrimRight(b.String(), "\n")
}

// inlines are the spans of a block's inline content, in style base.
func inlines(n ast.Node, src []byte, base Span) []Span {
	var out []Span
	add := func(s Span) {
		if s.Text == "" {
			return
		}
		// A run of the same style joins the one before.
		if k := len(out) - 1; k >= 0 {
			p := out[k]
			if p.Bold == s.Bold && p.Italic == s.Italic && p.Code == s.Code && p.Strike == s.Strike && p.Link == s.Link {
				out[k].Text += s.Text
				return
			}
		}
		out = append(out, s)
	}
	var walk func(n ast.Node, st Span)
	walk = func(n ast.Node, st Span) {
		for c := n.FirstChild(); c != nil; c = c.NextSibling() {
			switch c := c.(type) {
			case *ast.Text:
				s := st
				s.Text = string(c.Segment.Value(src))
				add(s)
				if c.HardLineBreak() || c.SoftLineBreak() {
					s.Text = "\n"
					if c.SoftLineBreak() {
						s.Text = " "
					}
					add(s)
				}
			case *ast.String:
				s := st
				s.Text = string(c.Value)
				add(s)
			case *ast.CodeSpan:
				s := st
				s.Code = true
				var b strings.Builder
				for t := c.FirstChild(); t != nil; t = t.NextSibling() {
					if tx, ok := t.(*ast.Text); ok {
						b.Write(tx.Segment.Value(src))
					}
				}
				s.Text = b.String()
				add(s)
			case *ast.Emphasis:
				s := st
				if c.Level >= 2 {
					s.Bold = true
				} else {
					s.Italic = true
				}
				walk(c, s)
			case *east.Strikethrough:
				s := st
				s.Strike = true
				walk(c, s)
			case *ast.Link:
				s := st
				s.Link = string(c.Destination)
				walk(c, s)
			case *ast.AutoLink:
				s := st
				s.Link = string(c.URL(src))
				s.Text = string(c.Label(src))
				add(s)
			case *ast.Image:
				s := st
				s.Link = string(c.Destination)
				alt := plain(c, src)
				if alt == "" {
					alt = "image"
				}
				s.Text = "[" + alt + "]"
				add(s)
			case *ast.RawHTML:
				s := st
				var b strings.Builder
				for i := 0; i < c.Segments.Len(); i++ {
					seg := c.Segments.At(i)
					b.Write(seg.Value(src))
				}
				s.Text = b.String()
				add(s)
			case *east.TaskCheckBox:
			default:
				walk(c, st)
			}
		}
	}
	walk(n, base)
	return out
}

// plain is the text of a node's inlines, unstyled.
func plain(n ast.Node, src []byte) string {
	var b strings.Builder
	for _, s := range inlines(n, src, Span{}) {
		b.WriteString(s.Text)
	}
	return b.String()
}

// Text is a block's text, unstyled: a paragraph's, a heading's or a code
// block's.
func (b Block) PlainText() string {
	if b.Kind == Code {
		return b.Text
	}
	var s strings.Builder
	for _, sp := range b.Spans {
		s.WriteString(sp.Text)
	}
	return s.String()
}

// Doc parses a document that grows at its end, as the agent's text does
// while it streams: the blocks before the last blank line that surely
// ends them are parsed once, and each Parse parses only the text after.
// A text that is no longer what came before is parsed whole again.
type Doc struct {
	src  string  // the text parsed last
	cut  int     // where the blocks of head end in src
	head []Block // the blocks of src[:cut]
	// stop is set once a line was seen after which no cut is safe (raw
	// HTML, a link's definition).
	stop bool
}

// Parse returns the blocks of src, as Parse does.
func (d *Doc) Parse(src string) []Block {
	if d.cut > len(src) || src[:d.cut] != d.src[:d.cut] {
		*d = Doc{}
	}
	d.src = src
	if !d.stop && strings.Contains(src[d.cut:], "]:") {
		// A link's definition, maybe still being written, may serve
		// text before it: the text parses whole from now on.
		d.stop, d.cut, d.head = true, 0, nil
	}
	if !d.stop {
		if b := d.boundary(src); b > d.cut {
			d.head = append(d.head, Parse(src[d.cut:b])...)
			d.cut = b
		}
	}
	tail := Parse(src[d.cut:])
	if len(d.head) == 0 {
		return tail
	}
	return append(d.head[:len(d.head):len(d.head)], tail...)
}

// boundary is the last place in src after d.cut where a new top-level
// block starts after a blank line, outside code, such that the blocks
// before it parse as they would in the whole text; or d.cut.
func (d *Doc) boundary(src string) int {
	cut := d.cut
	var fence string // the fence of an open code block
	blank := false   // the line before was blank
	for at := d.cut; at < len(src); {
		end := strings.IndexByte(src[at:], '\n')
		if end < 0 {
			// The last line, maybe still being written, ends no block.
			break
		}
		line := src[at : at+end]
		next := at + end + 1
		trimmed := strings.TrimLeft(line, " ")
		indent := len(line) - len(trimmed)
		if fence != "" {
			if indent < 4 && strings.HasPrefix(trimmed, fence) && strings.Trim(trimmed, fence[:1]+" \t") == "" {
				fence = ""
			}
			at, blank = next, false
			continue
		}
		if blank && line != "" && indent == 0 && startsBlock(line) {
			cut = at
		}
		if indent < 4 {
			if f := fenceOf(trimmed); f != "" {
				fence = f
			}
			if strings.HasPrefix(trimmed, "<") {
				// Raw HTML may run over blank lines.
				d.stop = true
				return cut
			}
		}
		blank = strings.TrimSpace(line) == ""
		at = next
	}
	return cut
}

// startsBlock reports whether a line at the left edge after a blank line
// begins a block of its own rather than continuing a list.
func startsBlock(line string) bool {
	switch line[0] {
	case ' ', '\t', '-', '*', '+', '>', '|':
		return false
	}
	// An ordered list's item.
	i := 0
	for i < len(line) && line[i] >= '0' && line[i] <= '9' {
		i++
	}
	if i > 0 && i < len(line) && (line[i] == '.' || line[i] == ')') {
		return false
	}
	return true
}

// fenceOf is the fence a line opens a code block with, or "".
func fenceOf(s string) string {
	for _, ch := range []byte{'`', '~'} {
		n := 0
		for n < len(s) && s[n] == ch {
			n++
		}
		if n >= 3 {
			return s[:n]
		}
	}
	return ""
}
