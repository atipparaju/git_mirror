# History replay — decisions (2026-10-16)

Feature: replay a branch's commit history, commit by commit, in the history graph.
Built on the `retro-theme` branch.

## Questions and answers

| # | Question | Options offered | Answer |
|---|---|---|---|
| 1 | When should the history replay start? | Button + optional auto · Automatically on every switch · Button only | **Button + optional auto** — a "Replay history" button, plus an off-by-default setting that replays on every branch switch |
| 2 | Which commits should a branch's replay cover? | Branch's own work, option for all · Always full history · Only the branch's own work | **Branch's own work, with a Full history toggle** |
| 3 | What should each step show besides the commit appearing? | Message + files changed · Message only · Message + files + diff snippets | **Message + files changed** — author, date, files with +/− counts; no file contents |
| 4 | Which playback controls? | Full player · Basic · Step-by-step only | **Full player** — play/pause, step, scrubber, 0.5×–4× speed, keyboard shortcuts |
| — | Anything to add before building? | — | No |

## How the answers were implemented

- **Trigger:** `▶ Replay history` in the status bar or the <kbd>H</kbd> key; "Auto-replay when I switch branches" checkbox in the player, remembered per browser, off by default.
- **Scope:** "This branch" = commits in `branch --not <main branch>`, starting from a "split from main" marker. The main branch is detected from `origin/HEAD`, else `main`, `master`, `trunk`, `develop`. Replaying the main branch itself, or when no main branch exists, shows its full history with a note. "Full history" = all commits up to the branch tip. Both are capped at the latest 300 commits, and the player says when it is capped.
- **Each step:** commit message, short id, author, date, and up to 30 file chips (added / modified / deleted / type changed, +/− lines). Merge commits are labelled, not diffed. No file contents are shown.
- **Controls:** ⏮ ◀ ▶/❚❚ ▶| ⏭, scrubber, position counter, speed 0.5× / 1× / 2× / 4×; keys Space, ←, →, Home, End, +, −, Esc.
- **Safety:** read-only like the rest of the app (`git log` and `git rev-parse` only); branch names from the page are only accepted if they match an existing local branch, and are passed as `refs/heads/<name>`. A test asserts `.git` stays byte-identical.
