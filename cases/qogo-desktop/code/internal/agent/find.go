package agent

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

var (
	shellOnce sync.Once
	shellPath string
)

// ShellPath is the PATH of the user's login shell, which an app opened
// from the Dock or the Finder does not inherit, else this process's own.
// It asks the shell once.
func ShellPath() string {
	shellOnce.Do(func() {
		shellPath = os.Getenv("PATH")
		if runtime.GOOS == "windows" {
			return
		}
		sh := os.Getenv("SHELL")
		if sh == "" {
			sh = "/bin/zsh"
		}
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		const mark = "__QOGO_PATH__"
		out, err := exec.CommandContext(ctx, sh, "-ilc", "printf '"+mark+"%s"+mark+"' \"$PATH\"").Output()
		if err != nil {
			return
		}
		s := string(out)
		if i := strings.Index(s, mark); i >= 0 {
			s = s[i+len(mark):]
			if j := strings.Index(s, mark); j > 0 {
				shellPath = s[:j]
			}
		}
	})
	return shellPath
}

// Env is the environment the CLI runs in: this process's, with the login
// shell's PATH.
func Env() []string {
	env := os.Environ()
	path := ShellPath()
	for i, kv := range env {
		if strings.HasPrefix(kv, "PATH=") {
			env[i] = "PATH=" + path
			return env
		}
	}
	return append(env, "PATH="+path)
}

// Find returns the qodercli executable: override when it is set, else the
// first on the login shell's PATH (a program, never a shell function that
// wraps it), else the one the installer keeps in ~/.qoder/bin. It returns
// "" when there is none.
func Find(override string) string {
	if override != "" {
		if p := expandHome(override); isExec(p) {
			return p
		}
		return ""
	}
	for _, dir := range filepath.SplitList(ShellPath()) {
		if p := filepath.Join(dir, "qodercli"); isExec(p) {
			return p
		}
	}
	home, _ := os.UserHomeDir()
	for _, p := range []string{
		filepath.Join(home, ".local", "bin", "qodercli"),
		filepath.Join(home, ".qoder", "bin", "qodercli", "qodercli"),
	} {
		if isExec(p) {
			return p
		}
	}
	// The installer's versioned binaries, the one version.txt names.
	dir := filepath.Join(home, ".qoder", "bin", "qodercli")
	if v, err := os.ReadFile(filepath.Join(dir, "version.txt")); err == nil {
		if p := filepath.Join(dir, "qodercli-"+strings.TrimSpace(string(v))); isExec(p) {
			return p
		}
	}
	return ""
}

func expandHome(p string) string {
	if p == "~" || strings.HasPrefix(p, "~/") {
		home, _ := os.UserHomeDir()
		return filepath.Join(home, p[1:])
	}
	return p
}

func isExec(p string) bool {
	info, err := os.Stat(p)
	return err == nil && !info.IsDir() && info.Mode()&0o111 != 0
}
