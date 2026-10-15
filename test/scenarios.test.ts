// Scenario fixtures: real repositories, real git commands, and the change each one
// must be named as. One scenario per command in FR-04 (P0) and FR-05 (P1).
import { afterEach, describe, expect, it } from 'vitest';
import { Repo, step, watch } from './helpers.js';

let repo: Repo;
afterEach(() => repo?.cleanup());

function base(): Repo {
  repo = Repo.create();
  repo.commitFile('README.md', 'hello\n', 'A: first');
  repo.commitFile('app.ts', 'export const a = 1;\n', 'B: add app');
  return repo;
}

describe('everyday changes', () => {
  it('edit, stage, unstage, discard', async () => {
    base();
    const s = await watch(repo);

    let c = await step(s, () => repo.write('app.ts', 'export const a = 2;\n'));
    expect(c?.kind).toBe('edit');

    c = await step(s, () => repo.git('add', 'app.ts'));
    expect(c?.kind).toBe('stage');
    expect(c?.fileMoves).toEqual([{ path: 'app.ts', from: 'unstaged', to: 'staged' }]);
    expect(c?.explanation.undo).toBe('git restore --staged app.ts');

    c = await step(s, () => repo.git('restore', '--staged', 'app.ts'));
    expect(c?.kind).toBe('unstage');

    c = await step(s, () => repo.git('restore', 'app.ts'));
    expect(c?.kind).toBe('discard');
    expect(s.snapshot.unstaged).toHaveLength(0);
  });

  it('untracked file then stage', async () => {
    base();
    const s = await watch(repo);
    let c = await step(s, () => repo.write('new.txt', 'x\n'));
    expect(c?.kind).toBe('edit');
    expect(s.snapshot.untracked.map((f) => f.path)).toEqual(['new.txt']);
    c = await step(s, () => repo.git('add', 'new.txt'));
    expect(c?.kind).toBe('stage');
    expect(c?.fileMoves[0]).toMatchObject({ path: 'new.txt', from: 'untracked', to: 'staged' });
  });

  it('commit and amend', async () => {
    base();
    const s = await watch(repo);
    repo.write('app.ts', 'export const a = 3;\n');
    repo.git('add', 'app.ts');
    await s.refresh();

    let c = await step(s, () => repo.git('commit', '-q', '-m', 'C: change a'));
    expect(c?.kind).toBe('commit');
    expect(c?.newCommits).toHaveLength(1);
    expect(c?.fileMoves).toEqual([{ path: 'app.ts', from: 'staged', to: 'committed' }]);
    expect(c?.explanation.title).toContain('C: change a');
    const first = s.snapshot.head.oid!;

    c = await step(s, () => repo.git('commit', '-q', '--amend', '-m', 'C: change a (better)'));
    expect(c?.kind).toBe('amend');
    expect(c?.orphaned).toEqual([first]);
    expect(s.snapshot.recoverable.map((r) => r.oid)).toContain(first);
    expect(c?.explanation.undo).toBe(`git reset --soft ${first.slice(0, 7)}`);
  });

  it('first commit in an empty repository', async () => {
    repo = Repo.create();
    const s = await watch(repo);
    expect(s.snapshot.head).toMatchObject({ kind: 'branch', branch: 'main', oid: null });
    repo.write('a.txt', 'a\n');
    repo.git('add', 'a.txt');
    await s.refresh();
    const c = await step(s, () => repo.git('commit', '-q', '-m', 'init'));
    expect(c?.kind).toBe('commit-initial');
  });

  it('commit -a counts as one commit change', async () => {
    base();
    const s = await watch(repo);
    await step(s, () => repo.write('app.ts', 'export const a = 9;\n'));
    const c = await step(s, () => repo.git('commit', '-q', '-am', 'D'));
    expect(c?.kind).toBe('commit');
    expect(c?.fileMoves[0].to).toBe('committed');
  });
});

describe('branches', () => {
  it('branch create, switch, switch -c, rename, delete', async () => {
    base();
    const s = await watch(repo);

    let c = await step(s, () => repo.git('branch', 'feature'));
    expect(c?.kind).toBe('branch-create');
    expect(c?.explanation.title).toContain('feature');

    c = await step(s, () => repo.git('switch', '-q', 'feature'));
    expect(c?.kind).toBe('switch');
    expect(c?.explanation.title).toBe('Switched from main to feature');

    c = await step(s, () => repo.git('switch', '-q', '-c', 'topic'));
    expect(c?.kind).toBe('switch');
    expect(c?.explanation.title).toBe('Created branch topic and switched to it');

    c = await step(s, () => repo.git('branch', '-m', 'topic', 'topic2'));
    expect(c?.kind).toBe('branch-rename');
    expect(c?.explanation.title).toBe('Renamed branch topic to topic2');

    repo.git('switch', '-q', 'main');
    await s.refresh();
    c = await step(s, () => repo.git('branch', '-D', 'feature'));
    expect(c?.kind).toBe('branch-delete');
  });

  it('detached HEAD', async () => {
    base();
    const s = await watch(repo);
    const c = await step(s, () => repo.git('switch', '-q', '--detach', 'HEAD~1'));
    expect(c?.kind).toBe('switch');
    expect(s.snapshot.head.kind).toBe('detached');
    expect(c?.explanation.title).toMatch(/^Detached HEAD at/);
  });
});

