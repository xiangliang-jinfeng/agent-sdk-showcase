# AGENTS.md

Add a line for every user-facing change under the `## Unreleased` section of CHANGELOG.md, creating that section above the latest version if it is missing.

The protocol with qodercli lives in `internal/agent` alone; record a new behavior of the CLI into `internal/agent/testdata` and test against it.
