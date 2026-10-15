import { describe, expect, it } from 'vitest';
import { displayRows, findCollapsibleRuns, layoutGraph, reachable } from '../src/shared/layout.js';
import { parseNumstat, parseStatus } from '../src/snapshot.js';
import { parseReflog } from '../src/reflog.js';
import { headKind } from '../src/detect.js';
import { parseArgs, UsageError } from '../src/config.js';
import { templates } from '../src/explain/templates.js';
import type { ChangeKind, Commit } from '../src/shared/types.js';

const c = (oid: string, ...parents: string[]): Commit => ({ oid, parents, subject: oid, author: 'a', time: 0 });

describe('layoutGraph', () => {
  it('puts a straight history in one lane', () => {
    const l = layoutGraph([c('c', 'b'), c('b', 'a'), c('a')]);
    expect([...l.nodes.values()].map((n) => n.lane)).toEqual([0, 0, 0]);
    expect(l.laneCount).toBe(1);
  });

  it('gives a side branch its own lane and joins it back', () => {
    // m (merge of d and f) / d / f / b / a, where f's parent is b
    const l = layoutGraph([c('m', 'd', 'f'), c('d', 'b'), c('f', 'b'), c('b', 'a'), c('a')]);
    expect(l.nodes.get('m')!.lane).toBe(0);
    expect(l.nodes.get('d')!.lane).toBe(0);
    expect(l.nodes.get('f')!.lane).toBe(1);
    expect(l.nodes.get('b')!.lane).toBe(0);
    expect(l.edges.filter((e) => e.merge)).toHaveLength(1);
  });

  it('runs edges off the bottom for parents outside the window', () => {
    const l = layoutGraph([c('b', 'a')]);
    expect(l.edges[0]).toMatchObject({ to: null, toRow: 1 });
  });

  it('collapses long straight runs but keeps labelled commits', () => {
    const commits = Array.from({ length: 20 }, (_, i) => c(`c${i}`, ...(i < 19 ? [`c${i + 1}`] : [])));
    const l = layoutGraph(commits);
    const runs = findCollapsibleRuns(commits, l, (o) => o === 'c0' || o === 'c10');
    expect(runs.length).toBeGreaterThan(0);
    for (const r of runs) for (let i = r.start; i <= r.end; i++) expect(['c0', 'c10']).not.toContain(commits[i].oid);
    const d = displayRows(commits.length, runs);
    expect(d.total).toBeLessThan(commits.length);
  });

  it('reachable follows parents inside the window', () => {
    expect([...reachable([c('c', 'b'), c('b', 'a'), c('a'), c('x', 'a')], ['c'])].sort()).toEqual(['a', 'b', 'c']);
  });
});

describe('parsers', () => {
  it('parses porcelain v2 status with renames, conflicts and spaces', () => {
    const out = [
      '# branch.oid abc',
      '# branch.head main',
      '# branch.upstream origin/main',
      '# branch.ab +2 -1',
      '1 M. N... 100644 100644 100644 a a src/my file.ts',
      '1 .M N... 100644 100644 100644 a a b.ts',
      '1 MM N... 100644 100644 100644 a a c.ts',
      '2 R. N... 100644 100644 100644 a a R100 new.ts',
      'old.ts',
      'u UU N... 100644 100644 100644 100644 a b c conflict.ts',
      '? untracked.txt',
      '',
    ].join('\0');
    const r = parseStatus(out);
    expect(r.upstream).toBe('origin/main');
    expect(r.ahead).toBe(2);
    expect(r.behind).toBe(1);
    expect(r.staged.map((f) => f.path)).toEqual(['src/my file.ts', 'c.ts', 'new.ts']);
    expect(r.staged[2]).toMatchObject({ status: 'R', origPath: 'old.ts' });
    expect(r.unstaged.map((f) => f.path)).toEqual(['b.ts', 'c.ts']);
    expect(r.conflicted.map((f) => f.path)).toEqual(['conflict.ts']);
    expect(r.untracked.map((f) => f.path)).toEqual(['untracked.txt']);
  });

  it('parses numstat with renames and binaries', () => {
    const m = parseNumstat(['3\t1\ta.ts', '-\t-\timg.png', '0\t0\t', 'old.ts', 'new.ts', ''].join('\0'));
    expect(m.get('a.ts')).toEqual({ added: 3, removed: 1 });
    expect(m.get('img.png')).toEqual({ binary: true });
    expect(m.get('new.ts')).toEqual({ added: 0, removed: 0 });
  });

  it('parses reflog lines', () => {
    const e = parseReflog('HEAD', `${'a'.repeat(40)} ${'b'.repeat(40)} Asha <a@b.c> 1700000000 +0100\tcommit (amend): fix\n`);
    expect(e).toEqual([{ ref: 'HEAD', old: 'a'.repeat(40), new: 'b'.repeat(40), time: 1700000000, message: 'commit (amend): fix' }]);
  });

  it('names reflog messages from many Git versions', () => {
    const cases: [string, ChangeKind][] = [
      ['commit (initial): first', 'commit-initial'],
      ['commit: x', 'commit'],
      ['commit (amend): x', 'amend'],
      ['commit (merge): Merge branch', 'merge-commit'],
      ['commit (cherry-pick): x', 'commit'],
      ['merge feature: Fast-forward', 'fast-forward'],
      ["merge feature: Merge made by the 'ort' strategy.", 'merge'],
      ["merge feature: Merge made by the 'recursive' strategy.", 'merge'],
      ['pull: Fast-forward', 'pull'],
      ['pull --rebase (finish): returning to refs/heads/main', 'pull'],
      ['rebase (start): checkout main', 'rebase'],
      ['rebase -i (start): checkout HEAD~3', 'rebase'],
      ['rebase finished: returning to refs/heads/x', 'rebase'],
      ['rebase (abort): returning to refs/heads/x', 'rebase-abort'],
      ['reset: moving to HEAD~1', 'reset'],
      ['checkout: moving from main to feature', 'switch'],
      ['cherry-pick: fix', 'cherry-pick'],
      ['revert: Revert "x"', 'revert'],
    ];
    for (const [msg, kind] of cases) expect(headKind(msg), msg).toBe(kind);
  });
});

describe('config', () => {
  it('parses flags', () => {
    expect(parseArgs(['--port', '5000', '--focus', '--no-open', '-d', '200', '--ignore', 'dist'])).toMatchObject({
      port: 5000,
      mode: 'focus',
      open: false,
      depth: 200,
      ignore: ['dist'],
    });
    expect(parseArgs(['--port=6000'])).toMatchObject({ port: 6000 });
    expect(() => parseArgs(['--nope'])).toThrow(UsageError);
    expect(() => parseArgs(['--port', 'abc'])).toThrow(UsageError);
  });
});

describe('explanation library', () => {
  it('has a template for every change kind that renders without facts', () => {
    for (const [kind, t] of Object.entries(templates)) {
      const e = t({ kind: kind as ChangeKind });
      expect(e.title, kind).toBeTruthy();
      expect(Array.isArray(e.details)).toBe(true);
    }
  });
});
