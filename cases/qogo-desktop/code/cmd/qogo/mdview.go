package main

import (
	"strconv"
	"time"

	"github.com/alecthomas/chroma/v2"
	"github.com/alecthomas/chroma/v2/lexers"
	"github.com/egoist/mygo/ui"

	"qogo/internal/highlight"
	"qogo/internal/markdown"
	"qogo/internal/transcript"
)

// renderCache keeps what the chat made of its items, until they change:
// their Markdown, and code and edits colored in the palette pal.
type renderCache struct {
	md map[*transcript.Item]*mdEntry
	// folds are long messages of the user's as they show folded.
	folds map[*transcript.Item]fold
	// replies are the text of the turn each Done item ends.
	replies map[*transcript.Item]string
	// texts are Markdown parsed by its text, as a plan's.
	texts map[string][]markdown.Block
	pal   *palette
	code  map[string][]ui.Span
	edits map[editKey]*editRows
	// itemEdits are the edits of tool calls, by item and its Rev, for a
	// frame not to hash their text again.
	itemEdits map[*transcript.Item]itemEdit
	// reads are the files Read calls gave, by item.
	reads map[*transcript.Item]readEntry
	// images are the images of the user's messages, made small.
	images map[*transcript.Item][]*ui.Bitmap
	// spans are paragraphs' spans styled, by their first span, which the
	// key keeps from being reused, and so as long as their blocks stay.
	spans map[*markdown.Span][]ui.Span
	// spanFont and spanSize are the code font and size spans were
	// styled in.
	spanFont string
	spanSize float32
}

type itemEdit struct {
	rev int
	e   *editRows
}

// colored readies the caches of colored text for the palette p, which
// they were made in or are emptied for.
func (r *renderCache) colored(p *palette) {
	if r.pal != p || len(r.code) > 400 || len(r.edits) > 400 {
		r.pal, r.code, r.edits = p, map[string][]ui.Span{}, map[editKey]*editRows{}
		r.itemEdits = map[*transcript.Item]itemEdit{}
		r.reads = map[*transcript.Item]readEntry{}
		r.spans = map[*markdown.Span][]ui.Span{}
	}
}

type mdEntry struct {
	rev    int
	blocks []markdown.Block
	// doc parses the text as it streams, again only after its last
	// finished block.
	doc *markdown.Doc
}

// blocks returns the Markdown of an item's text, parsed once a change.
func (a *app) blocks(it *transcript.Item) []markdown.Block {
	if a.cache.md == nil || len(a.cache.md) > 2000 {
		a.cache.md = map[*transcript.Item]*mdEntry{}
	}
	e := a.cache.md[it]
	if e != nil && e.rev == it.Rev {
		return e.blocks
	}
	if e == nil {
		e = &mdEntry{}
		a.cache.md[it] = e
	}
	if it.Streaming {
		if e.doc == nil {
			e.doc = &markdown.Doc{}
		}
		e.blocks = e.doc.Parse(it.Text)
	} else {
		e.blocks, e.doc = markdown.Parse(it.Text), nil
	}
	e.rev = it.Rev
	return e.blocks
}

// markdownOf returns the blocks of a Markdown text, parsed once.
func (a *app) markdownOf(text string) []markdown.Block {
	if a.cache.texts == nil || len(a.cache.texts) > 64 {
		a.cache.texts = map[string][]markdown.Block{}
	}
	b, ok := a.cache.texts[text]
	if !ok {
		b = markdown.Parse(text)
		a.cache.texts[text] = b
	}
	return b
}

// codeSpansOf returns code in a language as spans of its tokens' colors,
// kept while the code and the palette are the same.
func (a *app) codeSpansOf(lang, text string) []ui.Span {
	a.cache.colored(a.pal)
	key := lang + "\x00" + text
	if s, ok := a.cache.code[key]; ok {
		return s
	}
	var lexer chroma.Lexer
	if lang != "" {
		lexer = lexers.Get(lang)
	}
	spans := a.codeSpans(highlight.LexOrPlain(lexer, text))
	a.cache.code[key] = spans
	return spans
}

// mdStyle is how Markdown blocks show: muted, as a quote's, at a depth
// of lists, and with the caret of text still streaming after the last.
type mdStyle struct {
	muted bool
	depth int
	caret bool
	// small is thinking's: Qoder's 12 of 20, in the tertiary color.
	small bool
}

// The rhythm of a reply, as Qoder's: paragraphs at a line height of
// mdLeading and 16 apart, headings standing off what ends above them.
const (
	mdLeading   = 1.75
	listLeading = 1.65
)

