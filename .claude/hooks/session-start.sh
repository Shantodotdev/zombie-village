#!/bin/bash
# In a cloud session the checkout is fresh: install the packages. On a computer of one's own, do nothing.
[ "$CLAUDE_CODE_REMOTE" = "true" ] || exit 0
cd "$CLAUDE_PROJECT_DIR" || exit 1
[ -d node_modules ] || npm ci --no-audit --no-fund >&2
