// History replay: which commits a branch's replay covers, and what each step shows.
import { afterEach, describe, expect, it } from 'vitest';
import { HistoryError, readBranchHistory } from '../src/history.js';
import { hashGitDir, Repo, watch } from './helpers.js';

let repo: Repo;
afterEach(() => repo?.cleanup());

function setup(): Repo {
  repo = Repo.create();
  repo.commitFile('README.md', 'hi\n', 'A: first');
  repo.commitFile('app.ts', 'a\nb\n', 'B: app');
  repo.git('switch', '-q', '-c', 'feature');
  repo.commitFile('f.ts', '1\n2\n3\n', 'F1: add f');
  repo.write('app.ts', 'a\nB\nc\n');
  repo.git('rm', '-q', 'README.md');
  repo.git('commit', '-q', '-am', 'F2: edit app, remove readme');
  repo.git('switch', '-q', 'main');
  repo.commitFile('m.ts', 'm\n', 'M1: later on main');
  return repo;
}

describe('readBranchHistory', () => {
  it("replays a branch's own work, oldest first, with files and line counts", async () => {
    setup();
    const s = await watch(repo);
    const h = await readBranchHistory(s.repo, s.snapshot, 'feature', 'branch');
    expect(h.scope).toBe('branch');
    expect(h.baseName).toBe('main');
    expect(h.base?.subject).toBe('B: app');
    expect(h.commits.map((c) => c.subject)).toEqual(['F1: add f', 'F2: edit app, remove readme']);
    expect(h.total).toBe(2);
    expect(h.commits[0].files).toEqual([{ path: 'f.ts', status: 'A', added: 3, removed: 0 }]);
    const f2 = Object.fromEntries(h.commits[1].files.map((f) => [f.path, f]));
    expect(f2['app.ts']).toMatchObject({ status: 'M', added: 2, removed: 1 });
    expect(f2['README.md']).toMatchObject({ status: 'D', added: 0, removed: 1 });
  });

  it('replays the full history on request, and caps long ones', async () => {
    setup();
    const s = await watch(repo);
    const all = await readBranchHistory(s.repo, s.snapshot, 'feature', 'all');
    expect(all.commits.map((c) => c.subject)).toEqual(['A: first', 'B: app', 'F1: add f', 'F2: edit app, remove readme']);
    const capped = await readBranchHistory(s.repo, s.snapshot, 'feature', 'all', 3);
    expect(capped.capped).toBe(true);
    expect(capped.total).toBe(4);
    expect(capped.commits.map((c) => c.subject)).toEqual(['B: app', 'F1: add f', 'F2: edit app, remove readme']);
  });

  it('treats the main branch as its own full history', async () => {
    setup();
    const s = await watch(repo);
    const h = await readBranchHistory(s.repo, s.snapshot, 'main', 'branch');
    expect(h.scope).toBe('all');
    expect(h.note).toMatch(/main is the main branch/);
    expect(h.commits).toHaveLength(3);
  });

  it('says so when a branch has no commits of its own', async () => {
    setup();
    repo.git('branch', 'empty');
    const s = await watch(repo);
    const h = await readBranchHistory(s.repo, s.snapshot, 'empty', 'branch');
    expect(h.commits).toHaveLength(0);
    expect(h.note).toMatch(/no commits of its own/);
  });

  it('works on a detached HEAD and refuses unknown or flag-like branch names', async () => {
    setup();
    repo.git('switch', '-q', '--detach', 'feature');
    const s = await watch(repo);
    const h = await readBranchHistory(s.repo, s.snapshot, null, 'branch');
    expect(h.commits.map((c) => c.subject)).toEqual(['F1: add f', 'F2: edit app, remove readme']);
    await expect(readBranchHistory(s.repo, s.snapshot, 'nope', 'branch')).rejects.toThrow(HistoryError);
    await expect(readBranchHistory(s.repo, s.snapshot, '--output=/tmp/x', 'all')).rejects.toThrow(HistoryError);
  });

  it('leaves .git byte-identical', async () => {
    setup();
    const before = hashGitDir(repo.dir);
    const s = await watch(repo);
    await readBranchHistory(s.repo, s.snapshot, 'feature', 'branch');
    await readBranchHistory(s.repo, s.snapshot, 'feature', 'all');
    expect(hashGitDir(repo.dir)).toBe(before);
  });
});
