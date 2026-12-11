#!/usr/bin/env node
// PreToolUse hook for Bash. Blocks the few commands that would bypass Rod's review:
// pushing to main, force-pushing, and merging pull requests.
// It is a guard rail against mistakes, not a security boundary. The real boundary
// is the branch protection rule on main (see docs/automation.md).
const { execSync } = require('child_process');
let raw = '';
process.stdin.on('data', d => (raw += d));
process.stdin.on('end', () => {
  let cmd = '';
  try { cmd = (JSON.parse(raw).tool_input || {}).command || ''; }
  catch (e) { process.stderr.write("Blocked: could not read the hook input."); process.exit(2); }
  const reason = check(cmd);
  if (reason) { process.stderr.write('Blocked by .claude/hooks/guard-bash.js: ' + reason); process.exit(2); }
  process.exit(0);
});

function check(cmd) {
  // look at each command in a chain separately (&&, ||, ;, |, newlines)
  for (const part of cmd.split(/&&|\|\||[;|\n]/)) {
    const t = part.trim().split(/\s+/).filter(Boolean);
    const gi = t.indexOf('git');
    // the git subcommand is the first word after `git` that is not an option
    // (-c and -C take a value), so "push" inside a commit message is not a push
    let si = gi + 1;
    while (gi !== -1 && si < t.length && t[si].startsWith('-')) si += (t[si] === '-c' || t[si] === '-C') ? 2 : 1;
    if (gi !== -1 && t[si] === 'push') {
      const args = t.slice(si + 1);
      if (args.some(a => a === '--force' || a === '-f' || /^-[a-zA-Z]*f[a-zA-Z]*$/.test(a)))
        return 'force-push is not allowed. Use --force-with-lease on your own claude/ branch if you must.';
      const refs = args.filter(a => !a.startsWith('-'));
      const protectedRef = r => /^(\+?[^:]*:)?(refs\/heads\/)?(main|master)$/.test(r);
      if (refs.slice(1).some(protectedRef) || args.includes('--all') || args.includes('--mirror'))
        return 'never push to main. Push a claude/ branch and open a draft pull request.';
      if (refs.length <= 1) { // no branch named: git pushes the current one
        let cur = '';
        try { cur = execSync('git rev-parse --abbrev-ref HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch (e) {}
        if (cur === 'main' || cur === 'master')
          return 'you are on ' + cur + '. Create a claude/ branch first; never push to main.';
      }
    }
    const hi = t.indexOf('gh');
    if (hi !== -1 && t[hi + 1] === 'pr' && t[hi + 2] === 'merge')
      return 'only Rod merges pull requests.';
    if (hi !== -1 && t[hi + 1] === 'api' && t.some(a => /\/pulls\/\d+\/(merge|ccr\/auto_merge)/.test(a)))
      return 'only Rod merges pull requests.';
  }
  return null;
}