describe('integrating work', () => {
  it('fast-forward merge', async () => {
    base();
    repo.git('switch', '-q', '-c', 'feature');
    repo.commitFile('f.txt', '1\n', 'F1');
    repo.commitFile('f.txt', '2\n', 'F2');
    repo.git('switch', '-q', 'main');
    const s = await watch(repo);
    const c = await step(s, () => repo.git('merge', '-q', 'feature'));
    expect(c?.kind).toBe('fast-forward');
    expect(c?.explanation.title).toMatch(/^Fast-forwarded main/);
    expect(c?.explanation.details[0]).toContain('2 commits');
  });

  it('merge commit', async () => {
    base();
    repo.git('switch', '-q', '-c', 'feature');
    repo.commitFile('f.txt', '1\n', 'F1');
    repo.git('switch', '-q', 'main');
    repo.commitFile('m.txt', '1\n', 'M1');
    const s = await watch(repo);
    const c = await step(s, () => repo.git('merge', '-q', '--no-edit', 'feature'));
    expect(c?.kind).toBe('merge');
    expect(c?.explanation.title).toContain('Merged feature into main');
  });

  it('merge conflict, then resolve and commit', async () => {
    base();
    repo.git('switch', '-q', '-c', 'feature');
    repo.commitFile('app.ts', 'feature\n', 'F');
    repo.git('switch', '-q', 'main');
    repo.commitFile('app.ts', 'main\n', 'M');
    const s = await watch(repo);

    let c = await step(s, () => repo.gitMayFail('merge', 'feature'));
    expect(c?.kind).toBe('merge-conflict');
    expect(s.snapshot.operation?.kind).toBe('merge');
    expect(s.snapshot.operation?.conflicts).toEqual(['app.ts']);

    c = await step(s, () => {
      repo.write('app.ts', 'both\n');
      repo.git('add', 'app.ts');
    });
    expect(c?.kind).toBe('stage');

    c = await step(s, () => repo.git('commit', '-q', '--no-edit'));
    expect(c?.kind).toBe('merge-commit');
    expect(s.snapshot.operation).toBeNull();
  });

  it('merge --abort', async () => {
    base();
    repo.git('switch', '-q', '-c', 'feature');
    repo.commitFile('app.ts', 'feature\n', 'F');
    repo.git('switch', '-q', 'main');
    repo.commitFile('app.ts', 'main\n', 'M');
    const s = await watch(repo);
    await step(s, () => repo.gitMayFail('merge', 'feature'));
    const c = await step(s, () => repo.git('merge', '--abort'));
    expect(['operation-abort', 'reset']).toContain(c?.kind);
    expect(s.snapshot.operation).toBeNull();
  });

  it('rebase replays commits and leaves originals recoverable', async () => {
    base();
    repo.git('switch', '-q', '-c', 'feature');
    repo.commitFile('f1.txt', '1\n', 'F1');
    repo.commitFile('f2.txt', '2\n', 'F2');
    repo.commitFile('f3.txt', '3\n', 'F3');
    repo.git('switch', '-q', 'main');
    repo.commitFile('m.txt', '1\n', 'M1');
    repo.git('switch', '-q', 'feature');
    const s = await watch(repo);
    const c = await step(s, () => repo.git('rebase', '-q', 'main'));
    expect(c?.kind).toBe('rebase');
    expect(c?.groupedCount).toBe(3);
    expect(c?.orphaned).toHaveLength(3);
    expect(c?.newCommits).toHaveLength(3);
    expect(c?.explanation.title).toBe('Rebased feature onto main: 3 commits replayed');
    expect(s.snapshot.recoverable).toHaveLength(3);
  });

  it('rebase with a conflict shows progress, then continue', async () => {
    base();
    repo.git('switch', '-q', '-c', 'feature');
    repo.commitFile('x.txt', 'one\n', 'X1');
    repo.commitFile('app.ts', 'feature\n', 'F');
    repo.git('switch', '-q', 'main');
    repo.commitFile('app.ts', 'main\n', 'M');
    repo.git('switch', '-q', 'feature');
    const s = await watch(repo);

    let c = await step(s, () => repo.gitMayFail('rebase', 'main'));
    expect(c?.kind).toBe('rebase-progress');
    expect(s.snapshot.operation).toMatchObject({ kind: 'rebase', step: 2, total: 2, conflicts: ['app.ts'], headName: 'feature' });
    expect(c?.explanation.title).toBe('Rebase stopped at 2 of 2: conflict in app.ts');

    await step(s, () => {
      repo.write('app.ts', 'merged\n');
      repo.git('add', 'app.ts');
    });
    c = await step(s, () => repo.git('-c', 'core.editor=true', 'rebase', '--continue'));
    expect(c?.kind).toBe('rebase');
    expect(s.snapshot.operation).toBeNull();
  });

  it('rebase --abort', async () => {
    base();
    repo.git('switch', '-q', '-c', 'feature');
    repo.commitFile('app.ts', 'feature\n', 'F');
    repo.git('switch', '-q', 'main');
    repo.commitFile('app.ts', 'main\n', 'M');
    repo.git('switch', '-q', 'feature');
    const s = await watch(repo);
    await step(s, () => repo.gitMayFail('rebase', 'main'));
    const c = await step(s, () => repo.git('rebase', '--abort'));
    expect(c?.kind).toBe('rebase-abort');
  });

  it('interactive rebase (squash via sequence editor)', async () => {
    base();
    repo.commitFile('c.txt', '1\n', 'C');
    repo.commitFile('c.txt', '2\n', 'D');
    const s = await watch(repo);
    const c = await step(s, () =>
      repo.gitWithEnv({ GIT_SEQUENCE_EDITOR: "sed -i -e '2s/^pick/squash/'" }, 'rebase', '-q', '-i', 'HEAD~2'),
    );
    expect(c?.kind).toBe('rebase');
    expect(c?.orphaned.length).toBeGreaterThanOrEqual(2);
  });

  it('cherry-pick', async () => {
    base();
    repo.git('switch', '-q', '-c', 'feature');
    const pick = repo.commitFile('p.txt', 'p\n', 'P: useful fix');
    repo.git('switch', '-q', 'main');
    const s = await watch(repo);
    const c = await step(s, () => repo.git('cherry-pick', pick));
    expect(c?.kind).toBe('cherry-pick');
    expect(c?.explanation.title).toContain('P: useful fix');
  });

  it('revert', async () => {
    base();
    const s = await watch(repo);
    const c = await step(s, () => repo.git('revert', '--no-edit', 'HEAD'));
    expect(c?.kind).toBe('revert');
    expect(c?.explanation.title).toContain('B: add app');
  });
});

