package main

import (
	"bytes"
	"errors"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"

	"qogo/internal/agent"
	"qogo/internal/sessions"
	"qogo/internal/settings"
)

// pngOf is a PNG of w×h, red.
func pngOf(w, h int) []byte {
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := range h {
		for x := range w {
			img.Set(x, y, color.RGBA{255, 0, 0, 255})
		}
	}
	var buf bytes.Buffer
	png.Encode(&buf, img)
	return buf.Bytes()
}

func TestNewAttachment(t *testing.T) {
	at, err := newAttachment("small.png", pngOf(16, 16))
	if err != nil || at.src.MediaType != "image/png" || at.src.Type != "base64" || at.bmp == nil {
		t.Fatalf("small: %+v, %v", at.src.MediaType, err)
	}
	big, err := newAttachment("wide.png", pngOf(3000, 40))
	if err != nil || big.src.MediaType != "image/jpeg" {
		t.Fatalf("wide: %+v, %v", big.src.MediaType, err)
	}
	if w, h := big.bmp.Size(); w != 160 || h != 2 {
		t.Errorf("thumbnail %d×%d", w, h)
	}
	if _, err := newAttachment("notes.txt", []byte("hello")); !errors.Is(err, errNotImage) {
		t.Errorf("text: %v", err)
	}
}

// An image pasted, or chosen with the + menu, goes with the message, which
// may have no text; the chat shows it in the message.
func TestAttachImages(t *testing.T) {
	dir := t.TempDir()
	shot := filepath.Join(dir, "shot.png")
	os.WriteFile(shot, pngOf(40, 30), 0o644)
	hn := newHarness(t, dir)
	hn.h.clip = pngOf(20, 20)
	hn.h.images = []string{shot}
	hn.tt.Frame()
	hn.click("Message")
	hn.tt.Key(ui.Cmd, ui.KeyV)
	hn.tt.Frame()
	if len(hn.a.cur.attach) != 1 || hn.a.cur.draft != "" {
		t.Fatalf("pasted: %d images, draft %q", len(hn.a.cur.attach), hn.a.cur.draft)
	}
	hn.click("Add to message")
	if err := hn.tt.ChooseMenuItem("Image…"); err != nil {
		t.Fatalf("menu %q: %v", hn.tt.Menu(), err)
	}
	hn.tt.Frame()
	if len(hn.a.cur.attach) != 2 || hn.a.cur.attach[1].name != "shot.png" {
		t.Fatalf("chosen: %d images", len(hn.a.cur.attach))
	}
	tile, ok := hn.tt.Find("Preview shot.png")
	if !ok {
		t.Fatal("attachment tile not found")
	}
	hn.tt.Move(tile.X+tile.W/2, tile.Y+tile.H/2)
	hn.tt.Frame()
	remove, ok := hn.tt.Find("Remove shot.png")
	if !ok {
		t.Fatal("attachment remove button not found")
	}
	if remove.W < 28 || remove.H < 28 {
		t.Errorf("remove hit target is %gx%g, want at least 28x28", remove.W, remove.H)
	}
	hn.tt.Key(0, ui.KeyEnter)
	hn.tt.Frame()
	r := hn.run(0)
	hn.until("sent", func() bool { return len(r.sentCopy()) == 1 })
	r.mu.Lock()
	imgs := r.images[0]
	r.mu.Unlock()
	if len(imgs) != 2 || imgs[0].MediaType != "image/png" || len(hn.a.cur.attach) != 0 {
		t.Errorf("sent %d images, %d left", len(imgs), len(hn.a.cur.attach))
	}
	if it := hn.a.cur.tr.Items[0]; len(it.Images) != 2 {
		t.Errorf("item %+v", it)
	}
	hn.tt.Frame()
}

