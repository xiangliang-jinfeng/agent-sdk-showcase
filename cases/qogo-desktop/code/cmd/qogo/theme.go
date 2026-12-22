package main

import (
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"

	"qogo/internal/highlight"
)

// palette is Qogo's look in a light or a dark window. Widgets take theirs
// from the ui.Theme that applyTheme derives from it.
type palette struct {
	dark bool

	bg     ui.Color // the content card: the chat and the panel
	chrome ui.Color // the window around the card, under the sidebar
	// shell tints the sidebar's material where the window has one.
	shell  ui.Color
	panel  ui.Color // the right panel
	border ui.Color
	// borderStrong is Qoder's border-secondary: a focused field's edge.
	borderStrong ui.Color
	hover        ui.Color
	pressed      ui.Color // a ghost button held down, over hover's tint
	active       ui.Color // a chosen row
	text         ui.Color
	muted        ui.Color // Qoder's text-secondary
	functional   ui.Color // quiet text that labels or operates a control
	faint        ui.Color // text-tertiary
	quiet        ui.Color // text-quaternary
	// fill, fill2 and fill3 are Qoder's fills, strongest first, and
	// hairline its quaternary border.
	fill1, fill2, fill3 ui.Color
	hairline            ui.Color
	base                ui.Color // bg-base, under a card in the chat
	link                ui.Color
	accent              ui.Color
	accentDim           ui.Color
	// fill is the accent as a button's background, under fillText.
	fill, fillHover, fillPressed, fillText ui.Color
	surface, surfaceHover, surfacePressed  ui.Color
	// bubble is the background of the user's messages.
	bubble    ui.Color
	code      ui.Color // the background of code
	codeLine  ui.Color // inline code's
	selection ui.Color
	scrollbar ui.Color
	inverse   ui.Color
	inverseFg ui.Color
	danger    ui.Color
	warning   ui.Color
	success   ui.Color
	info      ui.Color // a chat finished while away
	added     ui.Color // a diff's added lines, their mark
	removed   ui.Color
	addedBg   ui.Color
	removedBg ui.Color
	shadow    ui.Color
	scrim     ui.Color // dims the window under a dialog

	syntax [highlight.Kinds]ui.Color
	ansi   [16]ui.Color
}

var (
	white = ui.Hex("#ffffff")
	black = ui.Hex("#000000")
)

