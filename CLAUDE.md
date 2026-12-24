# Golf Betting

A phone-first web app that scores a golf group's side bets (Robin, Medal, Closest
to the pin) and works out who owes whom. Rod and his golf group use it on the
course, so a wrong number means real money changes hands incorrectly.

## How this project is built

This repo is set up so Claude does the building and Rod approves the result.

- Work comes from GitHub issues labelled `ready`. One issue = one branch = one pull request.
- Claude never pushes to `main` and never merges. Rod reviews and merges every PR.
- GitHub Pages is enabled on this repo, so treat `main` as production: a merge is a release.
- The step-by-step procedure for an unattended run is the `build-next` skill
  (`.claude/skills/build-next/SKILL.md`). The runbook for humans is `docs/automation.md`.

## Layout

| Path | What it is |
| --- | --- |
| `index.html` | The whole app: markup, CSS and JavaScript in one file. No build step, no framework. |
| `debug/test-live.js` | Headless Playwright test suite. This is the definition of "still works". |
| `debug/import-check.js` | Manual helper for checking Grint screenshot imports. Has machine-specific paths; not part of the test run. |
| `debug/card-rodrigo-israel.png` | Sample Grint scorecard screenshot for import work. |
| `scripts/test.sh` | Test runner used by `npm test`, the Stop hook and CI. |

Sections inside the `<script>` of `index.html`, in order, each under a banner comment:
`ENGINE` (pure scoring maths) → `APP STATE` → `RENDER` → `MUTATIONS` →
`LIVE ROUND` → `VOICE` (spoken scores: pure parser, then the microphone button and
confirm panel) → `GRINT IMPORT` (OCR with tesseract.js from a CDN) → `SAVED ROUNDS`.

## Commands

```bash
npm ci        # once: installs Playwright (test tooling only)
npm test      # runs the suite; prints PASS/FAIL lines and "ALL PASSED" at the end
```

If no Chromium is found, run `npx playwright install chromium` or set `PW_CHROME`
to a Chromium binary.

## Rules of the games (what the engine must keep doing)

- **Dots** are handicap strokes on a hole. They are played off the lowest handicap
  in the group: expected dots for the round = handicap − lowest handicap. The low
  player gets none, and the app warns when anyone has more than expected.
- **Robin**: pairs against pairs, rotating partners every six holes
  (1&2 v 3&4 → 1&3 v 2&4 → 1&4 v 2&3). On each hole the enabled variables
  (fairways, greens, low ball, combined score, putts) are compared pair against
  pair; ties push. Only the difference in variables won scores, as plus points
  for one pair and minus for the other. Low ball and combined use strokes minus
  dots. Fairways do not count on par 3s. Money = points × $ per point.
- **Medal**: each player puts the bet into a pool; ranking is gross strokes minus
  handicap, lowest wins; the pool pays by the split (60/40 up to 8 players,
  60/30/10 for 9 or more); tied places share the tied positions' money.
- **Closest to the pin**: one winner per par 3 (or nobody). Pool paid by number of
  par 3s won, using the same splits. If nobody wins a par 3, every player's bet is
  returned.
- **Settlement**: totals are netted into the fewest transfers ("who owes what").

## Invariants — never break these

1. **Zero-sum.** Across all players the totals add to $0.00 for every game and overall.
2. **Live = final.** Totals shown during a live round through hole 18 equal the
   totals after finishing, and survive a page reload.
3. **Saved data stays readable.** Rounds are stored in the phone's `localStorage`
   under `gbRounds` (archive), `gbLive` (round in progress) and `gbTab`. People
   have real rounds saved. Never rename these keys or change a stored shape
   without a migration that keeps old rounds loading.
4. **Missing data is never guessed.** When a variable cannot be scored (for
   example an unread stat on an imported card) it is skipped and flagged loudly
   in the results, not silently filled in.
5. **Single file, no dependencies.** The app must keep working when `index.html`
   is opened by itself. Do not add a build step, a framework, or runtime
   libraries. The one external load is tesseract.js for screenshot import.
6. **Phone first.** No horizontal overflow at 390px wide; one tap must be enough
   to move between fields.

## Conventions

- Keep the existing code style: compact vanilla JavaScript, functions grouped under
  the section banners, comments that explain *why* a rule exists.
- `ENGINE` functions stay pure (no DOM, no `state` access) so they can be tested directly.
- Every user-visible change bumps the version. Update the bold `vX.Y` line in the
  footer of `index.html` with a one-sentence plain-language description, and move
  the previous line to the top of "Version history" just below it.
- Commit messages follow the existing pattern: `v17.3: short description`.
  Changes that do not touch the app (tests, docs, tooling) use a plain prefix
  such as `tests:` or `docs:` and do not bump the version.
- Every behaviour change adds or updates checks in `debug/test-live.js`.
  A bug fix starts with a check that fails before the fix.

## Definition of done

A change is done only when all of these are true:

- [ ] Every acceptance criterion in the issue is met, and each one is covered by a check in the test suite or explained in the PR as checked another way.
- [ ] `npm test` ends with `ALL PASSED`.
- [ ] The invariants above still hold.
- [ ] Version and version history are updated (user-visible changes only).
- [ ] The `reviewer` subagent has reviewed the diff and its blocking findings are fixed.
- [ ] A draft PR is open that links the issue and says what changed, how it was tested, and anything Rod should look at by hand on his phone.

## When to stop and ask instead of building

Label the issue `needs-rod`, comment with the specific question, and stop when:

- the issue has no acceptance criteria, or they contradict each other;
- the change would alter how money is calculated in a way the issue does not spell out;
- the change needs a stored-data migration;
- the tests cannot be made to pass without weakening or deleting an existing check.

Never delete or loosen an existing check to get a green run.
