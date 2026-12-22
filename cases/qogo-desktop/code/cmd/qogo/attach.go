package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"image"
	_ "image/gif"
	"image/jpeg"
	_ "image/png"
	"io"
	"net/http"
	neturl "net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/egoist/mygo/ui"

	"qogo/internal/agent"
	"qogo/internal/transcript"
)

// imagesOf returns the images of a message of the user's, decoded and made
// small once. An image at a URL, as a transcript keeps it, is nil until it
// is fetched.
func (a *app) imagesOf(it *transcript.Item) []*ui.Bitmap {
	r := &a.cache
	if bmps, ok := r.images[it]; ok {
		return bmps
	}
	if r.images == nil {
		r.images = map[*transcript.Item][]*ui.Bitmap{}
	}
	bmps := make([]*ui.Bitmap, len(it.Images))
	for i, src := range it.Images {
		if src.Data == "" && src.URL != "" {
			a.fetchImage(src.URL)
			continue
		}
		data, err := base64.StdEncoding.DecodeString(src.Data)
		if err != nil {
			continue
		}
		if img, _, err := image.Decode(bytes.NewReader(data)); err == nil {
			bmps[i] = ui.NewBitmap(thumbnail(img, 256))
		}
	}
	r.images[it] = bmps
	return bmps
}

// imageFetchState is how fetching an image at a URL goes.
type imageFetchState int

const (
	imageFetching imageFetchState = iota + 1
	imageGone
)

// imageFetchTimeout is how long fetching an image may take, and
// maxFetchedImage how large the image may be.
const (
	imageFetchTimeout = 30 * time.Second
	maxFetchedImage   = 32 << 20
)

// imageCacheAge is how long an image fetched stays in the cache folder
// once it was last shown.
const imageCacheAge = 90 * 24 * time.Hour

// imageFetchClient fetches the images at URLs.
var imageFetchClient = &http.Client{Timeout: imageFetchTimeout}

// fetchImage fetches the image at url, from the cache folder, else from
// the URL, keeping it there, in the background, once: the images at url
// of the messages shown then take it.
func (a *app) fetchImage(url string) {
	key := imageKey(url)
	if a.imageFetches[key] != 0 {
		return
	}
	if a.imageFetches == nil {
		a.imageFetches = map[string]imageFetchState{}
	}
	a.imageFetches[key] = imageFetching
	dir := a.settings.ImageCacheDir()
	go func() {
		data, err := cachedImage(dir, key, url)
		a.post(func() {
			if err != nil {
				a.imageFetches[key] = imageGone
				return
			}
			delete(a.imageFetches, key)
			kind, enc := http.DetectContentType(data), base64.StdEncoding.EncodeToString(data)
			for it := range a.cache.images {
				for i := range it.Images {
					if src := &it.Images[i]; src.Data == "" && src.URL != "" && imageKey(src.URL) == key {
						src.MediaType, src.Data = kind, enc
						delete(a.cache.images, it)
					}
				}
			}
		})
	}()
}

// imageState is how an image of a message of the user's is, that shows
// as bmp: fetching, gone, or 0 for neither.
func (a *app) imageState(src agent.ImageSource, bmp *ui.Bitmap) imageFetchState {
	switch {
	case bmp != nil:
		return 0
	case src.Data == "" && src.URL != "" && a.imageFetches[imageKey(src.URL)] == imageFetching:
		return imageFetching
	default:
		return imageGone
	}
}

// imageKey is the name in the cache folder of the image at url: of its
// address without the query, which signs it until it expires.
func imageKey(url string) string {
	if u, err := neturl.Parse(url); err == nil {
		url = u.Host + u.Path
	}
	sum := sha256.Sum256([]byte(url))
	return hex.EncodeToString(sum[:12])
}

