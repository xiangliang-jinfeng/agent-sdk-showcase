package main

import (
	_ "embed"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
)

// The Qoder duck, from Qoder's application icons: on a black tile in a
// dark appearance, on its own in a light one. resources/icon.png is the
// dark one, the icon of the bundle.
var (
	//go:embed qoduck-dark.png
	duckDarkPNG []byte
	//go:embed qoduck-light.png
	duckLightPNG []byte

	// The duck the window shows, in either appearance: the icon's duck
	// without its tile, which showed as a smudge around it on the
	// window's own background.
	//go:embed qoduck-display@2x.png
	duckDisplayPNG []byte

	duck = mustBitmap(duckDisplayPNG)
)

func mustBitmap(png []byte) *ui.Bitmap {
	b, err := ui.DecodeBitmap(png)
	if err != nil {
		panic(err)
	}
	return b
}

// followDockDuck keeps the Dock icon the duck of the app's appearance.
func followDockDuck() {
	set := func() {
		png := duckLightPNG
		if mygo.Theme.IsDark() {
			png = duckDarkPNG
		}
		_ = mygo.App.Dock.SetIcon(png)
	}
	set()
	mygo.App.OnQuit(mygo.Theme.OnUpdated(set))
}