// Files dropped on the window go to the draft: an image attached, another
// file mentioned by its path in the project.
func TestDropIntoDraft(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "a.png"), pngOf(8, 8), 0o644)
	os.WriteFile(filepath.Join(dir, "main.go"), []byte("package main"), 0o644)
	hn := newHarness(t, dir)
	hn.tt.Frame()
	hn.a.dropFiles([]string{filepath.Join(dir, "a.png"), filepath.Join(dir, "main.go")})
	if len(hn.a.cur.attach) != 1 || !strings.Contains(hn.a.cur.draft, "@main.go") {
		t.Errorf("%d images, draft %q", len(hn.a.cur.attach), hn.a.cur.draft)
	}
}

// A paste takes the files on the clipboard before its text, as Qoder's: an
// image copied in the Finder goes with the message rather than its name,
// another file is mentioned, and an image goes over the text beside it.
func TestPasteFiles(t *testing.T) {
	dir := t.TempDir()
	shot := filepath.Join(dir, "shot.png")
	os.WriteFile(shot, pngOf(8, 8), 0o644)
	os.WriteFile(filepath.Join(dir, "main.go"), []byte("package main"), 0o644)
	hn := newHarness(t, dir)
	hn.tt.Frame()
	hn.click("Message")
	paste := func() {
		hn.tt.Key(ui.Cmd, ui.KeyV)
		hn.tt.Frame()
	}

	hn.tt.SetClipboard("shot.png")
	hn.h.clipped = []string{shot}
	paste()
	if len(hn.a.cur.attach) != 1 || hn.a.cur.draft != "" {
		t.Fatalf("finder image: %d images, draft %q", len(hn.a.cur.attach), hn.a.cur.draft)
	}

	hn.tt.SetClipboard("main.go")
	hn.h.clipped = []string{filepath.Join(dir, "main.go")}
	paste()
	if len(hn.a.cur.attach) != 1 || strings.TrimSpace(hn.a.cur.draft) != "@main.go" {
		t.Fatalf("finder file: %d images, draft %q", len(hn.a.cur.attach), hn.a.cur.draft)
	}

	hn.a.cur.draft = ""
	hn.tt.Frame()
	hn.tt.SetClipboard("https://example.com/cat.png")
	hn.h.clipped, hn.h.clip = nil, pngOf(4, 4)
	paste()
	if len(hn.a.cur.attach) != 2 || hn.a.cur.draft != "" {
		t.Fatalf("image and text: %d images, draft %q", len(hn.a.cur.attach), hn.a.cur.draft)
	}

	hn.tt.SetClipboard("hello")
	hn.h.clip = nil
	paste()
	if len(hn.a.cur.attach) != 2 || hn.a.cur.draft != "hello" {
		t.Fatalf("text: %d images, draft %q", len(hn.a.cur.attach), hn.a.cur.draft)
	}
}

// An image the agent cannot read is refused with a reason, and a message
// takes 20 images at most.
func TestAttachLimits(t *testing.T) {
	dir := t.TempDir()
	heic := filepath.Join(dir, "IMG_0001.HEIC")
	os.WriteFile(heic, []byte("ftypheic"), 0o644)
	hn := newHarness(t, dir)
	hn.tt.Frame()
	hn.a.dropIntoDraft(hn.a.cur, []string{heic})
	if len(hn.a.cur.attach) != 0 || hn.a.cur.draft != "" || len(hn.a.errors) != 1 ||
		!strings.Contains(hn.a.errors[0], "IMG_0001.HEIC is an image the agent cannot read") {
		t.Fatalf("heic: %d images, draft %q, errors %q", len(hn.a.cur.attach), hn.a.cur.draft, hn.a.errors)
	}
	hn.a.errors = nil
	img := pngOf(2, 2)
	for range maxAttach + 1 {
		hn.a.attachData(hn.a.cur, "a.png", img)
	}
	if len(hn.a.cur.attach) != 20 || len(hn.a.errors) != 1 {
		t.Errorf("%d images, errors %q", len(hn.a.cur.attach), hn.a.errors)
	}
}