describe('reset', () => {
  function threeMore() {
    base();
    repo.commitFile('c.txt', 'c\n', 'C');
    repo.commitFile('d.txt', 'd\n', 'D');
    repo.commitFile('e.txt', 'e\n', 'E');
  }

  it('reset --soft keeps changes staged', async () => {
    threeMore();
    const s = await watch(repo);
    const c = await step(s, () => repo.git('reset', '-q', '--soft', 'HEAD~3'));
    expect(c?.kind).toBe('reset');
    expect(c?.explanation.details.join(' ')).toContain('--soft');
    expect(c?.orphaned).toHaveLength(3);
    expect(c?.explanation.title).toMatch(/3 commits left the branch/);
  });

  it('reset --mixed keeps changes unstaged', async () => {
    threeMore();
    const s = await watch(repo);
    const c = await step(s, () => repo.git('reset', '-q', 'HEAD~2'));
    expect(c?.kind).toBe('reset');
    expect(c?.explanation.details.join(' ')).toContain('--mixed');
  });

  it('reset --hard removes changes; commits stay recoverable with a restore command', async () => {
    threeMore();
    const s = await watch(repo);
    const tip = s.snapshot.head.oid!;
    const c = await step(s, () => repo.git('reset', '-q', '--hard', 'HEAD~3'));
    expect(c?.kind).toBe('reset');
    expect(c?.explanation.details.join(' ')).toContain('--hard');
    expect(c?.explanation.undo).toBe(`git reset --hard ${tip.slice(0, 7)}`);
    const rec = s.snapshot.recoverable.find((r) => r.oid === tip)!;
    expect(rec.reflogRef).toBe('HEAD@{1}');
    expect(rec.restoreCommand).toBe(`git branch recovered-${tip.slice(0, 7)} ${tip.slice(0, 7)}`);

    // Restoring brings them back.
    const back = await step(s, () => repo.git('reset', '-q', '--hard', tip));
    expect(back?.restored).toContain(tip);
    expect(s.snapshot.recoverable).toHaveLength(0);
  });

  it('reset --hard on the same commit discards changes', async () => {
    base();
    repo.write('app.ts', 'dirty\n');
    const s = await watch(repo);
    const c = await step(s, () => repo.git('reset', '-q', '--hard'));
    expect(c?.kind).toBe('reset');
    expect(c?.explanation.title).toBe('Reset --hard: discarded all uncommitted changes');
  });
});