func darkPalette() *palette {
	p := &palette{
		dark:           true,
		shell:          ui.RGBA(0, 0, 0, 0.4),
		info:           ui.Hex("#0b83f1"),
		bg:             ui.Hex("#111110"),
		chrome:         ui.Hex("#1c1b19"),
		panel:          ui.Hex("#111110"),
		border:         ui.Hex("#292926"),
		borderStrong:   ui.Hex("#31312d"),
		hover:          ui.RGBA(255, 255, 255, 0.05),
		pressed:        ui.RGBA(255, 255, 255, 0.09),
		active:         ui.RGBA(92, 184, 112, 0.12),
		text:           ui.Hex("#eeeeeb"),
		muted:          ui.Hex("#b4b4ac"),
		functional:     ui.Hex("#afaea4"),
		faint:          ui.Hex("#a09f96"),
		accent:         ui.Hex("#5cb870"),
		accentDim:      ui.RGBA(92, 184, 112, 0.5),
		fill:           ui.Hex("#5cb870"),
		fillText:       ui.Hex("#080807"),
		surface:        ui.Hex("#1c1b19"),
		surfaceHover:   ui.Hex("#22221f"),
		surfacePressed: ui.Hex("#292926"),
		bubble:         ui.Hex("#14261c"),
		code:           ui.Hex("#161615"),
		quiet:          ui.Hex("#909088"),
		fill1:          ui.Hex("#31312d"),
		fill2:          ui.Hex("#292926"),
		fill3:          ui.Hex("#22221f"),
		hairline:       ui.Hex("#20201e"),
		base:           ui.Hex("#0e0e0e"),
		link:           ui.Hex("#8ee5a1"),
		codeLine:       ui.RGBA(255, 255, 255, 0.07),
		selection:      ui.RGBA(92, 184, 112, 0.28),
		scrollbar:      ui.RGBA(255, 255, 255, 0.16),
		inverse:        ui.Hex("#2a2a27"),
		inverseFg:      ui.Hex("#eeeeeb"),
		danger:         ui.Hex("#ff7476"),
		warning:        ui.Hex("#faad14"),
		success:        ui.Hex("#73cd94"),
		added:          ui.Hex("#4fa86d"),
		removed:        ui.Hex("#e0607e"),
		addedBg:        ui.RGBA(79, 168, 109, 0.14),
		removedBg:      ui.RGBA(224, 96, 126, 0.14),
		shadow:         ui.RGBA(0, 0, 0, 0.4),
		scrim:          ui.RGBA(0, 0, 0, 0.5),
		ansi: [16]ui.Color{
			ui.Hex("#2a2a33"), ui.Hex("#f0718b"), ui.Hex("#a9d48f"), ui.Hex("#e8c482"),
			ui.Hex("#8fb4ff"), ui.Hex("#b99cf7"), ui.Hex("#7dcfe0"), ui.Hex("#d6d6de"),
			ui.Hex("#5a5a66"), ui.Hex("#ff8fa5"), ui.Hex("#bfe6a5"), ui.Hex("#f5d699"),
			ui.Hex("#a9c6ff"), ui.Hex("#cdb5fa"), ui.Hex("#9ee0ee"), ui.Hex("#ffffff"),
		},
	}
	p.fillHover, p.fillPressed = ui.Hex("#9be6b3"), ui.Hex("#73cd94")
	s := &p.syntax
	s[highlight.Plain] = p.text
	s[highlight.Keyword] = ui.Hex("#b99cf7")
	s[highlight.Type] = ui.Hex("#7dcfe0")
	s[highlight.Function] = ui.Hex("#8fb4ff")
	s[highlight.String] = ui.Hex("#a9d48f")
	s[highlight.Number] = ui.Hex("#f2a679")
	s[highlight.Comment] = ui.Hex("#94949f")
	s[highlight.Operator] = ui.Hex("#a0a5b8")
	s[highlight.Punctuation] = ui.Hex("#8a8e9e")
	s[highlight.Constant] = ui.Hex("#f2a679")
	s[highlight.Builtin] = ui.Hex("#e8c482")
	s[highlight.Tag] = ui.Hex("#f590a8")
	s[highlight.Attribute] = ui.Hex("#e8c482")
	s[highlight.Variable] = ui.Hex("#e2e2ea")
	s[highlight.Heading] = ui.Hex("#8fb4ff")
	s[highlight.Deleted] = ui.Hex("#f0718b")
	s[highlight.Inserted] = ui.Hex("#a9d48f")
	return p
}

