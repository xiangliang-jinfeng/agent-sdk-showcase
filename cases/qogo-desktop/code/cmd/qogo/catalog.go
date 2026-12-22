package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"sync"

	"qogo/internal/agent"
)

// catalog is what the CLI offers, shared by the windows: its models and
// skills, and the account it is logged in as. It is kept in a file, so
// that the next start shows the account, the model's name and the
// skills at once, before qodercli has started to tell them again.
type catalog struct {
	mu      sync.Mutex
	models  []agent.Model
	skills  []agent.Skill
	account agent.Account
	probing bool
	// live is set once the CLI told what it offers in this run; until then
	// what the catalog holds is the file's, of the last.
	live bool
	// loggedOut is set once qodercli said it has no account, until it has
	// one again.
	loggedOut bool

	// path is the file, "" for none; saved is what it holds, and seq
	// orders the writes, the last of which wins.
	path  string
	saved []byte
	seq   uint64
	wmu   sync.Mutex
	wseq  uint64
}

// catalogFile is the catalog as its file keeps it.
type catalogFile struct {
	Models  []cachedModel `json:"models,omitempty"`
	Skills  []agent.Skill `json:"skills,omitempty"`
	Account agent.Account `json:"account"`
}

// cachedModel is a model with the efforts the wire's JSON leaves out.
type cachedModel struct {
	agent.Model
	Efforts []string `json:"efforts,omitempty"`
}

// loadCatalog reads the catalog kept at path, empty when there is none.
func loadCatalog(path string) *catalog {
	k := &catalog{path: path}
	if path == "" {
		return k
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return k
	}
	var f catalogFile
	if json.Unmarshal(data, &f) != nil {
		return k
	}
	for _, m := range f.Models {
		m.Model.Efforts = m.Efforts
		k.models = append(k.models, m.Model)
	}
	k.skills, k.account, k.saved = f.Skills, f.Account, data
	return k
}

func (k *catalog) set(r agent.Ready) {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.live = true
	if len(r.Models) > 0 {
		k.models = r.Models
	}
	if len(r.Skills) > 0 {
		k.skills = r.Skills
	}
	if r.Account.Email != "" || r.Account.Name != "" {
		k.account = r.Account
		k.loggedOut = false
	}
	k.saveLocked()
}

// signedOut forgets the account, as qodercli said it has none.
func (k *catalog) signedOut() {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.loggedOut = true
	if k.account == (agent.Account{}) {
		return
	}
	k.account = agent.Account{}
	k.saveLocked()
}

func (k *catalog) get() ([]agent.Model, []agent.Skill, agent.Account) {
	k.mu.Lock()
	defer k.mu.Unlock()
	return k.models, k.skills, k.account
}

// signedIn is the account qodercli is logged in as, and whether it said
// it has none; neither is known before it tells, in this run or the last.
func (k *catalog) signedIn() (acct agent.Account, loggedOut bool) {
	k.mu.Lock()
	defer k.mu.Unlock()
	return k.account, k.loggedOut
}

// needsProbe reports whether the CLI has yet to tell what it offers in
// this run, and no probe asks it already, and makes the caller the one
// to ask.
func (k *catalog) needsProbe() bool {
	k.mu.Lock()
	defer k.mu.Unlock()
	if k.probing || k.live {
		return false
	}
	k.probing = true
	return true
}

// saveLocked writes the catalog to its file in the background, when it
// changed; k.mu is held.
func (k *catalog) saveLocked() {
	if k.path == "" {
		return
	}
	f := catalogFile{Skills: k.skills, Account: k.account}
	for _, m := range k.models {
		f.Models = append(f.Models, cachedModel{Model: m, Efforts: m.Efforts})
	}
	data, err := json.MarshalIndent(f, "", "  ")
	if err != nil || bytes.Equal(data, k.saved) {
		return
	}
	k.saved = data
	k.seq++
	seq, path := k.seq, k.path
	go func() {
		k.wmu.Lock()
		defer k.wmu.Unlock()
		if seq < k.wseq {
			return
		}
		k.wseq = seq
		os.MkdirAll(filepath.Dir(path), 0o755)
		tmp := path + ".tmp"
		if os.WriteFile(tmp, data, 0o600) == nil {
			os.Rename(tmp, path)
		}
	}()
}
