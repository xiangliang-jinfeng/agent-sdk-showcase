package main

import (
	"math"
	"time"

	"github.com/egoist/mygo/ui"
	"github.com/egoist/mygo/ui/shader"

	"qogo/internal/transcript"
)

// Qogo's small motions: a press that gives, things that rise into view as
// they come, and a mark that pops as its state changes. Each eases out fast
// enough not to hold anything up; while the desktop asks for less motion,
// MyGo puts them at their ends.

// press is how a button gives under the pointer: a press scales it down a
// little, springing back as it lets go. Its pose only paints.
var press = ui.Animation{Spring: ui.SpringOptions{Duration: 220 * time.Millisecond, Bounce: 0.3}}

// pressable makes b give under the pointer, by scale, 0.96 or so, while
// pressed.
func pressable(b ui.Element, scale float32) ui.Element {
	pose := ui.Pose{}
	if b.Pressed() {
		pose.Scale = scale
	}
	return b.AnimatePose(pose, press)
}

// pop is the spring with which a mark comes to its size as its state
// changes: a check as a step is done, a dot as a chat finishes.
var pop = ui.Animation{Spring: ui.SpringOptions{Duration: 380 * time.Millisecond, Bounce: 0.45}}

// popIn scales el from small to its size, with a little bounce, whenever
// on turns true while it is built; shown as it is first built, it is at
// its size at once.
func popIn(el ui.Element, key any, on bool) ui.Element {
	s := float32(0.4)
	if on {
		s = 1
	}
	s = el.AnimateTo(key, s, pop)
	return el.Scale(max(s, 0.01), max(s, 0.01))
}

// swap is a quick crossfade, for text that changes in place, as a title,
// the old and the new over each other for as short as may be.
var swap = ui.Animation{Duration: 140 * time.Millisecond, Ease: ui.EaseOut}

// riseFor is how long an element takes to rise into view.
const riseFor = 320 * time.Millisecond

// rise brings el into view as it is first built: up a few DIPs, and from
// clear, after delay, to stagger those that come together.
func rise(el ui.Element, delay time.Duration, dy float32) ui.Element {
	v := el.Keyframes("rise", []ui.Keyframe{
		{Value: 0},
		{At: riseFor, Value: 1, Ease: easeRise},
	}, ui.KeyframeOptions{Delay: delay})
	if v >= 1 {
		return el
	}
	return el.Opacity(v).Translate(0, dy*(1-v))
}

// easeRise is a quick start and a long, soft landing.
var easeRise = bezier(0.16, 1, 0.3, 1)

// opening brings a dialog in: its backdrop fades in as the panel grows
// from a little smaller, and lower.
func opening(back, panel ui.Element) {
	f := back.Keyframes("open", []ui.Keyframe{{Value: 0}, {At: 160 * time.Millisecond, Value: 1, Ease: ui.EaseOut}})
	if f < 1 {
		back.Opacity(f)
	}
	v := panel.Keyframes("open", []ui.Keyframe{{Value: 0}, {At: 240 * time.Millisecond, Value: 1, Ease: easeRise}})
	if v < 1 {
		s := 0.96 + 0.04*v
		panel.Scale(s, s).Translate(0, 6*(1-v))
	}
}

// arriveFor is how long an item of the transcript takes to come in.
const arriveFor = 280 * time.Millisecond

// arrived marks the items of ch's transcript from the n-th on as come
// while the chat shows, to come into view as they show.
func (a *app) arrived(ch *chat, n int) {
	if ch != a.cur {
		return
	}
	items := ch.tr.Items
	if n >= len(items) {
		return
	}
	if ch.arriving == nil || len(ch.arriving) > 200 {
		ch.arriving = map[*transcript.Item]time.Time{}
	}
	for _, it := range items[max(n, 0):] {
		ch.arriving[it] = time.Time{}
	}
}

// arrive eases el, the row of an item that came while the chat showed, in:
// up a little and from clear, from the frame it first shows in.
func (a *app) arrive(c *ui.Context, ch *chat, el ui.Element, it *transcript.Item) {
	at, ok := ch.arriving[it]
	if !ok {
		return
	}
	now := c.Now()
	if at.IsZero() {
		at = now
		ch.arriving[it] = at
	}
	t := float32(now.Sub(at)) / float32(arriveFor)
	if t >= 1 || t < 0 || c.Preferences().ReduceMotion {
		delete(ch.arriving, it)
		return
	}
	c.AnimationFrame()
	v := easeRise(t)
	el.Opacity(v).Translate(0, 10*(1-v))
}

// halo is a ring that swells from a mark and fades, again and again, to
// draw the eye to what waits: d across at its largest.
func halo(c *ui.Context, col ui.Color, d float32) {
	ring := ui.Box(c).Absolute().Fill().PassThrough()
	t := ring.Loop("halo", 1600*time.Millisecond, ui.EaseOut)
	s := 0.6 + 0.4*t
	ring.Radius(d/2).Background(col.Alpha(0.35*(1-t))).Scale(s, s)
}