// cachedImage is the image at url, read from dir, where it is named key,
// else fetched and written there. dir "" is for none.
func cachedImage(dir, key, url string) ([]byte, error) {
	if dir != "" {
		p := filepath.Join(dir, key)
		if data, err := os.ReadFile(p); err == nil {
			now := time.Now()
			os.Chtimes(p, now, now)
			return data, nil
		}
	}
	resp, err := imageFetchClient.Get(url)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("%s: %s", url, resp.Status)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxFetchedImage+1))
	if err != nil {
		return nil, err
	}
	if len(data) > maxFetchedImage || !imageTypes[http.DetectContentType(data)] {
		return nil, errNotImage
	}
	if dir != "" && os.MkdirAll(dir, 0o755) == nil {
		tmp := filepath.Join(dir, key+".tmp")
		if os.WriteFile(tmp, data, 0o644) == nil {
			os.Rename(tmp, filepath.Join(dir, key))
		}
	}
	return data, nil
}

// pruneImageCache removes the images of the cache folder dir not shown
// for imageCacheAge.
func pruneImageCache(dir string) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	for _, e := range entries {
		if info, err := e.Info(); err == nil && time.Since(info.ModTime()) > imageCacheAge {
			os.Remove(filepath.Join(dir, e.Name()))
		}
	}
}

// attachment is an image going with a message: as the agent takes it, and
// as the composer and the chat show it.
type attachment struct {
	name string
	src  agent.ImageSource
	bmp  *ui.Bitmap
	// file is where it is kept in the attachments folder, "" until then.
	file string
}

// Images larger than maxImageBytes, or wider or taller than maxImageSide,
// are made smaller before they go, as the models take them.
const (
	maxImageBytes = 3 << 20
	maxImageSide  = 2000
	// maxAttach is how many images a message takes, as Qoder's.
	maxAttach = 20
)

var errNotImage = errors.New("not an image")

// imageTypes are the kinds of image the agent takes.
var imageTypes = map[string]bool{"image/png": true, "image/jpeg": true, "image/gif": true, "image/webp": true}

// unreadableImages are the kinds of image, by extension, that the agent
// does not take, as Qoder has them: attaching one tells so, rather than
// mentioning it as a file.
var unreadableImages = map[string]bool{".avif": true, ".bmp": true, ".heic": true, ".heif": true, ".ico": true,
	".j2k": true, ".jp2": true, ".jxl": true, ".psd": true, ".tif": true, ".tiff": true}

// newAttachment makes an attachment of the image data, named name: as it
// is when it is small enough, else smaller, as a JPEG.
func newAttachment(name string, data []byte) (attachment, error) {
	kind := http.DetectContentType(data)
	if !imageTypes[kind] {
		return attachment{}, errNotImage
	}
	img, _, err := image.Decode(bytes.NewReader(data))
	if err != nil && kind != "image/webp" {
		return attachment{}, fmt.Errorf("%s: %w", name, err)
	}
	if img != nil {
		b := img.Bounds()
		if len(data) > maxImageBytes || b.Dx() > maxImageSide || b.Dy() > maxImageSide {
			img = shrink(img, maxImageSide)
			var buf bytes.Buffer
			if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: 85}); err != nil {
				return attachment{}, err
			}
			data, kind = buf.Bytes(), "image/jpeg"
		}
	} else if len(data) > maxImageBytes {
		return attachment{}, fmt.Errorf("%s is too large", name)
	}
	at := attachment{name: name, src: agent.ImageSource{Type: "base64", MediaType: kind,
		Data: base64.StdEncoding.EncodeToString(data)}}
	if img != nil {
		at.bmp = ui.NewBitmap(thumbnail(img, 160))
	}
	return at, nil
}

// shrink scales img down, by halves then to the size, for its longer side
// to be at most side pixels.
func shrink(img image.Image, side int) image.Image {
	b := img.Bounds()
	w, h := b.Dx(), b.Dy()
	if w <= side && h <= side {
		return img
	}
	scale := float64(side) / float64(max(w, h))
	return resize(img, max(1, int(float64(w)*scale)), max(1, int(float64(h)*scale)))
}

// thumbnail is img at most side pixels on its longer side.
func thumbnail(img image.Image, side int) image.Image { return shrink(img, side) }

