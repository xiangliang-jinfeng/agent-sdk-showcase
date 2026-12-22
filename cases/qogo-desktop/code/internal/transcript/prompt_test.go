package transcript

import (
	"slices"
	"testing"
)

func TestPrompt(t *testing.T) {
	for _, tc := range []struct {
		in, text string
		attached []string
	}{
		{"fix the bug", "fix the bug", nil},
		{"<command-message>dingtalk-digest</command-message>\n<command-name>/dingtalk-digest</command-name>", "/dingtalk-digest", nil},
		{"<command-message>goal</command-message>\n<command-name>/goal</command-name>\n<command-args>ship it</command-args>", "/goal ship it", nil},
		{"summarize this\n\n<linked_note>\nnotes.md\n</linked_note>", "summarize this", []string{"notes.md"}},
		{"a < b and <b>bold</b> stays if x<y", "a < b and <b>bold</b> stays if x<y", nil},
		{"see <file_ref>a.go</file_ref>", "see", []string{"a.go"}},
		{"<system-reminder>be nice</system-reminder>hello", "hello", nil},
		{"use <Foo> and <foo bar>", "use <Foo> and <foo bar>", nil},
	} {
		text, attached := Prompt(tc.in)
		if text != tc.text || !slices.Equal(attached, tc.attached) {
			t.Errorf("Prompt(%q) = %q, %q; want %q, %q", tc.in, text, attached, tc.text, tc.attached)
		}
	}
}
