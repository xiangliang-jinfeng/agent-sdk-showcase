package main

import (
	"bytes"
	"encoding/base64"
	"fmt"
	"image"
	"image/png"
	"slices"

	"github.com/egoist/mygo/ui"

	"qogo/internal/agent"
)

// attachEdit is a change to the images of a draft, which Undo takes back:
// items added at the end from at, or the one removed from at.
type attachEdit struct {
	added bool
	at    int
	items []attachment
}

// recordAdded records the images added to the draft of ch past the first
// n as one change, for Undo to take back.
func (ch *chat) recordAdded(n int) {
	if len(ch.attach) > n {
		ch.recordEdit(attachEdit{added: true, at: n, items: slices.Clone(ch.attach[n:])})
	}
}

// removeAttachment removes the i-th image of the draft, for Undo to bring
// back.
func (ch *chat) removeAttachment(i int) {
	ch.recordEdit(attachEdit{at: i, items: []attachment{ch.attach[i]}})
	ch.attach = slices.Delete(slices.Clone(ch.attach), i, i+1)
}

func (ch *chat) recordEdit(e attachEdit) {
	ch.undoAttach = append(ch.undoAttach, e)
	ch.redoAttach = nil
	ch.editedDraft = ch.draft
}

// forgetAttachEdits drops the changes to the images Undo would take back,
// as the draft goes or its text changes.
func (ch *chat) forgetAttachEdits() { ch.undoAttach, ch.redoAttach = nil, nil }

// canUndoAttach and canRedoAttach report whether Undo, or Redo, goes to
// the images of the draft: there is a change to them to take back, or to
// make again, and nothing was written since. Otherwise it goes to the
// text, as Qoder's editor keeps both in one history.
func (ch *chat) canUndoAttach() bool { return len(ch.undoAttach) > 0 && ch.draft == ch.editedDraft }
func (ch *chat) canRedoAttach() bool { return len(ch.redoAttach) > 0 && ch.draft == ch.editedDraft }

// undoKey takes ⌘Z and ⇧⌘Z for the images of the draft while they go to
// them, where the menu bar does not take them first.
func (ch *chat) undoKey(ev ui.InputEvent) bool {
	if ev.Kind != ui.InputKeyDown || ev.Key != ui.KeyZ {
		return false
	}
	switch {
	case ev.Mods == ui.Cmd && ch.canUndoAttach():
		ch.undoAttachEdit(false)
	case ev.Mods == ui.Cmd|ui.Shift && ch.canRedoAttach():
		ch.undoAttachEdit(true)
	default:
		return false
	}
	return true
}

// undoAttachEdit takes back the last change to the images of the draft,
// or, with redo, makes again the last one taken back.
func (ch *chat) undoAttachEdit(redo bool) {
	from, to := &ch.undoAttach, &ch.redoAttach
	if redo {
		from, to = to, from
	}
	if len(*from) == 0 {
		return
	}
	e := (*from)[len(*from)-1]
	*from = (*from)[:len(*from)-1]
	*to = append(*to, e)
	at := min(e.at, len(ch.attach))
	if e.added == redo {
		// An addition made again, or a removal taken back.
		ch.attach = slices.Insert(slices.Clone(ch.attach), at, e.items...)
	} else {
		ch.attach = slices.Delete(slices.Clone(ch.attach), at, min(at+len(e.items), len(ch.attach)))
	}
}

// attachNames and attachSources are the names and the data of the images
// of the draft, as the preview shows them.
func (ch *chat) attachNames() []string {
	out := make([]string, len(ch.attach))
	for i, at := range ch.attach {
		out[i] = at.name
	}
	return out
}

func (ch *chat) attachSources() []agent.ImageSource {
	out := make([]agent.ImageSource, len(ch.attach))
	for i, at := range ch.attach {
		out[i] = at.src
	}
	return out
}

// imageName is how the preview names the i-th image of a message sent,
// which keeps no file name.
func imageName(i int) string { return fmt.Sprintf("Image %d", i+1) }

// imagePreview is the dialog showing the images of a draft or of a
// message, one at a time, as Qoder's ChatImagePreviewDialog.
type imagePreview struct {
	open  bool
	names []string
	srcs  []agent.ImageSource
	i     int
	// img and bmp are the image shown, decoded as it is shown; shown is
	// which it is, -1 for none, and shownLen the length of its data then,
	// which grows once an image at a URL is fetched.
	img      image.Image
	bmp      *ui.Bitmap
	shown    int
	shownLen int
}

// maxPreviewSide is the longest side of an image the preview shows.
const maxPreviewSide = 2400