// duckMark is Qoder's duck, s across, landing with a little bounce as it
// shows, and hopping up, its head cocked, as the pointer comes over it.
func (a *app) duckMark(c *ui.Context, s, radius float32) ui.Element {
	img := ui.Image(c, duck).Size(s, s).Radius(radius)
	v := img.Keyframes("land", []ui.Keyframe{
		{Value: 0},
		{At: 260 * time.Millisecond, Value: 1.06, Ease: ui.EaseOut},
		{At: 420 * time.Millisecond, Value: 1, Ease: ui.EaseInOut},
	})
	if v != 1 {
		sc := 0.7 + 0.3*v
		img.Scale(sc, sc).Opacity(min(1, v*1.6))
	}
	hop := ui.Pose{}
	if img.Hovered() {
		hop = ui.Pose{Y: -3, Rotate: -8}
	}
	return img.AnimatePose(hop, ui.Bouncy)
}

// selection names a selection of the window, whose marker slides from the
// item chosen before to the one chosen now.
type selection string

// raised are the selections whose marker stands over its track, as a
// segmented control's.
var raised = map[selection]bool{"theme": true}

// slide is how a selection's marker goes from item to item.
var slide = ui.Animation{Spring: ui.SpringOptions{Duration: 300 * time.Millisecond, Bounce: 0.12}}

// marked builds an item of a selection over its marker, the fill that
// shows it chosen: as the choice changes, the marker slides from the item
// chosen before. The two share the cell of a grid, the marker under the
// item, since an absolute one would paint over it; each item has its
// marker, chosen or not, for the item to keep its place, and its state.
func marked(c *ui.Context, sel selection, on bool, col ui.Color, radius float32, item func() ui.Element) ui.Element {
	cell := ui.Box(c).Grid().Columns(1)
	cell.Children(func() {
		m := ui.Box(c).RowStart(1).ColumnStart(1)
		if on {
			m.Radius(radius).Background(col).Transition(ui.ElementTransition{Animation: &slide, Match: sel})
			if raised[sel] {
				m.Shadow(0, 1, 3, 0, ui.RGBA(0, 0, 0, 0.12))
			}
		}
		item().RowStart(1).ColumnStart(1)
	})
	return cell
}

// glintShader lights the content it draws along a soft band, centered
// Center DIPs from its left edge and Band wide on either side, toward
// Light's color by as much as Light's alpha.
var glintShader = shader.MustCompile(`package main

var Center float
var Band float
var Light vec4

func ColorEffect(pos vec2, color vec4) vec4 {
	k := 1 - smoothstep(0, Band, abs(pos.x-Center))
	lit := vec4(Light.rgb*color.a, color.a)
	return mix(color, lit, k*Light.a)
}
`)

var (
	glintCenter = glintShader.Uniform("Center")
	glintBand   = glintShader.Uniform("Band")
	glintLight  = glintShader.Uniform("Light")
	glintValues = glintShader.NewValues()
	glintEpoch  = time.Now()
)

// glint is a light sweeping across a line that works, as "Working…" or a
// step that runs, again and again: from its left to its right, then a
// pause. Each frame only paints, without building the view.
type glint struct{ light ui.Color }

func (glint) EffectMargin() ui.Point { return ui.Point{} }

func (g glint) PaintEffect(p *ui.Painter, box ui.Rect, content *ui.Bitmap, inset ui.Point) {
	const band, speed, pause = 36, 160, 140 // DIPs, DIPs a second, DIPs of travel
	cycle := float64(box.W + 2*band + pause)
	at := math.Mod(p.Now().Sub(glintEpoch).Seconds()*speed, cycle)
	glintValues.Float(glintCenter, float32(at)-band).Float(glintBand, band).Color(glintLight, g.light)
	glintShader.Effect(shader.Options{Values: glintValues}).PaintEffect(p, box, content, inset)
	p.AnimationFrame()
}

// glinting sweeps a light across el, a line saying that the agent works,
// while the desktop allows motion.
func (a *app) glinting(c *ui.Context, el ui.Element) ui.Element {
	return a.glintingTo(c, el, a.pal.text)
}

// glintingTo sweeps a light of the color light across el, for a line
// already in the strongest text, as the task in progress.
func (a *app) glintingTo(c *ui.Context, el ui.Element, light ui.Color) ui.Element {
	if c.Preferences().ReduceMotion {
		return el
	}
	return el.Effect(glint{light})
}

// workRing is an arc turning around the button that stops the agent, a
// tail fading behind it, while the agent works: it only paints.
func (a *app) workRing(c *ui.Context) {
	light := a.pal.fillText
	ui.Box(c).Absolute().Fill().PassThrough().Draw(func(p *ui.Painter, r ui.Rect) {
		const turn = 1100 * time.Millisecond
		t := float32(p.Now().Sub(glintEpoch)%turn) / float32(turn)
		cx, cy := r.X+r.W/2, r.Y+r.H/2
		var ring ui.Path
		ring.Circle(cx, cy, r.W/2-2.5)
		p.StrokePathConicGradient(&ring, 1.5, ui.ConicGradient{Angle: 360 * t, Stops: []ui.GradientStop{
			{Color: light.Alpha(0), At: 0}, {Color: light.Alpha(0), At: 0.45}, {Color: light.Alpha(0.85), At: 1},
		}})
		p.AnimationFrame()
	})
}