// resize scales img to w×h, averaging the pixels of the source each pixel
// of the result covers.
func resize(img image.Image, w, h int) image.Image {
	b := img.Bounds()
	sw, sh := b.Dx(), b.Dy()
	out := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := range h {
		y0, y1 := b.Min.Y+y*sh/h, b.Min.Y+max((y+1)*sh/h, y*sh/h+1)
		for x := range w {
			x0, x1 := b.Min.X+x*sw/w, b.Min.X+max((x+1)*sw/w, x*sw/w+1)
			var r, g, bl, al, n uint64
			// Sample at most 4×4 pixels of the area, for a large image not
			// to take long.
			sx, sy := max(1, (x1-x0)/4), max(1, (y1-y0)/4)
			for yy := y0; yy < y1; yy += sy {
				for xx := x0; xx < x1; xx += sx {
					cr, cg, cb, ca := img.At(xx, yy).RGBA()
					r, g, bl, al, n = r+uint64(cr), g+uint64(cg), bl+uint64(cb), al+uint64(ca), n+1
				}
			}
			i := out.PixOffset(x, y)
			out.Pix[i], out.Pix[i+1], out.Pix[i+2], out.Pix[i+3] =
				uint8(r/n>>8), uint8(g/n>>8), uint8(bl/n>>8), uint8(al/n>>8)
		}
	}
	return out
}

// attachData attaches an image to the draft of ch, telling why when it
// cannot.
func (a *app) attachData(ch *chat, name string, data []byte) bool {
	if len(ch.attach) >= maxAttach {
		a.fail("A message takes %d images at most", maxAttach)
		return false
	}
	at, err := newAttachment(name, data)
	if err != nil {
		if !errors.Is(err, errNotImage) {
			a.fail("Could not attach %s", err)
		}
		return false
	}
	ch.attach = append(ch.attach, at)
	return true
}

// dropIntoDraft takes files dropped or pasted for the draft of ch: an
// image goes with the message, and another file is mentioned in it, by
// its path from the project's folder when it is in it.
func (a *app) dropIntoDraft(ch *chat, paths []string) {
	n := len(ch.attach)
	defer func() { ch.recordAdded(n) }()
	var mentions []string
	for _, p := range paths {
		if unreadableImages[strings.ToLower(filepath.Ext(p))] {
			a.fail("%s is an image the agent cannot read; attach a PNG, JPEG, GIF or WebP", filepath.Base(p))
			continue
		}
		if data, err := os.ReadFile(p); err == nil && imageTypes[http.DetectContentType(data)] {
			a.attachData(ch, filepath.Base(p), data)
			continue
		}
		rel := p
		if ch.proj != nil {
			if r, err := filepath.Rel(ch.proj.root, p); err == nil && !strings.HasPrefix(r, "..") {
				rel = filepath.ToSlash(r)
			}
		}
		if strings.ContainsAny(rel, " \t") {
			rel = `"` + rel + `"`
		}
		mentions = append(mentions, "@"+rel)
	}
	if len(mentions) > 0 {
		sep := ""
		if ch.draft != "" && !strings.HasSuffix(ch.draft, " ") && !strings.HasSuffix(ch.draft, "\n") {
			sep = " "
		}
		ch.draft += sep + strings.Join(mentions, " ") + " "
		ch.caretEnd = true
	}
	a.focusComposer = true
}

// pasteClipboard takes a paste into the draft of ch as Qoder does, the
// files on the clipboard before its text: files copied, as in the Finder,
// go as if dropped, else an image goes with the message. It reports
// whether it took the paste, which is text otherwise.
func (a *app) pasteClipboard(ch *chat) bool {
	if files := a.host.clipboardFiles(); len(files) > 0 {
		// After the paste, which leaves the text as it was, for the
		// mentions written into it to stay.
		a.post(func() { a.dropIntoDraft(ch, files) })
		return true
	}
	data := a.host.clipboardImage()
	if len(data) == 0 {
		return false
	}
	n := len(ch.attach)
	a.attachData(ch, "Pasted image", data)
	ch.recordAdded(n)
	return true
}

