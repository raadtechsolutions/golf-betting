---
name: build-next
description: Build the next ready GitHub issue for the golf betting app end to end - pick it, implement it on a branch, test it, have it independently reviewed, and open a draft pull request for Rod. Use for unattended scheduled runs and when asked to "build the next issue".
---

# Build the next ready issue

Nobody is watching this run, so you cannot ask questions. When something is unclear,
follow "When to stop and ask" in `CLAUDE.md` rather than guessing.

Build **one** issue per run. Stop after its pull request is open.

## 1. Check there is room for new work

List open pull requests whose branch starts with `claude/`. If two or more are
waiting for Rod, do not start anything new: report that the queue is full and stop.
More unreviewed work does not help him.

If an open `claude/` pull request has review comments from Rod that are not yet
addressed, handle those first, on that PR's branch, instead of picking a new issue:
make the changes, run the tests, push, reply to each comment, and stop.

## 2. Pick the issue

List open issues labelled `ready`. Skip any that also carry `needs-rod` or
`in-progress`. Take the one with the lowest issue number. If there are none, report
"nothing ready" and stop without changing anything.

Read the whole issue and its comments. If it has no acceptance criteria, or the
criteria contradict each other or `CLAUDE.md`, add the `needs-rod` label, comment
with the specific question, and stop.

Otherwise add the `in-progress` label and comment "Started by the nightly build."

## 3. Build

1. Start from an up-to-date `main` on a new branch named `claude/issue-<number>-<short-slug>`.
2. Run `npm test` before touching anything. If it fails on `main`, stop: open an
   issue titled "Tests failing on main" with the output, and do not build on a broken base.
3. For a bug: first add a check to `debug/test-live.js` that fails because of the bug.
4. Make the smallest change that meets the acceptance criteria. Follow the
   conventions and invariants in `CLAUDE.md`. Do not tidy unrelated code.
5. Add or update checks so every acceptance criterion is covered.
6. Run `npm test` until it ends with `ALL PASSED`.
7. For a user-visible change, bump the version and version history as `CLAUDE.md` describes.
8. Commit using the commit message convention in `CLAUDE.md`.

## 4. Independent review

Ask the `reviewer` subagent to review the branch against the issue. Fix every
blocking finding, re-run the tests, and ask for a second review. If blocking
findings remain after the second review, do not keep looping: carry on to step 5
and list them plainly in the pull request.

## 5. Hand over to Rod

Push the branch and open a **draft** pull request against `main`:

- Title: the commit message.
- Body: `Closes #<number>`, then four short sections:
  **What changed**, **How it was tested** (include the last line of `npm test`),
  **Reviewer verdict** (the reviewer's report, including anything not verified),
  **Check by hand** (what Rod should try on his phone before merging; write "nothing" if so).

Remove `in-progress` from the issue and comment with a link to the pull request.

Never merge, never push to `main`, never close an issue yourself.

## 6. If you could not finish

If the tests cannot be made to pass, or the task turns out to be larger or riskier
than the issue describes: do not open a pull request with failing tests as if it
were ready. Push the branch as it stands, remove `in-progress`, add `needs-rod`,
and comment on the issue with what you tried, what failed, and the decision you
need from Rod.

## Final message

End the run with three lines: which issue, what happened (PR opened / blocked /
nothing ready / queue full), and the link.
