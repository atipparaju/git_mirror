// FR-03: changes from any tool are noticed within 1 s, and a burst becomes one refresh.
import { afterEach, describe, expect, it } from 'vitest';
import { findRepo } from '../src/snapshot.js';
import { RepoWatcher } from '../src/watcher.js';
import { Repo } from './helpers.js';

let repo: Repo;
let watcher: RepoWatcher | null = null;
afterEach(async () => {
  await watcher?.close();
  repo?.cleanup();
});

const until = async (cond: () => boolean, ms: number) => {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
  return cond();
};

describe('RepoWatcher', () => {
  it('notices a working-tree edit and a git command within 1 s, merging bursts', async () => {
    repo = Repo.create();
    repo.commitFile('a.txt', 'a\n', 'A');
    repo.write('.gitignore', 'build/\n');
    let calls = 0;
    watcher = new RepoWatcher(await findRepo(repo.dir), () => calls++);
    await watcher.start();

    const t0 = Date.now();
    repo.write('a.txt', 'changed\n');
    expect(await until(() => calls > 0, 1000)).toBe(true);
    expect(Date.now() - t0).toBeLessThan(1000);

    await new Promise((r) => setTimeout(r, 300));
    const before = calls;
    for (let i = 0; i < 10; i++) repo.write(`f${i}.txt`, String(i));
    await new Promise((r) => setTimeout(r, 600));
    expect(calls - before).toBe(1);

    const c2 = calls;
    repo.git('add', '.');
    expect(await until(() => calls > c2, 1000)).toBe(true);

    // Ignored paths do not wake us up.
    await new Promise((r) => setTimeout(r, 300));
    const c3 = calls;
    repo.write('build/out.js', 'x');
    await new Promise((r) => setTimeout(r, 500));
    expect(calls).toBe(c3);
  });
});
