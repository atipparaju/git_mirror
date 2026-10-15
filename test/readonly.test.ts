// The read-only promise, enforced in code and tested.
import { readFileSync, readdirSync, statSync, utimesSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { assertReadOnly, ReadOnlyViolation } from '../src/git.js';
import { hashGitDir, Repo, watch } from './helpers.js';

let repo: Repo;
afterEach(() => repo?.cleanup());

describe('git allowlist', () => {
  it('allows read commands', () => {
    for (const args of [
      ['status', '--porcelain=v2'],
      ['for-each-ref'],
      ['log', '-n', '1'],
      ['rev-parse', 'HEAD'],
      ['reflog', 'show'],
      ['cat-file', '-t', 'HEAD'],
      ['diff', '--numstat'],
      ['ls-files'],
      ['stash', 'list'],
    ]) {
      expect(() => assertReadOnly(args)).not.toThrow();
    }
  });

  it('refuses anything that writes', () => {
    for (const args of [
      ['commit', '-m', 'x'],
      ['add', '.'],
      ['reset', '--hard'],
      ['fetch'],
      ['push'],
      ['checkout', 'main'],
      ['stash'],
      ['stash', 'push'],
      ['stash', 'drop'],
      ['reflog', 'expire', '--all'],
      ['reflog', 'delete', 'HEAD@{0}'],
      ['gc'],
      ['update-ref', 'HEAD', 'HEAD~1'],
      ['config', 'user.name', 'x'],
      ['diff', '--output=/tmp/x'],
      ['log', '--output=/tmp/x'],
      ['diff', '--ext-diff'],
      [],
    ]) {
      expect(() => assertReadOnly(args), args.join(' ')).toThrow(ReadOnlyViolation);
    }
  });

  it('git is only ever spawned from src/git.ts', () => {
    const srcDir = path.resolve(__dirname, '../src');
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (full.endsWith('.ts')) {
          const text = readFileSync(full, 'utf8');
          const rel = path.relative(srcDir, full);
          if (/child_process/.test(text) && rel !== 'git.ts' && rel !== 'open-browser.ts') offenders.push(rel);
          if (rel === 'open-browser.ts' && /['"]git['"]/.test(text)) offenders.push(rel);
        }
      }
    };
    walk(srcDir);
    expect(offenders).toEqual([]);
  });
});

describe('.git stays byte-identical while watching', () => {
  it('across a full session in many repository states', async () => {
    repo = Repo.create();
    repo.addRemote();
    repo.commitFile('a.txt', 'a\n', 'A');
    repo.commitFile('b.txt', 'b\n', 'B');
    repo.git('push', '-q', '-u', 'origin', 'main');
    repo.git('switch', '-q', '-c', 'feature');
    repo.commitFile('a.txt', 'feature\n', 'F');
    repo.git('switch', '-q', 'main');
    repo.commitFile('a.txt', 'main\n', 'M');
    repo.write('b.txt', 'dirty\n');
    repo.git('stash', 'push', '-q');
    repo.write('c.txt', 'untracked\n');
    repo.gitMayFail('merge', 'feature'); // leave a merge conflict in progress

    // Make the index look stale so a careless `git status` would rewrite it.
    const future = new Date(Date.now() + 60_000);
    utimesSync(path.join(repo.dir, 'b.txt'), future, future);

    const before = hashGitDir(repo.dir);
    const s = await watch(repo);
    for (let i = 0; i < 3; i++) await s.refresh();
    await s.loadMoreHistory();
    expect(s.snapshot.operation?.kind).toBe('merge');
    expect(hashGitDir(repo.dir)).toBe(before);
  });

  it('during a rebase stopped on a conflict', async () => {
    repo = Repo.create();
    repo.commitFile('a.txt', 'a\n', 'A');
    repo.git('switch', '-q', '-c', 'feature');
    repo.commitFile('a.txt', 'feature\n', 'F');
    repo.git('switch', '-q', 'main');
    repo.commitFile('a.txt', 'main\n', 'M');
    repo.git('switch', '-q', 'feature');
    repo.gitMayFail('rebase', 'main');
    const before = hashGitDir(repo.dir);
    const s = await watch(repo);
    await s.refresh();
    expect(s.snapshot.operation?.kind).toBe('rebase');
    expect(hashGitDir(repo.dir)).toBe(before);
  });
});