// chooseImages asks for images to attach to the draft of ch.
func (a *app) chooseImages(ch *chat) {
	a.host.openImages(func(paths []string) {
		n := len(ch.attach)
		defer ch.recordAdded(n)
		for _, p := range paths {
			data, err := os.ReadFile(p)
			if err != nil {
				a.fail("Could not read %s: %v", filepath.Base(p), err)
				continue
			}
			if !a.attachData(ch, filepath.Base(p), data) {
				break
			}
		}
		a.focusComposer = true
	})
}

// attachStrip shows the images of the draft over its text, each removed
// by its ×.
func (a *app) attachStrip(c *ui.Context, ch *chat) {
	p := a.pal
	ui.Row(c.Key("attach")).Gap(8).Wrap().Padding(12, 16, 0).Children(func() {
		for i, at := range ch.attach {
			tile := ui.ButtonBase(c.Key(fmt.Sprint("img:", i, at.src.Data[:min(len(at.src.Data), 24)]))).Size(56, 56).
				Radius(10).Border(1, p.border).Background(p.fill3).Clip().Label("Preview " + at.name).Tooltip(at.name).
				Transition(cardMotion)
			hover := tile.Hovered()
			removed := false
			tile.Children(func() {
				if at.bmp != nil {
					a.imageFill(c, at.bmp, 56, 56)
				} else {
					ui.Box(c).Size(56, 56).Center().Children(func() {
						ui.Icon(c, iconImage).FontSize(18).TextColor(p.faint)
					})
				}
				if hover {
					b := ui.ButtonBase(c).Absolute().Top(0).Right(0).Size(28, 28).Center().
						Label("Remove " + at.name)
					b.Children(func() {
						ui.Box(c).Size(18, 18).Radius(9).Background(black.Alpha(0.6)).Center().Children(func() {
							ui.Icon(c, iconX).FontSize(11).TextColor(white)
						})
					})
					if b.Clicked() {
						removed = true
						ch.removeAttachment(i)
						a.focusComposer = true
					}
				}
			})
			if tile.Clicked() && !removed {
				a.openPreview(ch.attachNames(), ch.attachSources(), i)
			}
		}
	})
}

// imageFill shows bmp covering a box of w×h, cut to its shape.
func (a *app) imageFill(c *ui.Context, bmp *ui.Bitmap, w, h float32) {
	bw, bh := bmp.Size()
	if bw == 0 || bh == 0 {
		return
	}
	scale := max(w/float32(bw), h/float32(bh))
	iw, ih := float32(bw)*scale, float32(bh)*scale
	ui.Image(c, bmp).Size(iw, ih).Absolute().Left((w - iw) / 2).Top((h - ih) / 2)
}

// sentImages shows the images a message of the user's sent, at its right.
func (a *app) sentImages(c *ui.Context, it *transcript.Item) {
	p := a.pal
	bmps := a.imagesOf(it)
	ui.Row(c.Key("images")).Gap(8).Wrap().Justify(ui.End).MaxWidthPercent(85).Children(func() {
		for i, bmp := range bmps {
			name := imageName(i)
			state := a.imageState(it.Images[i], bmp)
			label, tip := "Preview "+name, name
			switch state {
			case imageFetching:
				label, tip = name+", loading", "Loading…"
			case imageGone:
				label, tip = name+", no longer available", "Image no longer available"
			}
			tile := ui.ButtonBase(c.Key(i)).Size(96, 96).Radius(12).Border(1, p.border).Background(p.fill3).Clip().
				Label(label).Tooltip(tip)
			if tile.Clicked() && state == 0 {
				names := make([]string, len(it.Images))
				for j := range names {
					names[j] = imageName(j)
				}
				a.openPreview(names, it.Images, i)
			}
			tile.Children(func() {
				ui.Box(c).Size(96, 96).Center().Children(func() {
					switch state {
					case 0:
						a.imageFill(c, bmp, 96, 96)
					case imageFetching:
						ui.Spinner(c).Size(16, 16)
					default:
						ui.Icon(c, iconImage).FontSize(20).TextColor(p.faint)
					}
				})
			})
		}
	})
}