// openPreview shows the i-th of the images srcs, named names.
func (a *app) openPreview(names []string, srcs []agent.ImageSource, i int) {
	if i < 0 || i >= len(srcs) {
		return
	}
	a.preview = imagePreview{open: true, names: names, srcs: srcs, i: i, shown: -1}
}

// step shows the image d after the one shown, round to the first.
func (pv *imagePreview) step(d int) {
	if n := len(pv.srcs); n > 1 {
		pv.i = (pv.i + d + n) % n
	}
}

// decode decodes the image to show, once.
func (pv *imagePreview) decode() {
	if pv.shown == pv.i && pv.shownLen == len(pv.srcs[pv.i].Data) {
		return
	}
	pv.shown, pv.shownLen, pv.img, pv.bmp = pv.i, len(pv.srcs[pv.i].Data), nil, nil
	data, err := base64.StdEncoding.DecodeString(pv.srcs[pv.i].Data)
	if err != nil {
		return
	}
	if img, _, err := image.Decode(bytes.NewReader(data)); err == nil {
		pv.img = img
		pv.bmp = ui.NewBitmap(shrink(img, maxPreviewSide))
	}
}

// copyPreview puts the image shown on the clipboard.
func (a *app) copyPreview() {
	pv := &a.preview
	if pv.img == nil {
		return
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, pv.img); err != nil {
		a.fail("Could not copy the image: %v", err)
		return
	}
	if err := a.host.copyImage(buf.Bytes()); err != nil {
		a.fail("Could not copy the image: %v", err)
		return
	}
	a.tell("Image copied")
}

// previewDialog is the image preview, while open: the image fitted to
// the window under its name, with buttons to step through the others, to
// copy it and to close.
func (a *app) previewDialog(c *ui.Context) {
	pv := &a.preview
	if !pv.open {
		return
	}
	if pv.i >= len(pv.srcs) {
		pv.open = false
		return
	}
	pv.decode()
	p := a.pal
	ww, wh := c.Size()
	const headerH, pad = 52, 16
	maxW, maxH := max(ww*0.92-2*pad, 120), max(wh*0.92-headerH-2*pad, 120)
	w, h := float32(320), float32(200)
	if pv.bmp != nil {
		bw, bh := pv.bmp.Size()
		scale := min(maxW/float32(bw), maxH/float32(bh), 1)
		w, h = float32(bw)*scale, float32(bh)*scale
	}
	ui.DialogBase(c, &pv.open, func(backdrop, panel ui.Element) {
		backdrop.Background(p.scrim)
		panel.MaxWidthPercent(92).MaxHeightPercent(92).Radius(14).Background(p.surface).Border(1, p.border).
			Shadow(0, 24, 60, 0, p.shadow).Label("Image preview").Clip()
		opening(backdrop, panel)
		if len(pv.srcs) > 1 {
			if panel.Shortcut(0, ui.KeyLeft) {
				pv.step(-1)
			}
			if panel.Shortcut(0, ui.KeyRight) {
				pv.step(1)
			}
		}
		ui.Row(c).Height(headerH).Shrink(0).Padding(0, 12, 0, 16).Gap(4).AlignItems(ui.Center).MinWidth(min(maxW, 320)).
			BorderWidth(0, 0, 1, 0).BorderColor(p.border).Children(func() {
			ui.Text(c, pv.names[pv.i]).FontSize(14).FontWeight(600).TextColor(p.text).SingleLine().Grow(1).Shrink(1).MinWidth(0)
			if n := len(pv.srcs); n > 1 {
				ui.Text(c, fmt.Sprintf("%d of %d", pv.i+1, n)).FontSize(12).TextColor(p.faint).Shrink(0).Margin(0, 6, 0, 0)
				if a.iconButton(c.Key("prev"), iconChevronLeft, "Previous image", false).Clicked() {
					pv.step(-1)
				}
				if a.iconButton(c.Key("next"), iconChevronRight, "Next image", false).Clicked() {
					pv.step(1)
				}
			}
			if pv.img != nil && a.iconButton(c.Key("copy"), iconCopy, "Copy image", false).Clicked() {
				a.copyPreview()
			}
			if a.iconButton(c.Key("close"), iconX, "Close", false).Clicked() {
				pv.open = false
			}
		})
		ui.Box(c).Padding(pad).Center().Children(func() {
			if pv.bmp != nil {
				ui.Image(c, pv.bmp).Size(w, h).Radius(6).Label(pv.names[pv.i])
				return
			}
			ui.Column(c).Size(w, h).Center().Gap(8).Children(func() {
				ui.Icon(c, iconImage).FontSize(28).TextColor(p.faint)
				ui.Text(c, "This image cannot be shown").FontSize(13).TextColor(p.muted)
			})
		})
	})
}
