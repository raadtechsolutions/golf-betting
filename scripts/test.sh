#!/usr/bin/env bash
# Runs the headless test suite. Exit code 0 = all passed.
# Works locally, in Claude cloud sessions and in GitHub Actions.
set -euo pipefail
cd "$(dirname "$0")/.."

[ -d node_modules/playwright ] || npm ci --no-audit --no-fund

# Use a preinstalled Chromium when there is one (Claude cloud sessions ship one
# under /opt/pw-browsers); otherwise Playwright uses its own download
# (`npx playwright install chromium`).
if [ -z "${PW_CHROME:-}" ]; then
  for c in /opt/pw-browsers/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell \
           /opt/pw-browsers/chromium-*/chrome-linux*/chrome; do
    if [ -x "$c" ]; then export PW_CHROME="$c"; break; fi
  done
fi

node debug/test-live.js
