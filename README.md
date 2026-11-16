# Git Mirror

[![CI](https://github.com/atipparaju/git_mirror/actions/workflows/ci.yml/badge.svg)](https://github.com/atipparaju/git_mirror/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-202020.svg)](LICENSE)
![Node.js 20+](https://img.shields.io/badge/node-%E2%89%A520-202020.svg)
![Status: early](https://img.shields.io/badge/status-early%20(0.1)-f0fb29.svg)

**A live, animated picture of your Git repository, in the browser, explained in plain words.**

Run `gitmirror` inside a repo. A local page opens. Keep using Git in your own terminal, IDE or GUI client — every change shows up as a short animation with a card that says what moved, why it matters, and how to undo it.

![Git Mirror after git fetch: two new commits on origin/main, shown dashed, with the commands to look before integrating](docs/screenshot-fetch.png)

```
$ cd my-project
$ npx gitmirror
  Watching my-project (branch main) — read-only
  Open http://127.0.0.1:4711/?t=8f2c…
```

## What you see

- **Status bar** — repo, current branch or *detached HEAD at a1b2c3d*, ahead/behind, and a banner for any rebase, merge, cherry-pick, revert or bisect in progress, with the continue and abort commands.
- **Three areas** — *Working folder*, *Staging area*, and *Remote* (“as of your last fetch, 3 minutes ago”). Files are chips with a status tag and line counts.
- **History graph** — branches in lanes, labels for local branches, remote-tracking branches, tags and HEAD. Commits only the remote has are dashed. Long straight runs collapse; older history loads as you scroll.
- **Change card** — “Reset main from e4f5a6b to b2c3d4e — 3 commits left the branch”, what moved, the undo command, and in Learn mode a *Why this matters* line and a safety note.
- **Recoverable work** — commits that leave every branch (after `reset --hard`, `commit --amend`, a rebase or a deleted branch) stay visible as dashed ghosts with their reflog entry and a one-click restore command.
- **Timeline** — every change this session, newest first. Click one to replay it.
- **History replay** — press **▶ Replay history** (or <kbd>H</kbd>) to watch the current branch grow one commit at a time: each step shows the message, author, date and the files it touched with +/− line counts. By default it plays the branch's own work since it split from `main`; switch to *Full history* for everything (the latest 300 commits). Play/pause, step, scrub, 0.5×–4× speed, and an optional *auto-replay when I switch branches*.
- **Learn / Focus** modes and a **Presenter** view with large type and the last change spelled out, for workshops.

![History replay of a feature branch: commit 2 of 2, the files it added, and the graph growing from where it split from main](docs/screenshot-history.png)

![After git reset --hard: two commits left the branch and are shown dashed with their reflog entries and restore commands](docs/screenshot-reset.png)

## What it recognises

| Command | Named as |
| --- | --- |
| edit, `git add`, `git add -p`, `git restore --staged`, `git restore` | edit · stage · unstage · discard |
| `git commit`, `--amend`, first commit | commit · amend · first commit |
| `git switch`, `checkout`, `switch -c`, detached HEAD | switch / created branch and switched |
| `git branch`, `-m`, `-d` | branch created · renamed · deleted |
| `git merge` (fast-forward, merge commit, conflict, `--abort`) | fast-forward · merge · merge conflict · aborted |
| `git fetch`, `git pull` (merge, `--ff-only`, `--rebase`), `git push` | fetch · pull · push |
| `git reset --soft / --mixed / --hard` | reset, with the mode it looks like |
| `git revert`, `git cherry-pick` | revert · cherry-pick |
| `git rebase`, `rebase -i`, conflicts, `--continue`, `--abort` | rebase (grouped into one step), progress, aborted |
| `git stash`, `stash pop`, `stash drop` | stash · pop · drop |
| `git tag`, `tag -d` | tag created · deleted |
| `git bisect start / good / bad / reset` | bisect, with ✓ and ✗ on commits and the first bad commit |

Anything else (for example `git update-ref`) gets a neutral description — *“main moved from c3a8f10 to 7c1e2a4”* — never a guess. Changes are named only from evidence Git records: reflog messages, operation state files (`MERGE_HEAD`, `rebase-merge/`, `BISECT_LOG`…), `FETCH_HEAD` and the stash. Open **How Git Mirror knows** on any card to see the evidence.

## Safe on any repository

Read-only is enforced in code and tested, not just promised:

- Git runs only through [`src/git.ts`](src/git.ts), with a fixed allowlist of read commands (`status`, `for-each-ref`, `log`, `rev-parse`, `reflog show`, `cat-file`, `diff --numstat`, `ls-files`, `stash list`). Anything else throws.
- Every call sets `GIT_OPTIONAL_LOCKS=0`, so `git status` never takes the index lock or rewrites the index — it can't block your own commands.
- Config that could run programs during a read (external diff, textconv, signature checks, pagers) is switched off per call. It never fetches for you.
- A test runs Git Mirror against repositories mid-merge, mid-rebase, with a stash and a stale index, and asserts `.git` is **byte-identical** afterwards.

**Local only.** The server binds to `127.0.0.1`. The URL carries a random per-session token (moved to an HttpOnly cookie after the first load); requests without it, with a foreign `Host` header (DNS rebinding) or a foreign WebSocket `Origin` are refused. No telemetry, no network calls, no accounts — fonts and scripts ship inside the package. File contents are never shown, only names, status and line counts.

## Install and run

Requires Node.js 20+ and Git (2.23+ tested). Works on macOS, Linux and Windows.

Git Mirror is not on npm yet. Until it is, install it from source:

```sh
git clone https://github.com/atipparaju/git_mirror.git
cd git_mirror
npm install && npm run build
npm link                 # makes the `gitmirror` command available everywhere

cd ~/my-project
gitmirror                # in any repo or subfolder
```

Once it is published, `npx gitmirror` will work with no install.

| Option | |
| --- | --- |
| `-p, --port <n>` | Port (default 4711; the next free port is used if taken) |
| `-d, --depth <n>` | Commits to show before “load more” (default 50) |
| `--focus` | Start in Focus mode |
| `--presenter` | Start in presenter view |
| `--no-open` | Don't open the browser |
| `--poll` | Poll every 2 s instead of watching files (network drives, some WSL setups) |
| `--ignore <glob>` | Extra paths not to watch (repeatable) |
| `-C <path>` | Run as if started in `<path>` |

The same settings can live in `.gitmirrorrc.json` in the repo or your home folder, e.g. `{ "port": 5000, "depth": 100, "mode": "focus" }`. Flags win.

Keys on the page: <kbd>L</kbd> Learn/Focus · <kbd>P</kbd> presenter · <kbd>H</kbd> history replay (then <kbd>Space</kbd> play/pause, <kbd>←</kbd> <kbd>→</kbd> step, <kbd>Home</kbd> <kbd>End</kbd>, <kbd>+</kbd> <kbd>−</kbd> speed) · <kbd>Esc</kbd> back to live.

## How it works

```
your terminal / IDE / GUI ──writes──▶ .git + working tree
                                          │  file events (chokidar), 150 ms settle
                                          ▼
                     read-only git calls ─▶ Snapshot ─▶ compare with previous + reflog evidence
                                                          │
                                                          ▼
                                       Change { kind, moves, explanation, undo }
                                                          │  WebSocket, 127.0.0.1 only
                                                          ▼
                                              page: animate + explain
```

Every arrow runs one way; nothing writes back to the repository. If file watching fails (for example inotify limits), it falls back to a light 2-second poll.

| Path | What it does |
| --- | --- |
| `src/git.ts` | The only place git runs; allowlist and safe environment |
| `src/snapshot.ts` | Reads a full Snapshot: HEAD, refs, stash, commits, status, operation in progress |
| `src/reflog.ts` | Reads only the reflog lines appended since the last snapshot |
| `src/detect.ts` | Compares snapshots and names the change from recorded evidence |
| `src/explain/templates.ts` | The reviewed explanation library, one template per change kind |
| `src/session.ts` | Session state: recoverable commits, timeline, replay |
| `src/history.ts` | A branch's commits and the files each touched, for the history replay |
| `src/watcher.ts`, `src/server.ts`, `src/cli.ts` | File watching, local server, command line |
| `src/shared/layout.ts` | Graph lanes and collapsing of long straight runs |
| `web/` | The page (Preact + SVG, built by Vite, shipped inside the package) |

## Development

```sh
npm install
npm run build        # CLI (tsc) + page (vite) into dist/
npm test             # unit, scenario, read-only, server and watcher tests
node dist/cli.js -C /path/to/some/repo
node scripts/demo.mjs shots/   # drive a demo repo in headless Chromium, save screenshots
```

The scenario tests in [`test/scenarios.test.ts`](test/scenarios.test.ts) build throwaway repositories, run real Git commands and assert the named change — one scenario per supported command. CI runs them on Linux, macOS and Windows, with an older and a current Git.

See [CONTRIBUTING.md](CONTRIBUTING.md). Improving an explanation in `src/explain/templates.ts` is a great first pull request.

## Roadmap

From the [product requirements](docs/PRD.md):

- **Next:** optional shell integration to show the exact command typed (zsh, bash, fish, PowerShell); fuller labelling of submodules and sparse checkouts; Homebrew and Scoop packages.
- **Later:** export a session as a self-contained HTML replay; preview mode — type a command and see an animated dry run before running it.

## Security and conduct

Git Mirror is read-only and local-only by design; if you find a way to break that, please report it privately — see [SECURITY.md](SECURITY.md). Everyone taking part in the project is expected to follow the [code of conduct](CODE_OF_CONDUCT.md). Changes are listed in [CHANGELOG.md](CHANGELOG.md).

## License

MIT. Inspired by Rupal Singhal's [I Used Git Wrong for Years](https://medium.com/@rupalsinghal/i-used-git-wrong-for-years-634cb758ac9e).