// undoItem is the first item of the Edit menu of the app's menu bar.
func undoItem(a *app) *mygo.MenuItem {
	for _, top := range a.menu(false, func(string, *mygo.Window) {}).Items() {
		if top.Label == "Edit" {
			return top.Submenu[0]
		}
	}
	return &mygo.MenuItem{}
}

// Undo takes back images pasted or removed, and Redo makes the change
// again, while nothing is written since; then Undo goes to the text. The
// menu's Undo goes to the images while there is such a change.
func TestUndoAttachments(t *testing.T) {
	dir := t.TempDir()
	hn := newHarness(t, dir)
	hn.tt.Frame()
	hn.click("Message")
	ch := hn.a.cur
	hn.h.clip = pngOf(4, 4)
	for range 2 {
		hn.tt.Key(ui.Cmd, ui.KeyV)
		hn.tt.Frame()
	}
	hn.tt.Frame()
	if len(ch.attach) != 2 || !hn.a.undoImages || hn.h.menus == 0 {
		t.Fatalf("pasted %d images, undo to images %v, menus %d", len(ch.attach), hn.a.undoImages, hn.h.menus)
	}
	if it := undoItem(hn.a); it.Role == mygo.RoleUndo {
		t.Error("the menu's Undo goes to the text")
	}
	hn.tt.Key(ui.Cmd, ui.KeyZ)
	hn.tt.Frame()
	if len(ch.attach) != 1 {
		t.Fatalf("undo paste: %d images", len(ch.attach))
	}
	hn.tt.Key(ui.Cmd|ui.Shift, ui.KeyZ)
	hn.tt.Frame()
	if len(ch.attach) != 2 {
		t.Fatalf("redo paste: %d images", len(ch.attach))
	}

	// The first removed comes back where it was, from the menu too.
	first := ch.attach[0].src.Data
	ch.attach[1].src.Data = "other"
	ch.removeAttachment(0)
	hn.a.run("edit.undo")
	hn.tt.Frame()
	if len(ch.attach) != 2 || ch.attach[0].src.Data != first {
		t.Fatalf("undo removal: %d images", len(ch.attach))
	}

	// Written since, Undo is the text's.
	hn.tt.Type("hi")
	hn.tt.Frame()
	hn.tt.Frame()
	if hn.a.undoImages || ch.canUndoAttach() {
		t.Error("undo goes to the images after typing")
	}
	hn.tt.Key(ui.Cmd, ui.KeyZ)
	hn.tt.Frame()
	if len(ch.attach) != 2 {
		t.Errorf("undo after typing took an image: %d images", len(ch.attach))
	}
	if it := undoItem(hn.a); it.Role != mygo.RoleUndo {
		t.Error("the menu's Undo does not go to the text")
	}
}

// A thumbnail opens the preview of the images of the draft, which steps
// through them, copies one and closes.
func TestImagePreview(t *testing.T) {
	dir := t.TempDir()
	hn := newHarness(t, dir)
	hn.tt.Frame()
	ch := hn.a.cur
	hn.a.attachData(ch, "one.png", pngOf(30, 20))
	hn.a.attachData(ch, "two.png", pngOf(20, 30))
	hn.tt.Frame()
	hn.click("Preview two.png")
	if !hn.a.preview.open || !hn.tt.HasText("2 of 2") {
		t.Fatalf("preview not open on two.png; texts %q", hn.tt.Texts())
	}
	hn.tt.Key(0, ui.KeyRight)
	hn.tt.Frame()
	if hn.a.preview.i != 0 || !hn.tt.HasText("1 of 2") {
		t.Fatalf("right went to %d", hn.a.preview.i)
	}
	hn.click("Copy image")
	if len(hn.h.copied) != 1 {
		t.Fatalf("copied %d images", len(hn.h.copied))
	}
	if img, err := png.Decode(bytes.NewReader(hn.h.copied[0])); err != nil || img.Bounds().Dx() != 30 {
		t.Errorf("copied %v, %v", img, err)
	}
	hn.click("Close")
	if hn.a.preview.open {
		t.Error("preview still open")
	}
}

