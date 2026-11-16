## What changes

<!-- What does this change, and why? Link the issue if there is one. -->

## How I checked it

<!-- Tests added or run; for UI changes, a screenshot (`node scripts/demo.mjs shots/` makes a set). -->

## Checklist

- [ ] `npm run typecheck && npm test` pass
- [ ] Git Mirror stays read-only: no new git subcommands outside `src/git.ts`'s allowlist, or a reason is given above
- [ ] New or changed change-naming has a scenario in `test/scenarios.test.ts`
- [ ] User-visible changes are noted in `CHANGELOG.md`