describe('remotes', () => {
  it('push, fetch (up to date), fetch new commits, pull', async () => {
    base();
    const remote = repo.addRemote();
    repo.git('push', '-q', '-u', 'origin', 'main');
    const s = await watch(repo);

    let c = await step(s, () => repo.commitFile('n.txt', 'n\n', 'N'));
    expect(c?.kind).toBe('commit');
    expect(s.snapshot.ahead).toBe(1);

    c = await step(s, () => repo.git('push', '-q'));
    expect(c?.kind).toBe('push');
    expect(c?.explanation.title).toBe('Pushed main to origin/main');

    c = await step(s, () => repo.git('fetch', '-q'));
    expect(c?.kind).toBe('fetch');
    expect(c?.explanation.title).toMatch(/already up to date/);

    const other = repo.cloneOther(remote);
    other.commitFile('o1.txt', '1\n', 'O1');
    other.commitFile('o2.txt', '2\n', 'O2');
    other.git('push', '-q');

    c = await step(s, () => repo.git('fetch', '-q'));
    expect(c?.kind).toBe('fetch');
    expect(c?.explanation.title).toBe('Fetched 2 new commits from origin');
    expect(c?.explanation.suggestions?.[0].command).toBe('git log HEAD..origin/main');
    expect(s.snapshot.behind).toBe(2);
    // Local main did not move.
    expect(c?.refMoves.map((m) => m.name)).toEqual(['remote:origin/main']);

    c = await step(s, () => repo.git('merge', '-q', 'origin/main'));
    expect(c?.kind).toBe('fast-forward');

    other.commitFile('o3.txt', '3\n', 'O3');
    other.git('push', '-q');
    c = await step(s, () => repo.git('pull', '-q', '--ff-only'));
    expect(c?.kind).toBe('pull');
  });
});

describe('stash, tags, bisect', () => {
  it('stash push and pop', async () => {
    base();
    repo.write('app.ts', 'wip\n');
    const s = await watch(repo);
    let c = await step(s, () => repo.git('stash', 'push', '-q', '-m', 'wip on app'));
    expect(c?.kind).toBe('stash-push');
    expect(s.snapshot.stash).toHaveLength(1);
    c = await step(s, () => repo.git('stash', 'pop', '-q'));
    expect(c?.kind).toBe('stash-pop');
    expect(c?.explanation.undo).toMatch(/^git stash store -m/);
  });

  it('tag create and delete', async () => {
    base();
    const s = await watch(repo);
    let c = await step(s, () => repo.git('tag', '-a', 'v1.0', '-m', 'release'));
    expect(c?.kind).toBe('tag-create');
    expect(s.snapshot.tags[0]).toMatchObject({ name: 'v1.0', oid: s.snapshot.head.oid });
    c = await step(s, () => repo.git('tag', '-d', 'v1.0'));
    expect(c?.kind).toBe('tag-delete');
  });

  it('bisect narrows to the first bad commit', async () => {
    base();
    for (let i = 1; i <= 7; i++) repo.commitFile('n.txt', String(i), `N${i}`);
    const s = await watch(repo);
    let c = await step(s, () => {
      repo.git('bisect', 'start');
      repo.git('bisect', 'bad');
      repo.git('bisect', 'good', 'HEAD~7');
    });
    expect(c?.kind).toBe('bisect');
    expect(s.snapshot.operation?.kind).toBe('bisect');
    // Keep answering "bad" until bisect names the first bad commit.
    for (let i = 0; i < 6 && !/first bad/.test(c?.explanation.title ?? ''); i++) {
      c = await step(s, () => repo.gitMayFail('bisect', 'bad'));
    }
    expect(c?.explanation.title).toMatch(/first bad commit/);
    c = await step(s, () => repo.git('bisect', 'reset'));
    expect(s.snapshot.operation).toBeNull();
  });
});

describe('neutral fallback', () => {
  it('describes a ref moved by update-ref without guessing', async () => {
    base();
    repo.git('branch', 'other');
    const s = await watch(repo);
    const c = await step(s, () => repo.git('update-ref', 'refs/heads/other', 'HEAD~1'));
    expect(c?.kind).toBe('neutral');
    expect(c?.explanation.title).toMatch(/^other moved from [0-9a-f]{7} to [0-9a-f]{7}$/);
  });
});
