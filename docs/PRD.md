# Git Mirror PRD

Oct 14, 2026 · @Anantha T

## Summary

Git Mirror (working name) is a free, open-source command-line tool that opens a live, animated picture of any Git repository in the browser. You run `gitmirror` inside a repo, a local page opens, and every Git command you run in your own terminal shows up as a short animation with a plain-language explanation of what changed.

- **What it shows:** the working folder, the staging area, the commit graph with branch labels and HEAD, and what is on the remote as of the last fetch.
- **Who it is for:** developers learning Git, working developers who want to stay oriented during rebases and resets, and teachers or team leads demoing Git live.
- **What it never does:** write to the repository. It only watches. Commands are always run by the person, in their own terminal.
- **License and goal:** MIT, built in the open, with stars, contributors and reputation as the measure of success.

It turns the static walkthrough *Git in Motion* (an interactive, step-by-step illustration of the same commands, by the author) into a mirror of the person's real repo.

## Problem and goals

Git's state is invisible, so people memorize commands instead of understanding them. Rupal Singhal's [I Used Git Wrong for Years](https://medium.com/@rupalsinghal/i-used-git-wrong-for-years-634cb758ac9e) makes the point directly: most Git trouble comes from not knowing what state the repo is in. `git status` and `git log --graph` give text snapshots, but nothing shows how one command moved things from one state to the next.

**Goals**

1. Show the full state of a real repo at a glance: working folder, staging area, local history, remote-tracking branches.
2. Animate every change that happens to that state within 1 second of the command finishing, whatever tool caused it (terminal, IDE, GUI client).
3. Explain each change in plain words: what moved, what was rewritten, and how to undo it.
4. Be safe to run on any repo, including production codebases: strictly read-only, local-only.
5. Install and start in under a minute with one command on macOS, Linux and Windows.

**Non-goals for v1**

- Running Git commands from the UI (no stage, commit or undo buttons).
- Previewing a command before it runs (a possible later mode, see open questions).
- Hosting, accounts, sync or any cloud service.
- Replacing a Git GUI client or code review tool. File contents and diffs are shown only as far as they explain a change.
- A VS Code extension or desktop app. Both can wrap the same core later.

## Users and key scenarios

One product serves three users through two modes: **Learn** (default: slower animations, full explanations, undo hints) and **Focus** (compact view, short labels, no teaching text).

| User | What they need | Mode | Success looks like |
| --- | --- | --- | --- |
| Developer learning Git | See what each command really did | Learn | Can predict where changes go before running `reset --soft` vs `--hard` |
| Working developer | Stay oriented in long rebases, conflicts and resets | Focus | Never loses work; recovers with reflog without searching the web |
| Teacher or team lead | A clear picture to project during workshops and pairing | Learn, presenter view | Audience follows each step without reading terminal output |

**Key scenarios**

1. **Staging with intent.** A learner runs `git add -p`. Each accepted hunk slides from the working folder to the staging area; the declined hunk stays. Then `git commit` turns the staged pieces into a new commit node.
2. **Fetch, look, integrate.** A developer runs `git fetch`. New commits appear dashed on `origin/main` while `main` stays put. The panel suggests `git log HEAD..origin/main` and shows what a merge or rebase would integrate.
3. **Rebase in progress.** During `git rebase main`, the tool shows the old commits fading to dashed, each new copy appearing on the new base, and a banner "Rebase in progress: 1 of 3 replayed, conflict in api.ts" with the commands to continue or abort.
4. **Oops, reset --hard.** Commits vanish from the branch. The tool marks them "on no branch, recoverable" and shows the exact reflog entry and command to restore them.
5. **Bisect session.** As the user marks good and bad, commits turn green or red and the suspect range narrows until the first bad commit is highlighted.
6. **Live workshop.** A teacher opens presenter view on a projector: larger type, the last command spelled out at the top, a step history to replay.

## Product experience

The person keeps working exactly as before; the mirror sits in a browser tab beside the terminal and reacts.

**Start**

```
$ cd my-project
$ npx gitmirror
  Watching my-project (branch main) — read-only
  Open http://127.0.0.1:4711/?t=8f2c…
```

The browser opens automatically. Running it outside a repo prints a clear error and exits.

**The page** uses the same visual language as Git in Motion, in light mode only:

- **Status bar:** repo name, current branch or "detached HEAD at a1b2c3d", ahead/behind counts, and a banner for any operation in progress (rebase, merge, cherry-pick, bisect, revert).
- **Three areas:** Working folder, Staging area, and Remote ("on GitHub as of your last fetch, 3 minutes ago"). Files show as chips with a status tag (M, A, D, U, R, conflict).
- **History graph:** the last 50 commits by default (configurable), branches in lanes, labels for local branches, remote-tracking branches, tags, HEAD and stash.
- **Change card:** after each change, a card names what happened ("Reset main from E to B — 3 commits left the branch"), lists what moved, and gives the undo command when one exists.
- **Timeline:** every detected change in this session, newest first. Clicking an entry replays its animation.

**Animation rules** (keep it simple, as in Git in Motion):

- One motion per change: chips slide between areas, new commits fade in, branch labels slide to their new commit, commits that leave every branch turn dashed and stay visible as recoverable.
- 400–800 ms per step, no 3D, no looping effects. With reduced motion on, the page switches state with no movement.
- Several changes arriving together (for example a rebase of 10 commits) play as one grouped step with a count, not 10 separate animations.

**Explanations** come from a fixed, reviewed library of templates per change type, not from an AI model, so the same change always gets the same accurate words. Learn mode adds a "Why this matters" line and the safety note (for example "Rewrites history: avoid on commits others have pulled").

## Functional requirements

P0 is the v1 scope: watch a real repo, explain the ten commands from the article plus everyday ones, and never lose sight of recoverable work.

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-01 | `gitmirror` run in a repo or any subfolder finds the repo root, starts a local server and opens the browser | P0 · v1 |
| FR-02 | Read the full state: working tree status, index, HEAD, local and remote-tracking branches, tags, stash, last N commits | P0 · v1 |
| FR-03 | Detect changes from any source (terminal, IDE, GUI client) and update the page within 1 s; merge bursts into one change | P0 · v1 |
| FR-04 | Recognise core changes: stage, unstage, commit, amend, switch or checkout, branch create, merge, fast-forward, fetch, pull, push, reset (soft, mixed, hard), revert, rebase including interactive | P0 · v1 |
| FR-05 | Recognise more changes: cherry-pick, stash push and pop, bisect, tag, branch rename and delete, restore | P1 · next |
| FR-06 | Animate each change by the animation rules, grouping multi-commit changes into one step | P0 · v1 |
| FR-07 | Show a change card with a plain explanation, what moved, and the undo command when one exists | P0 · v1 |
| FR-08 | Show a banner for an operation in progress (rebase, merge, cherry-pick, revert, bisect) with conflicted files and the continue or abort command | P0 · v1 |
| FR-09 | Keep commits that left every branch visible as dashed and recoverable, with their reflog entry and restore command | P0 · v1 |
| FR-10 | Stay fast on large repos: window the graph, collapse long straight runs, load older history on scroll | P0 · v1 |
| FR-11 | Session timeline of every change, newest first, with replay | P1 · next |
| FR-12 | Learn and Focus modes, switchable at any time | P1 · next |
| FR-13 | Presenter view: larger type, the last change spelled out at the top | P1 · next |
| FR-14 | Optional shell integration (zsh, bash, fish, PowerShell) to show the exact command typed; off by default | P1 · next |
| FR-15 | Detect and label worktrees, submodules, shallow and sparse clones instead of showing wrong data | P1 · next |
| FR-16 | Settings by flag or config file: port, history depth, ignored paths, default mode | P1 · next |
| FR-17 | Export a session as a self-contained HTML replay for teaching or bug reports | P2 · later |
| FR-18 | Preview mode: type a command and see an animated dry run before running it | P2 · later |

## Architecture and technical approach

One Node.js CLI reads the repo with the person's own `git` binary and streams each change to a page it serves on localhost.

```
person's terminal / IDE / GUI ──writes──▶ .git + working tree
                                              │ file events
                                              ▼
            watcher ─▶ snapshot reader (read-only git) ─▶ change namer + explanation library
                                                              │ WebSocket, 127.0.0.1 only
                                                              ▼
                                                      browser page (animate, explain)
```

Every arrow runs one way: nothing in Git Mirror writes back to the repository.

**Stack (proposed)**

| Part | Choice | Why |
| --- | --- | --- |
| Language | TypeScript on Node.js 20+ | `npx gitmirror` works with no install; one language for CLI and page; easy for contributors |
| Git access | The installed `git` binary, machine-readable output (`status --porcelain=v2 -z`, `for-each-ref --format`, `log --format`) | Matches the person's Git version and config; no reimplementation of Git |
| File watching | chokidar on `.git/HEAD`, `refs/`, `packed-refs`, `index`, `logs/`, `FETCH_HEAD` and the working tree minus ignored paths | Catches changes from any tool, not only the terminal |
| Server | Node `http` plus the `ws` WebSocket library | Small, no framework |
| Page | Preact or Svelte with SVG, built by Vite and shipped inside the npm package | Small bundle, crisp graph, works offline |
| Distribution | npm first, then Homebrew and Scoop | Covers macOS, Linux and Windows |

**How a change is named**

1. A file event arrives. Wait 150 ms for the burst to settle, then take a new snapshot.
2. Compare it with the previous snapshot: index entries, working-tree status, branch and tag positions, new commits, remote-tracking branches, stash.
3. Name the change from evidence Git already records:
   - Reflog messages on HEAD and branches (`commit:`, `commit (amend):`, `reset: moving to`, `rebase (start)`, `checkout: moving from`, `merge`, `pull`, `cherry-pick`).
   - State files for operations in progress: `MERGE_HEAD`, `rebase-merge/`, `rebase-apply/`, `CHERRY_PICK_HEAD`, `REVERT_HEAD`, `BISECT_LOG`.
   - Remote-tracking branches that moved plus a new `FETCH_HEAD` mean fetch; a remote-tracking branch that caught up with a local one without new commits means push.
4. If the evidence does not match a known pattern, show a neutral description ("main moved from c3a8f10 to 7c1e2a4") rather than a guess.
5. Turn the diff into animation steps and attach the explanation template for that change kind.

**Core data model**

- `Snapshot`: head (branch or detached commit), branches, remote branches, tags, stash, commit window, index entries, working-tree entries, operation in progress.
- `Change`: kind, evidence used, before and after snapshot ids, animation steps, explanation, undo command.

**Testing**

- Scenario fixtures: shell scripts that build a repo and run real Git commands; each expects a list of named changes. One fixture per command in FR-04 and FR-05.
- CI matrix: macOS, Linux and Windows, each with an older and a current Git release.
- The read-only check from the safety section runs on every fixture.

## Safety, privacy, performance and accessibility

Read-only is the product's core promise, so it is enforced in code and tested, not just documented.

**Read-only guarantee**

- Git is called only through a fixed allowlist of read commands (`status`, `for-each-ref`, `log`, `rev-parse`, `reflog`, `cat-file`, `diff --stat`, `ls-files`, `stash list`). Any other subcommand is a bug and fails the build.
- Every call runs with `GIT_OPTIONAL_LOCKS=0`, so `git status` never takes the index lock or refreshes the index, and the tool cannot block the person's own commands.
- No hooks, filters or aliases are triggered by the tool's own calls; no fetch is ever run on the person's behalf.
- A CI test runs the full scenario suite and asserts the `.git` folder is byte-identical except for changes made by the scripted user commands.

**Privacy and local-only**

- The server binds to 127.0.0.1 only. The URL carries a random per-session token; requests without it are refused, which blocks other local pages from reading the repo.
- No telemetry, no network calls, no accounts. Fonts and scripts ship inside the package.
- File contents are not shown by default; chips show names, status and line counts. Diff snippets are opt-in per session.

**Performance targets**

| Measure | Target |
| --- | --- |
| Change visible after command ends | ≤ 1 s on repos up to 100k files |
| Initial snapshot | ≤ 2 s on repos up to 100k commits |
| Idle CPU | ≈ 0% (event-driven, no polling while idle) |
| Memory | ≤ 150 MB for the CLI process |
| Graph rendering | 60 fps for up to 200 visible commits |

**Accessibility and design**

- Light mode only, with a calm, eye-friendly palette. Lanes and states never rely on colour alone: dashed outlines, ✓ and ✗ marks, and text labels carry the meaning.
- `prefers-reduced-motion` is honoured. Full keyboard control. A text change log is announced to screen readers through a live region.
- Meets WCAG 2.2 AA contrast; touch targets at least 24 px for tablet use in workshops.

## Success metrics, milestones, risks and open questions

v1 succeeds if people trust what it shows: every P0 change named correctly, and adoption that proves the idea in the open.

| Metric | Target, 6 months after launch |
| --- | --- |
| P0 changes named correctly on the fixture suite | 100% |
| Changes named correctly on a corpus of 20 real public repos | ≥ 95%, the rest shown as neutral descriptions |
| GitHub stars | 1,000 |
| npm weekly downloads | 500 |
| Contributors with a merged pull request (besides the author) | 10 |
| Learning check: testers who predict `reset --soft`, `--mixed` and `--hard` outcomes after 15 minutes | 4 of 5 |

**Milestones**

*(The roadmap diagram from the original document is not included in this copy: four phases separated by three gates, proposed for a solo side project.)*

Each gate must pass before the next phase starts; durations assume part-time solo work and can stretch without changing the order.

**Risks**

| Risk | Effect | Mitigation |
| --- | --- | --- |
| A change is named wrongly | People stop trusting the picture | Name changes only from recorded evidence; fall back to a neutral description; show the evidence on hover; optional shell hook for the exact command |
| The tool's reads interfere with the person's Git | Lock errors or slower commands | `GIT_OPTIONAL_LOCKS=0`, read allowlist, read-only CI check |
| Very large repos and monorepos | Slow or laggy page | Graph windowing, ignore lists, use Git's file system monitor when the repo enables it |
| File watching differs across macOS, Windows, WSL and network drives | Missed changes | Detect unreliable watching and fall back to a light poll every 2 s |
| Overlap with existing Git visualizers | Low adoption | Lead with what is different: a live mirror of the person's own repo with explanations; check the landscape before launch (open question) |
| One maintainer | Slow fixes, stalled project | Small core, explanation templates as easy first contributions, clear contributing guide |

**Open questions**

- [ ] Final name: is `gitmirror` free on npm, Homebrew and GitHub?
- [ ] Minimum supported Git version for the read commands used.
- [ ] Preact or Svelte for the page.
- [ ] Should diff snippets stay off by default, or be on in Learn mode?
- [ ] When to build preview mode (FR-18) on the same engine.
- [ ] Landscape check: how Learn Git Branching, git-sim and the graph views in GUI clients overlap with a live mirror.

## Sources

- [I Used Git Wrong for Years](https://medium.com/@rupalsinghal/i-used-git-wrong-for-years-634cb758ac9e), Rupal Singhal, Sep 2026
- *Git in Motion*, the author's static walkthrough this product builds on (not published)