// markdownView shows Markdown blocks; with caret, a mark ends the last
// as the text streams.
func (a *app) markdownView(c *ui.Context, blocks []markdown.Block, muted, caret bool) {
	ui.Column(c).Selectable().Children(func() {
		for i, b := range blocks {
			st := mdStyle{muted: muted, caret: caret && i == len(blocks)-1}
			box := ui.Column(c.Key(i))
			if i > 0 {
				box.Padding(blockGap(blocks[i-1], b), 0, 0)
			}
			box.Children(func() { a.mdBlock(c, b, st) })
		}
	})
}

// blockGap is the room between the blocks prev and b of a reply.
func blockGap(prev, b markdown.Block) float32 {
	switch {
	case b.Kind == markdown.Heading:
		return []float32{0, 28, 24, 20, 16, 16, 16}[min(b.Level, 6)]
	case prev.Kind == markdown.Heading:
		if prev.Level <= 3 {
			return 8
		}
		return 4
	case b.Kind == markdown.Rule || prev.Kind == markdown.Rule:
		return 24
	case b.Kind == markdown.Quote || prev.Kind == markdown.Quote:
		return 16
	case b.Kind == markdown.Paragraph && prev.Kind == markdown.Paragraph:
		return 16
	}
	return 12
}

// listMarkers are the bullets of lists, by their depth.
var listMarkers = []string{"•", "◦", "▪"}

func (a *app) mdBlock(c *ui.Context, b markdown.Block, st mdStyle) {
	p := a.pal
	switch b.Kind {
	case markdown.Paragraph:
		t := a.inline(c, b.Spans, 0, st)
		if !st.small {
			t.LineHeight(mdLeading)
		}
	case markdown.Heading:
		lv := min(b.Level, 6)
		size := []float32{0, 20, 18, 16, 14, 14, 13}[lv] / 14 * a.settings.FontSize
		t := a.inline(c, b.Spans, size, st).LineHeight([]float32{0, 1.4, 1.34, 1.5, 1.43, 1.5, 1.5}[lv]).
			FontWeight([]int{0, 500, 600, 600, 600, 600, 600}[lv])
		switch lv {
		case 5:
			t.TextColor(p.muted)
		case 6:
			t.TextColor(p.faint)
		}
	case markdown.Code:
		a.codeBlock(c, b.Lang, b.Text)
	case markdown.Rule:
		ui.Box(c).Height(1).Background(p.border)
	case markdown.Quote:
		ui.Row(c).Gap(16).Children(func() {
			ui.Box(c).Width(2).Background(p.accent).FillHeight()
			ui.Column(c).Grow(1).MinWidth(0).Children(func() {
				for i, child := range b.Children {
					box := ui.Column(c.Key(i))
					if i > 0 {
						box.Padding(blockGap(b.Children[i-1], child), 0, 0)
					}
					cs := mdStyle{muted: true, depth: st.depth, caret: st.caret && i == len(b.Children)-1}
					box.Children(func() { a.mdBlock(c, child, cs) })
				}
			})
		})
	case markdown.List:
		ui.Column(c).Gap(4).Children(func() {
			for i, item := range b.Items {
				ui.Row(c.Key(i)).Gap(8).AlignItems(ui.Start).Children(func() {
					marker := listMarkers[min(st.depth, len(listMarkers)-1)]
					col := p.text
					if st.muted {
						col = p.quiet
					}
					if b.Ordered {
						marker = strconv.Itoa(b.Start+i) + "."
					}
					if chk := b.Checks[i]; chk != nil {
						// A box drawn as a question's, rather than glyphs of
						// two sizes, centered on the item's first line.
						ui.Row(c).Width(16).Height(a.settings.FontSize * listLeading).Justify(ui.End).AlignItems(ui.Center).
							Shrink(0).Children(func() { a.taskMark(c, *chk) })
					} else {
						ui.Text(c, marker).TextColor(col).LineHeight(listLeading).MinWidth(16).TextAlign(ui.End).Shrink(0).
							FontFeatures("tnum")
					}
					ui.Column(c).Grow(1).MinWidth(0).Gap(8).Children(func() {
						for j, child := range item {
							cs := st
							cs.depth++
							cs.caret = st.caret && i == len(b.Items)-1 && j == len(item)-1
							ui.Column(c.Key(j)).Children(func() {
								if child.Kind == markdown.Paragraph {
									a.inline(c, child.Spans, 0, cs).LineHeight(listLeading)
									return
								}
								a.mdBlock(c, child, cs)
							})
						}
					})
				})
			}
		})
	case markdown.Table:
		a.table(c, b)
	}
}

