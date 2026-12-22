package agent

import (
	"encoding/json"
	"regexp"
	"strconv"
	"strings"
)

// The results of some of the CLI's tools, which the app shows as what
// they are rather than as text: from a message's ToolUseResult, else from
// the text the model was given.

// ReadResult is what a Read call gave: NumLines lines of a file from
// StartLine, of its TotalLines, which count the empty line after a last
// newline as the CLI does. TotalLines is 0 where the result does not say.
type ReadResult struct {
	Path                 string
	Content              string
	StartLine            int
	NumLines, TotalLines int
}

// Whole reports whether a Read gave the whole file, as far as its result
// says: from its first line, to its last where it counts them.
func (r ReadResult) Whole() bool {
	return r.StartLine <= 1 && (r.TotalLines == 0 || r.NumLines >= r.TotalLines)
}

// DecodeRead reads a Read call's result: its structured result, as
// {"type":"text","file":{"filePath","content","startLine","totalLines"}},
// else its text, a line "N\tline" each, numbered from N. ok is false for
// a result of neither form, as an error's.
func DecodeRead(structured json.RawMessage, text string) (r ReadResult, ok bool) {
	var w struct {
		Type string `json:"type"`
		File *struct {
			FilePath   string `json:"filePath"`
			Content    string `json:"content"`
			StartLine  int    `json:"startLine"`
			NumLines   int    `json:"numLines"`
			TotalLines int    `json:"totalLines"`
		} `json:"file"`
	}
	if json.Unmarshal(structured, &w) == nil && w.Type == "text" && w.File != nil {
		f := w.File
		return ReadResult{Path: f.FilePath, Content: f.Content, StartLine: max(f.StartLine, 1), NumLines: f.NumLines,
			TotalLines: f.TotalLines}, true
	}
	var lines []string
	for line := range strings.SplitSeq(strings.TrimRight(text, "\n"), "\n") {
		num, rest, found := strings.Cut(line, "\t")
		n, err := strconv.Atoi(strings.TrimSpace(num))
		if !found || err != nil {
			break
		}
		if len(lines) == 0 {
			r.StartLine = n
		}
		lines = append(lines, rest)
	}
	if len(lines) == 0 {
		return ReadResult{}, false
	}
	r.Content, r.NumLines = strings.Join(lines, "\n"), len(lines)
	return r, true
}

// TaskCreated is a task TaskCreate made.
type TaskCreated struct {
	ID, Subject string
}

var taskCreatedText = regexp.MustCompile(`^Task #(\w+) created successfully(?:: (.*))?`)

// DecodeTaskCreate reads TaskCreate's result: {"task":{"id","subject"}},
// else its text, "Task #N created successfully: subject".
func DecodeTaskCreate(structured json.RawMessage, text string) (TaskCreated, bool) {
	var w struct {
		Task *struct {
			ID      string `json:"id"`
			Subject string `json:"subject"`
		} `json:"task"`
	}
	if json.Unmarshal(structured, &w) == nil && w.Task != nil && w.Task.ID != "" {
		return TaskCreated{ID: w.Task.ID, Subject: w.Task.Subject}, true
	}
	if m := taskCreatedText.FindStringSubmatch(text); m != nil {
		return TaskCreated{ID: m[1], Subject: m[2]}, true
	}
	return TaskCreated{}, false
}

// TaskUpdated is what a TaskUpdate did to a task: its status changed to
// Status, when it changed.
type TaskUpdated struct {
	ID, Status string
}

var taskUpdatedText = regexp.MustCompile(`^Updated task #(\w+)`)

// DecodeTaskUpdate reads TaskUpdate's result:
// {"success":true,"taskId","statusChange":{"from","to"}}, else its text,
// "Updated task #N ...". ok is false for an update that failed.
func DecodeTaskUpdate(structured json.RawMessage, text string) (TaskUpdated, bool) {
	var w struct {
		Success      *bool  `json:"success"`
		TaskID       string `json:"taskId"`
		StatusChange *struct {
			To string `json:"to"`
		} `json:"statusChange"`
	}
	if json.Unmarshal(structured, &w) == nil && w.Success != nil {
		if !*w.Success || w.TaskID == "" {
			return TaskUpdated{}, false
		}
		u := TaskUpdated{ID: w.TaskID}
		if w.StatusChange != nil {
			u.Status = w.StatusChange.To
		}
		return u, true
	}
	if m := taskUpdatedText.FindStringSubmatch(text); m != nil {
		return TaskUpdated{ID: m[1]}, true
	}
	return TaskUpdated{}, false
}

// MCPTool reads the name of an MCP server's tool as the CLI gives it,
// mcp__<server>__<tool>; a plugin's server is plugin_<plugin>_<server>.
func MCPTool(name string) (server, tool string, ok bool) {
	rest, ok := strings.CutPrefix(name, "mcp__")
	if !ok {
		return "", "", false
	}
	server, tool, ok = strings.Cut(rest, "__")
	if !ok || server == "" || tool == "" {
		return "", "", false
	}
	if p, ok := strings.CutPrefix(server, "plugin_"); ok {
		// The plugin's name and the server's: one name twice, as
		// qoder-sites_qoder-sites, or the server after the plugin's.
		if half := len(p) / 2; len(p)%2 == 1 && p[half] == '_' && p[:half] == p[half+1:] {
			server = p[:half]
		} else if _, s, found := strings.Cut(p, "_"); found && s != "" {
			server = s
		} else {
			server = p
		}
	}
	return server, tool, true
}

// MCPCallee is the MCP tool that a call of mcp_call or mcp_get, the CLI's
// tools to call another and to look one up, names in its input.
func MCPCallee(name string, input map[string]any) (string, bool) {
	if name != "mcp_call" && name != "mcp_get" {
		return "", false
	}
	callee, _ := input["toolName"].(string)
	return callee, callee != ""
}
