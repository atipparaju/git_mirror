// Reads a branch's commit history for the history replay: commit by commit, oldest
// first, with the files each commit touched (names and line counts, never contents).
// Read-only like everything else: only `git log` and `git rev-parse`.
import { git } from './git.js';
import type { BranchHistory, HistoryCommit, HistoryFile, HistoryScope, RepoInfo, Snapshot } from './shared/types.js';

export const HISTORY_CAP = 300;
const COUNT_CAP = 50_000;
const DEFAULT_NAMES = ['main', 'master', 'trunk', 'develop'];

const FORMAT = '--format=%x1e%H%x1f%P%x1f%an%x1f%at%x1f%s';
const SAFE_DIFF = ['--no-ext-diff', '--no-textconv', '--no-renames', '--raw', '--numstat'];

/** Parse `git log --raw --numstat` output in our record format. Exported for tests. */
export function parseHistoryLog(out: string): HistoryCommit[] {
  const commits: HistoryCommit[] = [];
  for (const rec of out.split('\x1e')) {
    if (!rec.trim()) continue;
    const nl = rec.indexOf('\n');
    const header = nl >= 0 ? rec.slice(0, nl) : rec;
    const body = nl >= 0 ? rec.slice(nl + 1) : '';
    const [oid, parents, author, time, subject] = header.split('\x1f');
    const files = new Map<string, HistoryFile>();
    for (const line of body.split('\n')) {
      if (!line) continue;
      if (line.startsWith(':')) {
        // :100644 100644 abc def M\tpath
        const tab = line.indexOf('\t');
        const status = line.slice(0, tab).split(' ').pop()?.[0] as HistoryFile['status'];
        const p = line.slice(tab + 1);
        files.set(p, { path: p, status: ['A', 'M', 'D', 'T'].includes(status) ? status : 'M' });
      } else {
        const [a, d, ...rest] = line.split('\t');
        const p = rest.join('\t');
        const f = files.get(p) ?? { path: p, status: 'M' as const };
        if (a === '-') f.binary = true;
        else {
          f.added = Number(a);
          f.removed = Number(d);
        }
        files.set(p, f);
      }
    }
    commits.push({
      oid,
      parents: parents ? parents.split(' ') : [],
      author,
      time: Number(time),
      subject: subject ?? '',
      files: [...files.values()],
    });
  }
  return commits;
}

async function logCommits(repo: RepoInfo, revs: string[], cap: number): Promise<HistoryCommit[]> {
  const res = await git(['log', '--topo-order', '--reverse', '-n', String(cap), FORMAT, ...SAFE_DIFF, ...revs, '--'], { cwd: repo.root, allowFail: true });
  return res.code === 0 ? parseHistoryLog(res.stdout) : [];
}

async function count(repo: RepoInfo, revs: string[]): Promise<number> {
  const res = await git(['log', '--format=%H', '-n', String(COUNT_CAP), ...revs, '--'], { cwd: repo.root, allowFail: true });
  return res.code === 0 ? res.stdout.split('\n').filter(Boolean).length : 0;
}

/** The branch most others split from: the remote's default, else main/master/trunk/develop. */
export async function defaultBranch(repo: RepoInfo, snap: Snapshot): Promise<{ name: string; ref: string } | null> {
  const local = new Set(snap.branches.map((b) => b.name));
  for (const remote of snap.remotes) {
    const res = await git(['rev-parse', '--abbrev-ref', `refs/remotes/${remote}/HEAD`], { cwd: repo.root, allowFail: true });
    const full = res.stdout.trim(); // "origin/main"
    if (res.code === 0 && full.startsWith(`${remote}/`)) {
      const name = full.slice(remote.length + 1);
      if (local.has(name)) return { name, ref: `refs/heads/${name}` };
      return { name: full, ref: `refs/remotes/${full}` };
    }
  }
  for (const name of DEFAULT_NAMES) if (local.has(name)) return { name, ref: `refs/heads/${name}` };
  for (const name of DEFAULT_NAMES) {
    const r = snap.remoteBranches.find((b) => b.name.endsWith(`/${name}`));
    if (r) return { name: r.name, ref: `refs/remotes/${r.name}` };
  }
  return null;
}

export class HistoryError extends Error {}

/**
 * Commits for the replay. `branch` must be a local branch in `snap` (or null for
 * the detached HEAD); it is never passed to git as free text.
 */
export async function readBranchHistory(repo: RepoInfo, snap: Snapshot, branch: string | null, scope: HistoryScope, cap = HISTORY_CAP): Promise<BranchHistory> {
  let tip: string;
  let rev: string;
  if (branch === null) {
    if (!snap.head.oid) throw new HistoryError('There are no commits yet.');
    tip = snap.head.oid;
    rev = tip;
  } else {
    const b = snap.branches.find((x) => x.name === branch);
    if (!b) throw new HistoryError(`No local branch named ${branch}.`);
    tip = b.oid;
    rev = `refs/heads/${b.name}`;
  }

  const full = async (note?: string): Promise<BranchHistory> => {
    const [commits, total] = await Promise.all([logCommits(repo, [rev], cap), count(repo, [rev])]);
    return { branch, tip, scope: 'all', commits, total, capped: total > commits.length, note };
  };
  if (scope === 'all') return full();

  const def = await defaultBranch(repo, snap);
  if (!def) return full('No main branch found to compare with, so this is the full history.');
  if (def.name === branch || def.ref === rev) return full(`${def.name} is the main branch, so its own work is its full history.`);

  const range = [rev, '--not', def.ref];
  const [own, total] = await Promise.all([logCommits(repo, range, cap), count(repo, range)]);
  // The split point: the parent of the oldest commit of its own (exact for a branch
  // that has not merged the main branch back in, which is the common case).
  const oldest = own[0];
  const baseOid = oldest ? oldest.parents[0] : tip;
  let base: HistoryCommit | undefined;
  if (baseOid) {
    // With -n 1, the newest commit reachable from baseOid is baseOid itself.
    const [b] = await logCommits(repo, [baseOid], 1);
    base = b ? { ...b, files: [] } : undefined;
  }
  return {
    branch,
    tip,
    scope: 'branch',
    baseName: def.name,
    base,
    commits: own,
    total,
    capped: total > own.length,
    note: own.length === 0 ? `${branch ?? 'HEAD'} has no commits of its own yet; it is at the same place as ${def.name} or behind it.` : undefined,
  };
}
