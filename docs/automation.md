# How this repo builds itself

Rod writes down what he wants as a GitHub issue. Claude builds it overnight on a
branch, tests it, has a second agent review it, and opens a draft pull request.
Rod reads the pull request, tries it on his phone if needed, and merges. Nothing
reaches `main` (and so the live app) without that merge.

```
 Rod writes an issue ──► adds label "ready"
                              │
              nightly scheduled task (Claude, in the cloud)
                              │
        picks lowest-numbered ready issue ──► branch claude/issue-N-…
                              │
        builds ► npm test ► reviewer subagent ► fixes ► npm test
                              │
                 draft pull request + CI test run
                              │
              Rod reviews ──► merges ──► live on GitHub Pages
```

## The pieces

| Piece | File | Job |
| --- | --- | --- |
| Project memory | `CLAUDE.md` | Rules of the games, invariants, conventions, definition of done. Every Claude session in this repo reads it first. |
| Build procedure | `.claude/skills/build-next/SKILL.md` | The exact steps of one unattended run. |
| Reviewer | `.claude/agents/reviewer.md` | A second agent with a fresh context and read-only tools that looks for what is wrong with the change. |
| Push guard | `.claude/hooks/guard-bash.js` | Blocks pushing to `main`, force-pushing and merging from inside a Claude session. |
| Test gate | `.claude/hooks/tests-before-stop.sh` | Sends Claude back to work if it tries to finish while `npm test` fails. |
| CI | `.github/workflows/test.yml` | Runs the same tests on every pull request, independent of Claude. |
| Issue forms | `.github/ISSUE_TEMPLATE/` | Make sure every issue has acceptance criteria. |

## Labels

| Label | Who sets it | Meaning |
| --- | --- | --- |
| `ready` | Rod | Fully specified; Claude may build it. Nothing is built without this label. |
| `in-progress` | Claude | A run is working on it right now. |
| `needs-rod` | Claude | Claude stopped and left a question in the comments. Answer it, then remove this label. |

## Writing an issue Claude can build

Claude cannot ask questions during a run, so the issue has to carry the answers.

- Say what should change in plain words, and why.
- Give acceptance criteria as checkable statements. Where money is involved, give
  a worked example with real handicaps, scores and dollar amounts.
- Keep each issue small enough to review in a few minutes. Split big ideas.
- Say what is out of scope.

## The scheduled task

One task, run nightly. Its prompt is deliberately short because the procedure
lives in this repo, where changes to it go through a pull request like any other change.

> You are working in the repository raadtechsolutions/golf-betting. Read CLAUDE.md,
> then follow the build-next skill in .claude/skills/build-next/SKILL.md exactly as
> written. Build at most one issue. Never merge a pull request and never push to
> main. Finish with the three-line summary the skill asks for.

Settings: repository `raadtechsolutions/golf-betting`, default cloud environment
(its network access already covers npm and GitHub), no connectors needed.

Optional later: a second task with a GitHub trigger on "pull request opened" that
runs the `reviewer` agent and posts its report as a comment. The build run already
includes that review, so add this only if you start opening pull requests by hand.

## Day-to-day

- **Queue work:** open an issue from a template, add `ready`.
- **Ask for changes:** comment on the pull request. The next run addresses review
  comments before starting anything new.
- **Pause everything:** turn the scheduled task off, or remove the `ready` labels.
- **Run it now:** use "Run now" on the task.
- **Change how Claude works:** edit `CLAUDE.md` or the skill in a pull request.
  If Claude repeats a mistake, add the rule to `CLAUDE.md` rather than re-explaining it.

## Limits built in

- One issue per run, and no new work while two Claude pull requests are waiting.
- Claude stops and asks (`needs-rod`) when criteria are missing, when the money
  maths would change in a way the issue does not spell out, or when stored data
  would need migrating.
- Existing test checks are never deleted or loosened to get a passing run.
- Runs count against the Claude plan's usage like any other session.

## One-time setup on GitHub (Rod)

1. Give Claude access to this repository (install or reconnect the Claude GitHub App).
2. Protect `main`: Settings → Rules → new ruleset for `main` that requires a pull
   request and the `test` status check to pass before merging. The push guard in this
   repo catches mistakes; this rule is what actually enforces it.
3. Create the three labels above (Claude can do this once it has access).
