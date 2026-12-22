package main

// histMax is how many chats Back can go through.
const histMax = 100

// record adds the chat id to the history after the one shown, dropping
// those that Back went back from; showing the chat shown adds nothing.
func (a *app) record(id string) {
	if a.histAt < len(a.hist) && a.hist[a.histAt] == id {
		return
	}
	if len(a.hist) > 0 {
		a.hist = a.hist[:a.histAt+1]
	}
	a.hist = append(a.hist, id)
	if len(a.hist) > histMax {
		a.hist = a.hist[len(a.hist)-histMax:]
	}
	a.histAt = len(a.hist) - 1
}

// canGo reports whether the history has a chat d steps from the one
// shown, -1 being Back.
func (a *app) canGo(d int) bool {
	i := a.histAt + d
	return i >= 0 && i < len(a.hist)
}

// goHistory shows the chat d steps from the one shown in the history,
// passing over those since removed or archived.
func (a *app) goHistory(d int) {
	for i := a.histAt + d; i >= 0 && i < len(a.hist); i += d {
		for _, pr := range a.projects {
			for _, e := range a.entries(pr) {
				if e.id == a.hist[i] {
					a.histAt = i
					a.openEntry(pr, e)
					return
				}
			}
		}
	}
}
