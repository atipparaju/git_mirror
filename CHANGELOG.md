# Changelog

All notable changes to Git Mirror are listed here. The project follows [Semantic Versioning](https://semver.org/); while it is below 1.0, minor versions may change behaviour.

## Unreleased

### Added
- **History replay**: press **▶ Replay history** (or <kbd>H</kbd>) to watch the current branch grow one commit at a time, with each commit's message, author, date and files changed (+/− lines). Plays the branch's own work since it split from the main branch, or the full history (latest 300 commits). Play/pause, step, scrubber, 0.5×–4× speed, keyboard shortcuts, and an optional auto-replay when switching branches.
- Retro digital theme: pixel wordmark, ink-bordered panels, IBM Plex Sans and Mono, a yellow accent, square commit nodes and right-angle graph edges. Light mode only; text meets WCAG AA contrast.
- `SECURITY.md`, `CODE_OF_CONDUCT.md`, issue and pull request templates, Dependabot configuration.

### Security
- Updated `ws` to 8.22.1 (GHSA-96hv-2xvq-fx4p, memory exhaustion; GHSA-58qx-3vcg-4xpx, uninitialised memory disclosure). `ws` runs the local WebSocket server, so this affects every user.
- Updated development tools: `vite` 6.4.5, `vitest` 4.1.12, `@preact/preset-vite` 2.10.6 (advisories in the dev server and test runner only; nothing shipped to users). `npm audit` now reports no vulnerabilities.

## 0.1.0

First version.

- Watches a repository and names each change from the evidence Git records (reflog messages, operation state files, `FETCH_HEAD`, the stash): stage, unstage, discard, commit, amend, switch, branch create/rename/delete, fast-forward, merge, merge conflict, fetch, pull, push, reset (soft/mixed/hard), revert, rebase (including interactive, conflicts and abort), cherry-pick, stash push/pop/drop, tags, bisect, with a neutral description for anything else.
- Live page: three areas (working folder, staging area, remote), history graph with lanes, change card with undo command, timeline with replay, Learn/Focus modes, presenter view.
- Commits that leave every branch stay visible as recoverable, with their reflog entry and a restore command.
- Read-only and local-only by construction, with tests that `.git` stays byte-identical; server bound to 127.0.0.1 with a per-session token and `Host`/`Origin` checks.
