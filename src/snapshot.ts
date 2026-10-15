// Builds a Snapshot: the full visible state of a repository at one moment.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { git } from './git.js';
import type {
  BranchRef,
  Commit,
  FileEntry,
  FileStatus,
  Head,
  Operation,
  RepoInfo,
  Snapshot,
  StashEntry,
  TagRef,
} from './shared/types.js';

export class NotARepoError extends Error {}

/** Find the repository from any folder inside it. */
export async function findRepo(cwd: string): Promise<RepoInfo> {
  const res = await git(
    ['rev-parse', '--is-bare-repository', '--show-toplevel', '--absolute-git-dir', '--git-common-dir', '--is-shallow-repository'],
    { cwd, allowFail: true },
  );
  if (res.code !== 0) throw new NotARepoError(`Not inside a Git repository: ${cwd}`);
  const lines = res.stdout.trim().split('\n');
  if (lines[0] === 'true') throw new NotARepoError('Bare repositories have no working folder to mirror.');
  const [, root, gitDir, commonRaw, shallow] = lines;
  const commonDir = path.resolve(cwd, commonRaw);
  return {
    name: path.basename(root),
    root,
    gitDir,
    commonDir,
    isShallow: shallow === 'true',
    isWorktree: path.resolve(gitDir) !== path.resolve(commonDir),
  };
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function readText(p: string): Promise<string | null> {
  try {
    return (await fs.readFile(p, 'utf8')).trim();
  } catch {
    return null;
  }
}

async function readHead(repo: RepoInfo): Promise<Head> {
  const raw = (await readText(path.join(repo.gitDir, 'HEAD'))) ?? '';
  const res = await git(['rev-parse', '--verify', '-q', 'HEAD^{commit}'], { cwd: repo.root, allowFail: true });
  const oid = res.code === 0 ? res.stdout.trim() : null;
  if (raw.startsWith('ref: ')) {
    const ref = raw.slice(5);
    return { kind: 'branch', branch: ref.replace(/^refs\/heads\//, ''), oid };
  }
  return { kind: 'detached', oid: oid ?? raw };
}

interface Refs {
  branches: BranchRef[];
  remoteBranches: BranchRef[];
  tags: TagRef[];
  bisect: { bad?: string; good: string[]; skip: string[] };
}

function parseTrack(track: string): Pick<BranchRef, 'ahead' | 'behind' | 'gone'> {
  if (track === 'gone') return { gone: true };
  const ahead = /ahead (\d+)/.exec(track);
  const behind = /behind (\d+)/.exec(track);
  return { ahead: ahead ? Number(ahead[1]) : 0, behind: behind ? Number(behind[1]) : 0 };
}

async function readRefs(repo: RepoInfo): Promise<Refs> {
  const fmt = ['%(refname)', '%(objectname)', '%(*objectname)', '%(objecttype)', '%(*objecttype)', '%(upstream:short)', '%(upstream:track,nobracket)'].join('%1f');
  const { stdout } = await git(
    ['for-each-ref', `--format=${fmt}`, 'refs/heads', 'refs/remotes', 'refs/tags', 'refs/bisect'],
    { cwd: repo.root },
  );
  const refs: Refs = { branches: [], remoteBranches: [], tags: [], bisect: { good: [], skip: [] } };
  for (const line of stdout.split('\n')) {
    if (!line) continue;
    const [name, oid, peeled, type, peeledType, upstream, track] = line.split('\x1f');
    const target = peeled || oid;
    const targetType = peeledType || type;
    if (name.startsWith('refs/heads/')) {
      refs.branches.push({
        name: name.slice(11),
        oid,
        ...(upstream ? { upstream, ...parseTrack(track) } : {}),
      });
    } else if (name.startsWith('refs/remotes/')) {
      if (name.endsWith('/HEAD')) continue; // symbolic pointer to the remote's default branch
      refs.remoteBranches.push({ name: name.slice(13), oid });
    } else if (name.startsWith('refs/tags/')) {
      if (targetType !== 'commit') continue;
      refs.tags.push({ name: name.slice(10), oid: target });
    } else if (name === 'refs/bisect/bad') {
      refs.bisect.bad = oid;
    } else if (name.startsWith('refs/bisect/good')) {
      refs.bisect.good.push(oid);
    } else if (name.startsWith('refs/bisect/skip')) {
      refs.bisect.skip.push(oid);
    }
  }
  return refs;
}

async function readStash(repo: RepoInfo): Promise<StashEntry[]> {
  const res = await git(['stash', 'list', '--format=%gd%x1f%H%x1f%gs'], { cwd: repo.root, allowFail: true });
  if (res.code !== 0) return [];
  return res.stdout
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [ref, oid, message] = l.split('\x1f');
      return { ref, oid, message };
    });
}

export async function readCommits(
  repo: RepoInfo,
  head: Head,
  extraTips: string[],
  depth: number,
): Promise<{ commits: Commit[]; hasMore: boolean }> {
  const revs = ['--branches', '--remotes', '--tags'];
  if (head.oid) revs.push('HEAD');
  revs.push(...extraTips);
  const res = await git(
    ['log', '--topo-order', '-z', '--ignore-missing', `--format=%H%x1f%P%x1f%an%x1f%at%x1f%s`, `-n`, String(depth + 1), ...revs, '--'],
    { cwd: repo.root, allowFail: true },
  );
  if (res.code !== 0) {
    // A recoverable commit may have been garbage collected; never let that blank the graph.
    if (extraTips.length) return readCommits(repo, head, [], depth);
    return { commits: [], hasMore: false };
  }
  const commits: Commit[] = [];
  for (const rec of res.stdout.split('\0')) {
    const r = rec.replace(/^\n/, '');
    if (!r) continue;
    const [oid, parents, author, time, subject] = r.split('\x1f');
    commits.push({ oid, parents: parents ? parents.split(' ') : [], author, time: Number(time), subject: subject ?? '' });
  }
  const hasMore = commits.length > depth;
  return { commits: commits.slice(0, depth), hasMore };
}

interface StatusResult {
  staged: FileEntry[];
  unstaged: FileEntry[];
  untracked: FileEntry[];
  conflicted: FileEntry[];
  upstream?: string;
  ahead?: number;
  behind?: number;
}

const STATUS_CHARS = new Set(['M', 'A', 'D', 'R', 'C', 'T']);

/** Parse `git status --porcelain=v2 -z --branch`. Exported for tests. */
export function parseStatus(out: string): StatusResult {
  const r: StatusResult = { staged: [], unstaged: [], untracked: [], conflicted: [] };
  const parts = out.split('\0');
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!p) continue;
    if (p.startsWith('# ')) {
      if (p.startsWith('# branch.upstream ')) r.upstream = p.slice(18);
      const ab = /^# branch\.ab \+(\d+) -(\d+)/.exec(p);
      if (ab) {
        r.ahead = Number(ab[1]);
        r.behind = Number(ab[2]);
      }
      continue;
    }
    const type = p[0];
    if (type === '?') {
      r.untracked.push({ path: p.slice(2), status: '?' });
    } else if (type === '1' || type === '2') {
      // 1 XY sub mH mI mW hH hI path
      // 2 XY sub mH mI mW hH hI Xscore path\0origPath
      const fields = p.split(' ');
      const xy = fields[1];
      const nFields = type === '1' ? 8 : 9;
      const filePath = fields.slice(nFields).join(' ');
      let origPath: string | undefined;
      if (type === '2') origPath = parts[++i];
      const x = xy[0];
      const y = xy[1];
      if (STATUS_CHARS.has(x)) r.staged.push({ path: filePath, status: x as FileStatus, ...(origPath && x !== 'M' ? { origPath } : {}) });
      if (STATUS_CHARS.has(y)) r.unstaged.push({ path: filePath, status: y as FileStatus, ...(origPath && y !== 'M' && x === '.' ? { origPath } : {}) });
    } else if (type === 'u') {
      // u XY sub m1 m2 m3 mW h1 h2 h3 path
      const fields = p.split(' ');
      r.conflicted.push({ path: fields.slice(10).join(' '), status: 'U' });
    }
  }
  return r;
}

