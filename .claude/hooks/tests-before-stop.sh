#!/usr/bin/env bash
# Stop hook. If the app or its tests changed and the suite is failing, Claude is
# sent back to fix it instead of finishing. Skips quickly when nothing relevant
# changed or the current files already passed.
cd "${CLAUDE_PROJECT_DIR:-.}" 2>/dev/null || exit 0
git rev-parse --git-dir >/dev/null 2>&1 || exit 0
gitdir=$(git rev-parse --git-dir)
ok_stamp="$gitdir/claude-tests-ok"; tries="$gitdir/claude-stop-blocks"

# nothing to check when the app and tests match main
if git rev-parse --verify -q origin/main >/dev/null \
   && git diff --quiet origin/main -- index.html debug/test-live.js; then exit 0; fi

sig=$(git hash-object index.html debug/test-live.js 2>/dev/null | tr '\n' '-')
[ -f "$ok_stamp" ] && [ "$(cat "$ok_stamp")" = "$sig" ] && exit 0

if out=$(bash scripts/test.sh 2>&1); then
  echo "$sig" > "$ok_stamp"; rm -f "$tries"; exit 0
fi

# Do not loop forever in an unattended run: after 3 blocked attempts let the
# session end. CLAUDE.md and the build-next skill say what to do with a branch
# whose tests cannot be made to pass, and CI will still show the failure.
n=$(( $(cat "$tries" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$tries"
if [ "$n" -gt 3 ]; then rm -f "$tries"; exit 0; fi

{
  echo "npm test is failing (attempt $n of 3 before this check gives up). Fix the cause; do not weaken the checks."
  echo "$out" | grep -v '^PASS' | tail -25
} >&2
exit 2
