package main

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"qogo/internal/agent"
)

// waitFile waits for the catalog's background write to reach path.
func waitFile(t *testing.T, path string, ok func(*catalog) bool) *catalog {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for {
		k := loadCatalog(path)
		if ok(k) {
			return k
		}
		if time.Now().After(deadline) {
			t.Fatalf("the catalog at %s did not reach the state wanted", path)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func TestCatalogKeptForNextStart(t *testing.T) {
	path := filepath.Join(t.TempDir(), "catalog.json")
	k := loadCatalog(path)
	if models, skills, acct := k.get(); len(models) != 0 || len(skills) != 0 || acct.Email != "" {
		t.Fatalf("a missing file gives an empty catalog, got %v %v %v", models, skills, acct)
	}
	if !k.needsProbe() || k.needsProbe() {
		t.Fatal("an empty catalog asks the CLI once")
	}
	k.set(agent.Ready{
		Models:  []agent.Model{{Value: "auto", DisplayName: "Auto", IsDefault: true, Efforts: []string{"low", "high"}}},
		Skills:  []agent.Skill{{Name: "review", Description: "Review the changes"}},
		Account: agent.Account{Name: "Ann", Email: "ann@example.com", SubscriptionType: "Pro"},
	})
	next := waitFile(t, path, func(k *catalog) bool { _, _, a := k.get(); return a.Email != "" })
	models, skills, acct := next.get()
	if len(models) != 1 || models[0].Name() != "Auto" || !models[0].IsDefault || len(models[0].Efforts) != 2 {
		t.Fatalf("models = %+v", models)
	}
	if len(skills) != 1 || skills[0].Name != "review" || acct.SubscriptionType != "Pro" {
		t.Fatalf("skills = %+v, account = %+v", skills, acct)
	}
	// What the last run kept shows at once, and the CLI is still asked.
	if !next.needsProbe() {
		t.Fatal("a catalog read from the file asks the CLI again")
	}

	next.signedOut()
	if acct, out := next.signedIn(); acct.Email != "" || !out {
		t.Fatalf("signed out: %+v %v", acct, out)
	}
	waitFile(t, path, func(k *catalog) bool { _, _, a := k.get(); return a.Email == "" })
}

func TestCatalogIgnoresBadFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "catalog.json")
	os.WriteFile(path, []byte("{not json"), 0o600)
	if models, _, _ := loadCatalog(path).get(); len(models) != 0 {
		t.Fatalf("models = %v", models)
	}
}