/** Parse `git diff --numstat -z`. */
export function parseNumstat(out: string): Map<string, { added?: number; removed?: number; binary?: boolean }> {
  const m = new Map<string, { added?: number; removed?: number; binary?: boolean }>();
  const parts = out.split('\0');
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i].replace(/^\n/, '');
    if (!p) continue;
    const [a, d, file] = p.split('\t');
    let name = file;
    if (file === '') {
      // rename: "a\td\t\0old\0new"
      i++;
      name = parts[++i];
    }
    if (a === '-') m.set(name, { binary: true });
    else m.set(name, { added: Number(a), removed: Number(d) });
  }
  return m;
}

const NUMSTAT_LIMIT = 2000;

async function readStatus(repo: RepoInfo, hasHead: boolean): Promise<StatusResult> {
  const { stdout } = await git(['status', '--porcelain=v2', '-z', '--branch', '--untracked-files=normal', '--ignore-submodules=dirty'], { cwd: repo.root });
  const r = parseStatus(stdout);
  const tasks: Promise<void>[] = [];
  if (r.unstaged.length > 0 && r.unstaged.length < NUMSTAT_LIMIT) {
    tasks.push(
      git(['diff', '--numstat', '-z', '--no-ext-diff', '--no-textconv', '-M'], { cwd: repo.root, allowFail: true }).then((res) => {
        const m = parseNumstat(res.stdout);
        for (const f of r.unstaged) Object.assign(f, m.get(f.path));
      }),
    );
  }
  if (hasHead && r.staged.length > 0 && r.staged.length < NUMSTAT_LIMIT) {
    tasks.push(
      git(['diff', '--cached', '--numstat', '-z', '--no-ext-diff', '--no-textconv', '-M'], { cwd: repo.root, allowFail: true }).then((res) => {
        const m = parseNumstat(res.stdout);
        for (const f of r.staged) Object.assign(f, m.get(f.path));
      }),
    );
  }
  await Promise.all(tasks);
  return r;
}

