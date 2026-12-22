package transcript

import "strings"

// Prompt reads a prompt of the user's as they wrote it: a slash command's
// markup as the command typed, and the blocks attached to it in tags, as
// a <linked_note> an editor adds, apart from the text, as attached. A
// <system-reminder> of the CLI's is left out.
func Prompt(s string) (text string, attached []string) {
	var b strings.Builder
	var name, args string
	for {
		i := strings.IndexByte(s, '<')
		if i < 0 {
			b.WriteString(s)
			break
		}
		tag, ok := tagName(s[i+1:])
		end := -1
		if ok {
			end = strings.Index(s[i:], "</"+tag+">")
		}
		if end < 0 {
			b.WriteString(s[:i+1])
			s = s[i+1:]
			continue
		}
		b.WriteString(s[:i])
		body := strings.TrimSpace(s[i+len(tag)+2 : i+end])
		s = s[i+end+len(tag)+3:]
		switch tag {
		case "command-name":
			name = body
		case "command-args":
			args = body
		case "command-message", "system-reminder":
		default:
			if body != "" {
				attached = append(attached, body)
			}
		}
	}
	text = strings.TrimSpace(b.String())
	if name != "" {
		if !strings.HasPrefix(name, "/") {
			name = "/" + name
		}
		text = strings.TrimSpace(strings.TrimSpace(name+" "+args) + "\n" + text)
	}
	return text, attached
}

// tagName is the name of the tag s starts with, after its '<', then '>':
// lowercase letters, digits, '-' and '_', the first a letter, with a '-'
// or a '_', as the CLI's and editors' tags have and HTML's do not.
func tagName(s string) (string, bool) {
	for i := 0; i < len(s); i++ {
		c := s[i]
		switch {
		case c == '>':
			return s[:i], i > 0 && strings.ContainsAny(s[:i], "-_")
		case c >= 'a' && c <= 'z', i > 0 && (c >= '0' && c <= '9' || c == '-' || c == '_'):
		default:
			return "", false
		}
	}
	return "", false
}