// inline shows a paragraph of spans; size 0 keeps the text's size.
func (a *app) inline(c *ui.Context, spans []markdown.Span, size float32, st mdStyle) ui.Element {
	p := a.pal
	link := hasLink(spans)
	var t ui.Element
	if link {
		t = ui.RichText(c)
	} else {
		// One text of styled spans, without an element for each to place.
		rs := a.richSpans(spans)
		if st.caret {
			rs = append(rs, a.caretSpan())
		}
		t = ui.RichText(c, rs...)
	}
	if size > 0 {
		t.FontSize(size)
	}
	switch {
	case st.small:
		t.FontSize(a.px(12)).LineHeight(20.0 / 12).TextColor(p.faint)
	case st.muted:
		t.TextColor(p.quiet).Italic()
	default:
		t.TextColor(p.text)
	}
	if !link {
		return t
	}
	return t.Children(func() {
		for _, s := range spans {
			if s.Code && s.Link == "" {
				// A rich text of its own, for the rounded well code has.
				ui.RichText(c, a.styleSpan(s))
				continue
			}
			var el ui.Element
			if s.Link != "" {
				el = ui.Link(c, s.Text, s.Link).TextColor(p.link)
			} else {
				el = ui.Text(c, s.Text)
			}
			if s.Bold {
				el.FontWeight(boldWeight)
			}
			if s.Italic {
				el.Italic()
			}
			if s.Strike {
				el.Strikethrough()
			}
			if s.Code {
				el.Font(a.settings.CodeFontFamily).FontSize(a.inlineCodeSize()).TextBackground(p.codeLine)
			}
		}
		if st.caret {
			cs := a.caretSpan()
			ui.Text(c, cs.Text).FontSize(cs.Size).TextColor(cs.Color)
		}
	})
}

// caretSpan ends the text the agent still writes.
func (a *app) caretSpan() ui.Span {
	return ui.Span{Text: " ●", Size: a.settings.FontSize * 0.62, Color: a.pal.accent}
}

func hasLink(spans []markdown.Span) bool {
	for _, s := range spans {
		if s.Link != "" {
			return true
		}
	}
	return false
}

// boldWeight is strong text's: medium, as Qoder's.
const boldWeight = 600

// inlineCodeSize is the size of code in a line of text: a little under
// the text's, as Qoder's 12 in 14.
func (a *app) inlineCodeSize() float32 {
	return min(a.settings.CodeFontSize, a.settings.FontSize*0.88)
}

// richSpans are Markdown's spans styled as inline() styles their elements,
// made once for each paragraph parsed. Its capacity is its length, for an
// append to copy it.
func (a *app) richSpans(spans []markdown.Span) []ui.Span {
	if len(spans) == 0 {
		return nil
	}
	a.cache.colored(a.pal)
	if font, size := a.settings.CodeFontFamily, a.inlineCodeSize(); font != a.cache.spanFont || size != a.cache.spanSize {
		a.cache.spanFont, a.cache.spanSize = font, size
		clear(a.cache.spans)
	}
	key := &spans[0]
	if out, ok := a.cache.spans[key]; ok && len(out) == len(spans) {
		return out
	}
	if len(a.cache.spans) > 4000 {
		clear(a.cache.spans)
	}
	out := a.styleSpans(spans)
	a.cache.spans[key] = out
	return out
}

func (a *app) styleSpans(spans []markdown.Span) []ui.Span {
	out := make([]ui.Span, len(spans))
	for i, s := range spans {
		out[i] = a.styleSpan(s)
	}
	return out
}

// codeRadius rounds the well behind code in a line of text, which then
// hugs the code rather than filling the line.
const codeRadius = 4

func (a *app) styleSpan(s markdown.Span) ui.Span {
	r := ui.Span{Text: s.Text, Italic: s.Italic, Strikethrough: s.Strike}
	if s.Bold {
		r.Weight = boldWeight
	}
	if s.Code {
		r.Font, r.Size, r.Background = a.settings.CodeFontFamily, a.inlineCodeSize(), a.pal.codeLine
		r.Radius = codeRadius
	}
	return r
}

// copiedFor is how long a code block says it was copied.
const copiedFor = 1500 * time.Millisecond

// justCopied reports whether text was copied a moment ago.
func (a *app) justCopied(text string) bool {
	return a.copied == text && time.Since(a.copiedAt) < copiedFor
}

// copyButton copies text, and says so a moment with a check.
func (a *app) copyButton(c *ui.Context, text, label string) ui.Element {
	p := a.pal
	copied := a.justCopied(text)
	if copied {
		label = "Copied"
	}
	b := ui.ButtonBase(c).Size(24, 24).Radius(6).Center().Label(label).Tooltip(label).Transition(hoverFade)
	col := p.faint
	if b.Hovered() {
		b.Background(p.fill3)
		col = p.text
	}
	pressable(b, 0.88)
	// The copy turns into a check a moment, and back.
	icon := iconCopy
	if copied {
		icon, col = iconCheck, p.success
	}
	b.Children(func() {
		ui.Icon(c, icon).FontSize(14).TextColor(col).ContentTransition(ui.ContentTransition{Animation: &ui.Snappy})
	})
	if b.Clicked() {
		c.WriteClipboard(text)
		a.copied, a.copiedAt = text, time.Now()
		time.AfterFunc(copiedFor, a.invalidate)
	}
	return b
}

