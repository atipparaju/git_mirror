# Contributing to Git Mirror

Thanks for helping. Git Mirror is small on purpose, so most changes touch one or two files. Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md); security problems go to [SECURITY.md](SECURITY.md), not public issues.

## Ground rules

1. **Read-only, always.** Git Mirror must never change a repository. All git calls go through `src/git.ts`; adding a subcommand to the allowlist needs a reason in the pull request and a test showing it cannot write. The read-only test suite must pass.
2. **Name changes from evidence, never guess.** A change kind is chosen from what Git recorded (reflog messages, state files, refs). If the evidence is ambiguous, fall back to the neutral description.
3. **Same change, same words.** Explanations come from `src/explain/templates.ts`. No generated text at runtime.
4. **Light mode, calm colours, never colour alone.** Every state also has a shape, mark or label.

## Good first contributions

- **Improve an explanation.** Each change kind has one template in `src/explain/templates.ts`. Keep titles short, say what moved in plain words, and only give an undo command that is exactly right for the facts provided.
- **Add a scenario.** If Git Mirror names something wrongly, add a failing case to `test/scenarios.test.ts` that builds a repo and runs the commands, then fix `src/detect.ts`.
- **Reflog messages from other Git versions.** Add them to the `names reflog messages` test in `test/unit.test.ts`.

## Setup

```sh
npm install
npm run build
npm test
node dist/cli.js -C /path/to/a/repo
```

`npm run dev:web` serves the page with hot reload; point it at a running `gitmirror` by opening the page that gitmirror prints instead when you need live data.

## Pull requests

- Run `npm run typecheck && npm test` before pushing. CI runs on Linux, macOS and Windows.
- Describe the user-visible change, and include a screenshot for UI changes (`node scripts/demo.mjs shots/` makes a set).
- Keep pull requests focused; one change kind or one component at a time is ideal.
- Note user-visible changes under *Unreleased* in [CHANGELOG.md](CHANGELOG.md).