// An image a session's transcript keeps at a URL, as qodercli does, is
// fetched as the session opens and kept in the cache folder, which shows
// it once the URL has expired; one that cannot be fetched says so.
func TestSentImageAtURL(t *testing.T) {
	var hits atomic.Int32
	var expired atomic.Bool
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		if expired.Load() || r.URL.Path == "/gone.png" {
			http.Error(w, "expired", http.StatusForbidden)
			return
		}
		w.Write(pngOf(40, 30))
	}))
	defer srv.Close()
	line, err := os.ReadFile(filepath.Join("..", "..", "internal", "agent", "testdata", "transcript-image.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	re := regexp.MustCompile(`https://[^"]+`)
	dir, root := t.TempDir(), filepath.Join(t.TempDir(), "projects")
	path := filepath.Join(t.TempDir(), "settings.json")
	s := settings.Load(path)
	s.AddProject(dir)
	s.Window.Folder = dir
	s.Flush()
	session := func(id, url string) listedSession {
		folder := sessions.Dir(root, dir)
		os.MkdirAll(folder, 0o755)
		p := filepath.Join(folder, id+".jsonl")
		os.WriteFile(p, re.ReplaceAll(line, []byte(url)), 0o644)
		return listedSession{ID: id, Title: id, Path: p}
	}
	image := func(hn *harness) agent.ImageSource {
		if len(hn.a.cur.tr.Items) == 0 || len(hn.a.cur.tr.Items[0].Images) == 0 {
			return agent.ImageSource{}
		}
		return hn.a.cur.tr.Items[0].Images[0]
	}

	hn := launch(t, path, root)
	hn.a.openSession(hn.a.projects[0], session("s1", srv.URL+"/a.png?Expires=1&Signature=one"))
	hn.until("the image fetched", func() bool { return image(hn).Data != "" })
	hn.tt.Frame()
	if _, ok := hn.tt.Find("Preview Image 1"); !ok || image(hn).MediaType != "image/png" {
		t.Fatalf("thumbnail not shown: %+v", image(hn).MediaType)
	}
	if files, _ := os.ReadDir(s.ImageCacheDir()); len(files) != 1 {
		t.Fatalf("cached %v", files)
	}
	hn.click("Preview Image 1")
	if !hn.a.preview.open {
		t.Error("preview not opened")
	}
	hn.a.preview.open = false

	// Signed again and expired, the same image comes from the cache.
	expired.Store(true)
	n := hits.Load()
	hn.a.openSession(hn.a.projects[0], session("s2", srv.URL+"/a.png?Expires=2&Signature=two"))
	hn.until("the image read", func() bool { return hn.a.cur.id == "s2" && image(hn).Data != "" })
	if hits.Load() != n {
		t.Errorf("fetched again: %d hits", hits.Load()-n)
	}

	hn.a.openSession(hn.a.projects[0], session("s3", srv.URL+"/gone.png?Expires=3"))
	hn.until("the image gone", func() bool {
		_, ok := hn.tt.Find("Image 1, no longer available")
		return ok
	})
	hn.click("Image 1, no longer available")
	if hn.a.preview.open {
		t.Error("previewed an image not there")
	}
}

// The cache folder keeps the images shown lately.
func TestPruneImageCache(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "old"), nil, 0o644)
	os.WriteFile(filepath.Join(dir, "new"), nil, 0o644)
	old := time.Now().Add(-imageCacheAge - time.Hour)
	os.Chtimes(filepath.Join(dir, "old"), old, old)
	pruneImageCache(dir)
	if files, _ := os.ReadDir(dir); len(files) != 1 || files[0].Name() != "new" {
		t.Errorf("left %v", files)
	}
}