// codeBlock shows code, highlighted, on a fill under a bar with its
// language and a button that copies it, as Qoder's.
func (a *app) codeBlock(c *ui.Context, lang, text string) {
	p := a.pal
	ui.Column(c).Radius(8).Background(p.fill3).Clip().Children(func() {
		ui.Row(c).MinHeight(36).Padding(6, 6, 0, 8).Gap(8).AlignItems(ui.Center).Children(func() {
			ui.Box(c).Size(24, 24).Radius(6).Background(p.fill2).Center().Shrink(0).Children(func() {
				ui.Icon(c, iconCode).FontSize(13).TextColor(p.muted)
			})
			label := lang
			if label == "" {
				label = "text"
			}
			ui.Text(c, label).FontSize(12).FontWeight(500).TextColor(p.muted).Grow(1).SingleLine()
			a.copyButton(c, text, "Copy")
		})
		ui.ScrollHorizontal(c).Padding(2, 14, 12).Children(func() {
			ui.RichText(c, a.codeSpansOf(lang, text)...).Font(a.settings.CodeFontFamily).FontSize(a.settings.CodeFontSize).
				LineHeight(1.7).NoWrap().TextColor(p.text)
		})
	})
}

func (a *app) codeSpans(lines []highlight.Line) []ui.Span {
	p := a.pal
	var spans []ui.Span
	for i, l := range lines {
		if i > 0 {
			spans = append(spans, ui.Span{Text: "\n"})
		}
		spans = append(spans, tokenSpans(l, p)...)
	}
	return spans
}

// tokenSpans are a line's spans, colored by its tokens.
func tokenSpans(l highlight.Line, p *palette) []ui.Span {
	runes := []rune(l.Text)
	var spans []ui.Span
	at := 0
	for _, t := range l.Tokens {
		if t.Start > len(runes) {
			break
		}
		if t.Start > at {
			spans = append(spans, ui.Span{Text: string(runes[at:t.Start])})
		}
		end := min(t.End, len(runes))
		spans = append(spans, ui.Span{Text: string(runes[t.Start:end]), Color: p.syntax[t.Kind]})
		at = end
	}
	if at < len(runes) {
		spans = append(spans, ui.Span{Text: string(runes[at:])})
	}
	return spans
}

// table shows a table as Qoder's: its header on a fill, its rows on the
// chat's base, ruled apart, each column as wide as its cells up to a
// width at which they wrap.
func (a *app) table(c *ui.Context, b markdown.Block) {
	p := a.pal
	cols := 0
	for _, row := range b.Rows {
		cols = max(cols, len(row))
	}
	if cols == 0 {
		return
	}
	tracks := make([]ui.Track, cols)
	for i := range tracks {
		tracks[i] = ui.FitContent()
	}
	small := a.settings.FontSize * 12 / 14
	ui.ScrollHorizontal(c).Children(func() {
		ui.Grid(c).ColumnTracks(tracks...).Border(1, p.hairline).Radius(10).Background(p.fill2).Clip().Children(func() {
			for r, row := range b.Rows {
				for i := range cols {
					box := ui.Column(c.Key(r*cols + i)).MaxWidth(360).MinWidth(90).Justify(ui.Center)
					if r == 0 {
						box.MinHeight(34).Padding(0, 14)
					} else {
						box.Padding(8, 14).Background(p.base).BorderWidth(1, 0, 0, 0).BorderColor(p.hairline)
					}
					if i >= len(row) {
						continue
					}
					box.Children(func() {
						t := a.inline(c, row[i], 0, mdStyle{}).LineHeight(1.5)
						if r == 0 {
							t.FontSize(small).FontWeight(500).TextColor(p.muted)
						} else {
							t.FontSize(a.settings.FontSize * 13 / 14)
						}
						if i < len(b.Align) {
							switch b.Align[i] {
							case "center":
								t.TextAlign(ui.Center)
							case "right":
								t.TextAlign(ui.End)
							}
						}
					})
				}
			}
		})
	})
}

// taskMark is a task list item's box, ticked once it is done.
func (a *app) taskMark(c *ui.Context, done bool) {
	p := a.pal
	box := ui.Row(c).Size(14, 14).Radius(3).Shrink(0).Center()
	if !done {
		box.Border(1.5, p.faint.Alpha(0.6))
		return
	}
	box.Background(p.fill).Children(func() {
		ui.Icon(c, iconCheck).FontSize(10).TextColor(p.fillText)
	})
}