async function readOperation(repo: RepoInfo, refs: Refs, conflicts: string[]): Promise<Operation | null> {
  const g = (...p: string[]) => path.join(repo.gitDir, ...p);
  const rm = g('rebase-merge');
  if (await exists(rm)) {
    const msgnum = Number(await readText(path.join(rm, 'msgnum')));
    const end = Number(await readText(path.join(rm, 'end')));
    return {
      kind: 'rebase',
      interactive: await exists(path.join(rm, 'interactive')),
      step: Number.isFinite(msgnum) && msgnum > 0 ? msgnum : undefined,
      total: Number.isFinite(end) && end > 0 ? end : undefined,
      onto: (await readText(path.join(rm, 'onto'))) ?? undefined,
      headName: ((await readText(path.join(rm, 'head-name'))) ?? '').replace(/^refs\/heads\//, '') || undefined,
      conflicts,
      continueCommand: 'git rebase --continue',
      abortCommand: 'git rebase --abort',
    };
  }
  const ra = g('rebase-apply');
  if (await exists(ra)) {
    const isAm = await exists(path.join(ra, 'applying'));
    const next = Number(await readText(path.join(ra, 'next')));
    const last = Number(await readText(path.join(ra, 'last')));
    return {
      kind: isAm ? 'am' : 'rebase',
      step: Number.isFinite(next) && next > 0 ? next : undefined,
      total: Number.isFinite(last) && last > 0 ? last : undefined,
      onto: (await readText(path.join(ra, 'onto'))) ?? undefined,
      headName: ((await readText(path.join(ra, 'head-name'))) ?? '').replace(/^refs\/heads\//, '') || undefined,
      conflicts,
      continueCommand: isAm ? 'git am --continue' : 'git rebase --continue',
      abortCommand: isAm ? 'git am --abort' : 'git rebase --abort',
    };
  }
  const mergeHead = await readText(g('MERGE_HEAD'));
  if (mergeHead) {
    return {
      kind: 'merge',
      mergeHeads: mergeHead.split('\n').filter(Boolean),
      conflicts,
      continueCommand: conflicts.length ? 'git add <files> && git commit' : 'git commit',
      abortCommand: 'git merge --abort',
    };
  }
  const cp = await readText(g('CHERRY_PICK_HEAD'));
  if (cp) {
    return { kind: 'cherry-pick', pickedOid: cp, conflicts, continueCommand: 'git cherry-pick --continue', abortCommand: 'git cherry-pick --abort' };
  }
  const rv = await readText(g('REVERT_HEAD'));
  if (rv) {
    return { kind: 'revert', pickedOid: rv, conflicts, continueCommand: 'git revert --continue', abortCommand: 'git revert --abort' };
  }
  if (await exists(g('BISECT_LOG'))) {
    return {
      kind: 'bisect',
      bisect: refs.bisect,
      conflicts,
      continueCommand: 'git bisect good   # or: git bisect bad',
      abortCommand: 'git bisect reset',
    };
  }
  return null;
}

async function readLastFetch(repo: RepoInfo): Promise<number | null> {
  try {
    const st = await fs.stat(path.join(repo.commonDir, 'FETCH_HEAD'));
    return st.mtimeMs;
  } catch {
    return null;
  }
}

async function readRemotes(repo: RepoInfo): Promise<string[]> {
  // Remote names are the folders under refs/remotes, plus any in packed-refs; the
  // remote-tracking branches already tell us which remotes have been fetched.
  try {
    return (await fs.readdir(path.join(repo.commonDir, 'refs', 'remotes'))).sort();
  } catch {
    return [];
  }
}

export interface SnapshotInput {
  repo: RepoInfo;
  id: number;
  depth: number;
  /** Commits that left every branch but should stay visible. */
  extraTips: string[];
}

/** The part of a snapshot that does not depend on session state. */
export type RawSnapshot = Omit<Snapshot, 'recoverable'>;

export async function takeSnapshot(input: SnapshotInput): Promise<RawSnapshot> {
  const { repo } = input;
  const head = await readHead(repo);
  const [refs, stash, status, lastFetch, remotes] = await Promise.all([
    readRefs(repo),
    readStash(repo),
    readStatus(repo, head.oid !== null),
    readLastFetch(repo),
    readRemotes(repo),
  ]);
  const [{ commits, hasMore }, operation] = await Promise.all([
    readCommits(repo, head, input.extraTips, input.depth),
    readOperation(repo, refs, status.conflicted.map((f) => f.path)),
  ]);
  return {
    id: input.id,
    takenAt: Date.now(),
    repo,
    head,
    branches: refs.branches,
    remoteBranches: refs.remoteBranches,
    tags: refs.tags,
    stash,
    commits,
    hasMoreHistory: hasMore,
    depth: input.depth,
    staged: status.staged,
    unstaged: status.unstaged,
    untracked: status.untracked,
    conflicted: status.conflicted,
    operation,
    lastFetch,
    remotes,
    upstream: status.upstream,
    ahead: status.ahead,
    behind: status.behind,
  };
}

/** Commits reachable from `tips` but from no branch, remote-tracking branch, tag or HEAD. */
export async function findUnreachable(repo: RepoInfo, tips: string[], hasHead: boolean, limit = 50): Promise<Commit[]> {
  if (tips.length === 0) return [];
  const args = ['log', '-z', '--ignore-missing', '--format=%H%x1f%P%x1f%an%x1f%at%x1f%s', '-n', String(limit), ...tips, '--not', '--branches', '--remotes', '--tags'];
  if (hasHead) args.push('HEAD');
  args.push('--');
  const res = await git(args, { cwd: repo.root, allowFail: true });
  if (res.code !== 0) return [];
  return res.stdout
    .split('\0')
    .map((r) => r.replace(/^\n/, ''))
    .filter(Boolean)
    .map((r) => {
      const [oid, parents, author, time, subject] = r.split('\x1f');
      return { oid, parents: parents ? parents.split(' ') : [], author, time: Number(time), subject: subject ?? '' };
    });
}

/** Count commits in `from..to` (capped). */
export async function countRange(repo: RepoInfo, from: string, to: string, cap = 1000): Promise<number> {
  const res = await git(['log', '--format=%H', '-n', String(cap), `${from}..${to}`, '--'], { cwd: repo.root, allowFail: true });
  if (res.code !== 0) return 0;
  return res.stdout.split('\n').filter(Boolean).length;
}

/** Commits in `from..to`, newest first (capped). */
export async function listRange(repo: RepoInfo, from: string | null, to: string, cap = 200): Promise<string[]> {
  const range = from ? `${from}..${to}` : to;
  const res = await git(['log', '--format=%H', '-n', String(cap), range, '--'], { cwd: repo.root, allowFail: true });
  if (res.code !== 0) return [];
  return res.stdout.split('\n').filter(Boolean);
}