func lightPalette() *palette {
	p := &palette{
		shell:          ui.RGBA(255, 255, 255, 0.5),
		info:           ui.Hex("#3b81e9"),
		bg:             white,
		chrome:         ui.Hex("#f3f3f2"),
		panel:          white,
		border:         ui.Hex("#e6e6e6"),
		borderStrong:   ui.Hex("#dddddd"),
		hover:          ui.RGBA(0, 0, 0, 0.04),
		pressed:        ui.RGBA(0, 0, 0, 0.08),
		active:         ui.RGBA(75, 111, 90, 0.09),
		text:           ui.Hex("#141414"),
		muted:          ui.Hex("#5a5a57"),
		functional:     ui.Hex("#5f5f5a"),
		faint:          ui.Hex("#63645e"),
		accent:         ui.Hex("#4b6f5a"),
		accentDim:      ui.RGBA(75, 111, 90, 0.45),
		fill:           ui.Hex("#4b6f5a"),
		fillText:       ui.Hex("#fdfdfd"),
		surface:        white,
		surfaceHover:   ui.Hex("#f6f6f6"),
		surfacePressed: ui.Hex("#efefef"),
		bubble:         ui.Hex("#f2f4f2"),
		code:           ui.Hex("#f9f9f9"),
		quiet:          ui.Hex("#70716b"),
		fill1:          ui.Hex("#dfdfdf"),
		fill2:          ui.Hex("#efefef"),
		fill3:          ui.Hex("#f6f6f6"),
		hairline:       ui.Hex("#eeeeee"),
		base:           white,
		link:           ui.Hex("#35704b"),
		codeLine:       ui.RGBA(0, 0, 0, 0.05),
		selection:      ui.RGBA(75, 111, 90, 0.2),
		scrollbar:      ui.RGBA(0, 0, 0, 0.18),
		danger:         ui.Hex("#b12e2c"),
		warning:        ui.Hex("#a46800"),
		success:        ui.Hex("#35764c"),
		added:          ui.Hex("#2c7846"),
		removed:        ui.Hex("#b83456"),
		addedBg:        ui.RGBA(63, 163, 99, 0.12),
		removedBg:      ui.RGBA(214, 69, 106, 0.11),
		shadow:         ui.RGBA(20, 20, 40, 0.14),
		scrim:          ui.RGBA(0, 0, 0, 0.2),
		ansi: [16]ui.Color{
			ui.Hex("#2a2a33"), ui.Hex("#c8264f"), ui.Hex("#3d8a28"), ui.Hex("#a86a0c"),
			ui.Hex("#2a5bd7"), ui.Hex("#7c3bd6"), ui.Hex("#0b7c99"), ui.Hex("#a3a3ae"),
			ui.Hex("#6c6c79"), ui.Hex("#e0405f"), ui.Hex("#4fa63a"), ui.Hex("#c4862a"),
			ui.Hex("#4a78e8"), ui.Hex("#9558e8"), ui.Hex("#1a9cbd"), ui.Hex("#d6d6de"),
		},
	}
	p.fillHover, p.fillPressed = ui.Hex("#436651"), p.fill.Mix(black, 0.15)
	s := &p.syntax
	s[highlight.Plain] = p.text
	s[highlight.Keyword] = ui.Hex("#7c3bd6")
	s[highlight.Type] = ui.Hex("#0b7c99")
	s[highlight.Function] = ui.Hex("#2a5bd7")
	s[highlight.String] = ui.Hex("#3d8a28")
	s[highlight.Number] = ui.Hex("#c2571a")
	s[highlight.Comment] = ui.Hex("#6c6c78")
	s[highlight.Operator] = ui.Hex("#555a6b")
	s[highlight.Punctuation] = ui.Hex("#6c6f80")
	s[highlight.Constant] = ui.Hex("#c2571a")
	s[highlight.Builtin] = ui.Hex("#a86a0c")
	s[highlight.Tag] = ui.Hex("#c8264f")
	s[highlight.Attribute] = ui.Hex("#a86a0c")
	s[highlight.Variable] = ui.Hex("#2a2a33")
	s[highlight.Heading] = ui.Hex("#2a5bd7")
	s[highlight.Deleted] = ui.Hex("#c8264f")
	s[highlight.Inserted] = ui.Hex("#3d8a28")
	return p
}

var (
	darkPal  = darkPalette()
	lightPal = lightPalette()
)

func paletteFor(dark bool) *palette {
	if dark {
		return darkPal
	}
	return lightPal
}

// themeSource is the native window's appearance for the settings'.
func themeSource(appearance string) mygo.ThemeSource { return mygo.ThemeSource(appearance) }

// applyTheme sets the window's theme from its palette, and returns that.
func (a *app) applyTheme(c *ui.Context) *palette {
	t := *c.Theme()
	p := paletteFor(t.Dark)
	t.Background = p.bg
	t.Accent, t.AccentText = p.fill, p.fillText
	t.AccentHover, t.AccentPressed = p.fillHover, p.fillPressed
	t.Danger, t.Warning, t.Success = p.danger, p.warning, p.success
	t.Selection = p.selection
	t.Border = p.border
	t.Text, t.TextMuted = p.text, p.muted
	t.Focus = p.accentDim
	t.Radius = 6
	t.Spacing = 3.5
	t.FontSize = a.settings.FontSize
	t.ScrollbarWidth = 6
	t.Surface, t.SurfaceHover, t.SurfacePressed = p.surface, p.surfaceHover, p.surfacePressed
	t.Scrollbar = p.scrollbar
	if p.inverse != (ui.Color{}) {
		t.Inverse, t.InverseText = p.inverse, p.inverseFg
	}
	c.SetTheme(&t)
	return p
}

// floating styles a box over the window, as a dialog or a menu of ours.
func (a *app) floating(box ui.Element) ui.Element {
	p := a.pal
	return box.Background(p.surface).Border(1, p.border).Radius(10).Shadow(0, 10, 30, 0, p.shadow)
}

// hoverFade fades a control's colors in and out as the pointer comes and
// goes.
var hoverFade = ui.ElementTransition{Colors: true, Duration: 120 * time.Millisecond}
