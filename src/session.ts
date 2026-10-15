// A watching session: keeps the latest snapshot, gathers evidence for each change,
// tracks commits that left every branch, and keeps the timeline for replay.
import { buildChange, detect, short, type Evidence } from './detect.js';
import { explain } from './explain/templates.js';
import { ReflogCursor, readReflogTail, isZeroOid, type ReflogEntry } from './reflog.js';
import { countRange, findUnreachable, readCommits, takeSnapshot, type RawSnapshot } from './snapshot.js';
import { git } from './git.js';
import type { Change, RecoverableCommit, RepoInfo, Snapshot } from './shared/types.js';

const MAX_RECOVERABLE = 50;
const MAX_TIMELINE = 200;
const EDIT_COALESCE_MS = 60_000;

export interface SessionOptions {
  depth: number;
}

export class Session {
  snapshot!: Snapshot;
  timeline: Change[] = [];
  private snapshots = new Map<number, Snapshot>();
  private nextSnapshotId = 1;
  private nextChangeId = 1;
  private cursor: ReflogCursor;
  private recoverable = new Map<string, RecoverableCommit>();
  private depth: number;
  private busy: Promise<unknown> = Promise.resolve();
  private changeFiles = new Map<number, string[]>();

  constructor(public repo: RepoInfo, opts: SessionOptions) {
    this.cursor = new ReflogCursor(repo.gitDir, repo.commonDir);
    this.depth = opts.depth;
  }

  /** Take the first snapshot and prime the reflog cursors. */
  async init(): Promise<Snapshot> {
    const raw = await takeSnapshot({ repo: this.repo, id: this.nextSnapshotId++, depth: this.depth, extraTips: [] });
    await this.primeCursors(raw);
    // Seed recoverable commits from the recent HEAD reflog: work that left every
    // branch before Git Mirror started is still worth showing.
    const tail = await readReflogTail(this.repo.gitDir, this.repo.commonDir, 'HEAD', 50);
    const seeds = [...new Set(tail.flatMap((e) => [e.old, e.new]).filter((o) => !isZeroOid(o)))];
    await this.updateRecoverable(raw, seeds, true);
    const snap = await this.finish(raw);
    const start = {
      id: this.nextChangeId++,
      kind: 'start' as const,
      at: Date.now(),
      beforeId: null,
      afterId: snap.id,
      evidence: [],
      fileMoves: [],
      refMoves: [],
      newCommits: [],
      orphaned: [],
      restored: [],
      explanation: explain({
        kind: 'start',
        branch: snap.head.kind === 'branch' ? snap.head.branch : undefined,
        to: short(snap.head.oid),
      }),
    };
    this.timeline.push(start);
    return snap;
  }

  /** Serialise refreshes so overlapping file events never interleave. */
  refresh(): Promise<{ change: Change; previous: Snapshot; replacesId?: number } | null> {
    const run = this.busy.then(() => this.doRefresh());
    this.busy = run.catch(() => undefined);
    return run;
  }

  async loadMoreHistory(step = 50): Promise<Snapshot> {
    const run = this.busy.then(async () => {
      this.depth += step;
      const { commits, hasMore } = await readCommits(this.repo, this.snapshot.head, [...this.recoverable.keys()], this.depth);
      const snap: Snapshot = { ...this.snapshot, commits, hasMoreHistory: hasMore, depth: this.depth };
      this.snapshot = snap;
      this.snapshots.set(snap.id, snap);
      return snap;
    });
    this.busy = run.catch(() => undefined);
    return run;
  }

  getSnapshot(id: number): Snapshot | undefined {
    return this.snapshots.get(id);
  }

  private async primeCursors(raw: RawSnapshot): Promise<void> {
    await this.cursor.prime('HEAD');
    await Promise.all([
      ...raw.branches.map((b) => this.cursor.prime(`refs/heads/${b.name}`)),
      ...raw.remoteBranches.map((b) => this.cursor.prime(`refs/remotes/${b.name}`)),
    ]);
  }

  private async readEntries(prev: RawSnapshot, next: RawSnapshot): Promise<Pick<Evidence, 'head' | 'branches' | 'remotes'>> {
    const head = await this.cursor.readNew('HEAD');
    const branches = new Map<string, ReflogEntry[]>();
    const remotes = new Map<string, ReflogEntry[]>();
    const prevBranches = new Set(prev.branches.map((b) => b.name));
    const prevRemotes = new Set(prev.remoteBranches.map((b) => b.name));
    for (const b of next.branches) {
      const ref = `refs/heads/${b.name}`;
      // A branch we have not seen before: its whole (short) log is new.
      if (!prevBranches.has(b.name)) this.cursor.forget(ref);
      const list = prevBranches.has(b.name) ? await this.cursor.readNew(ref) : await this.readAllAndPrime(ref);
      if (list.length) branches.set(b.name, list);
    }
    for (const b of next.remoteBranches) {
      const ref = `refs/remotes/${b.name}`;
      const list = prevRemotes.has(b.name) ? await this.cursor.readNew(ref) : await this.readAllAndPrime(ref);
      if (list.length) remotes.set(b.name, list);
    }
    for (const b of prev.branches) if (!next.branches.some((n) => n.name === b.name)) this.cursor.forget(`refs/heads/${b.name}`);
    return { head, branches, remotes };
  }

  private async readAllAndPrime(ref: string): Promise<ReflogEntry[]> {
    const all = (await readReflogTail(this.repo.gitDir, this.repo.commonDir, ref, 20)).reverse();
    await this.cursor.prime(ref);
    return all;
  }

  private tipsOf(s: RawSnapshot): string[] {
    const tips = new Set<string>();
    for (const b of s.branches) tips.add(b.oid);
    for (const b of s.remoteBranches) tips.add(b.oid);
    for (const t of s.tags) tips.add(t.oid);
    if (s.head.oid) tips.add(s.head.oid);
    return [...tips];
  }

  /** Recompute which commits are on no branch. Returns which ones are newly orphaned or restored. */
  private async updateRecoverable(next: RawSnapshot, candidates: string[], initial = false): Promise<{ orphaned: string[]; restored: string[] }> {
    const before = new Set(this.recoverable.keys());
    const all = [...new Set([...candidates, ...before])];
    const unreachable = await findUnreachable(this.repo, all, next.head.oid !== null, MAX_RECOVERABLE);
    const reflog = await readReflogTail(this.repo.gitDir, this.repo.commonDir, 'HEAD', 200);
    const now = Date.now();
    const nextMap = new Map<string, RecoverableCommit>();
    for (const c of unreachable) {
      const prevEntry = this.recoverable.get(c.oid);
      const idx = reflog.findIndex((e) => e.new === c.oid);
      nextMap.set(c.oid, {
        oid: c.oid,
        subject: c.subject,
        leftAt: prevEntry?.leftAt ?? (initial ? 0 : now),
        reflogRef: idx >= 0 ? `HEAD@{${idx}}` : undefined,
        restoreCommand: `git branch recovered-${short(c.oid)} ${short(c.oid)}`,
      });
    }
    this.recoverable = nextMap;
    const orphaned = [...nextMap.keys()].filter((o) => !before.has(o));
    const restored = [...before].filter((o) => !nextMap.has(o) && this.tipsReach(next, o));
    return { orphaned, restored };
  }

  private tipsReach(next: RawSnapshot, oid: string): boolean {
    // A commit that is no longer unreachable either came back onto a branch or was garbage collected.
    return next.commits.some((c) => c.oid === oid);
  }

  /** Attach session state (recoverable commits) and make sure they are in the commit window. */
  private async finish(raw: RawSnapshot): Promise<Snapshot> {
    const extra = [...this.recoverable.keys()];
    let commits = raw.commits;
    let hasMore = raw.hasMoreHistory;
    if (extra.some((o) => !commits.some((c) => c.oid === o))) {
      const r = await readCommits(this.repo, raw.head, extra, this.depth);
      commits = r.commits;
      hasMore = r.hasMore;
    }
    // Recoverable commits are tracked oldest-left-last; show newest first.
    const recoverable = [...this.recoverable.values()].sort((a, b) => b.leftAt - a.leftAt);
    const snap: Snapshot = { ...raw, commits, hasMoreHistory: hasMore, recoverable };
    this.snapshot = snap;
    this.snapshots.set(snap.id, snap);
    return snap;
  }

  private async bisectRemaining(raw: RawSnapshot): Promise<number | undefined> {
    const b = raw.operation?.bisect;
    if (!b?.bad || b.good.length === 0) return undefined;
    const res = await git(['log', '--format=%H', '-n', '5000', b.bad, '--not', ...b.good, '--'], { cwd: this.repo.root, allowFail: true });
    const n = res.stdout.split('\n').filter(Boolean).length;
    // The bad commit itself is in the range; when it is the only one left it is the first bad commit.
    return Math.max(0, n - 1);
  }

  private async newCommits(prev: RawSnapshot, next: RawSnapshot): Promise<string[]> {
    const prevTips = new Set([...this.tipsOf(prev), ...this.recoverable.keys()]);
    const fresh = this.tipsOf(next).filter((t) => !prevTips.has(t));
    if (fresh.length === 0) return [];
    const res = await git(['log', '--format=%H', '-n', '500', '--ignore-missing', ...fresh, '--not', ...prevTips, '--'], { cwd: this.repo.root, allowFail: true });
    return res.stdout.split('\n').filter(Boolean);
  }

  private async doRefresh(): Promise<{ change: Change; previous: Snapshot; replacesId?: number } | null> {
    const prev = this.snapshot;
    const raw = await takeSnapshot({ repo: this.repo, id: this.nextSnapshotId, depth: this.depth, extraTips: [...this.recoverable.keys()] });
    const entries = await this.readEntries(prev, raw);

    // Old positions of anything that moved are candidates for "left every branch".
    const candidates = new Set<string>();
    const nextTips = new Set(this.tipsOf(raw));
    for (const t of this.tipsOf(prev)) if (!nextTips.has(t)) candidates.add(t);
    for (const e of [...entries.head, ...[...entries.branches.values()].flat()]) {
      if (!isZeroOid(e.old)) candidates.add(e.old);
      if (!isZeroOid(e.new)) candidates.add(e.new);
    }
    const [{ orphaned, restored }, newCommits, bisectRemaining] = await Promise.all([
      this.updateRecoverable(raw, [...candidates]),
      this.newCommits(prev, raw),
      raw.operation?.kind === 'bisect' ? this.bisectRemaining(raw) : Promise.resolve(undefined),
    ]);

    // Commit counts for the ranges the explanations mention.
    const rangeCounts = new Map<string, number>();
    const ranges: [string, string][] = [];
    if (entries.head.length) ranges.push([entries.head[0].old, entries.head[entries.head.length - 1].new]);
    for (const b of raw.branches) {
      const p = prev.branches.find((x) => x.name === b.name);
      if (p && p.oid !== b.oid) ranges.push([p.oid, b.oid]);
    }
    for (const b of raw.remoteBranches) {
      const p = prev.remoteBranches.find((x) => x.name === b.name);
      if (p && p.oid !== b.oid) ranges.push([p.oid, b.oid]);
    }
    await Promise.all(
      ranges
        .filter(([a, b]) => !isZeroOid(a) && !isZeroOid(b))
        .map(async ([a, b]) => rangeCounts.set(`${a}..${b}`, await countRange(this.repo, a, b))),
    );

    const ev: Evidence = { ...entries, orphaned, restored, newCommits, rangeCounts, bisectRemaining };
    const detected = detect({ prev, next: raw, ev });
    // Fetch counts are the commits that are new anywhere, not per-branch ranges.
    if (detected?.kind === 'fetch' && !detected.facts.upToDate) {
      detected.facts.count = newCommits.length;
    }

    const changedState = detected !== null || orphaned.length > 0 || restored.length > 0 || this.visiblyDifferent(prev, raw);
    if (!changedState) return null;

    this.nextSnapshotId++;
    const snap = await this.finish(raw);
    if (!detected) {
      // Something visible changed (for example the commit window) but there is nothing to explain.
      return null;
    }
    const change = buildChange(this.nextChangeId++, detected, prev, snap, ev);
    let replacesId: number | undefined;
    const last = this.timeline[this.timeline.length - 1];
    const files = detected.facts.files ?? [];
    this.changeFiles.set(change.id, files);
    if (change.kind === 'edit' && last?.kind === 'edit' && change.at - last.at < EDIT_COALESCE_MS) {
      // Keep one "edited" entry for a burst of saves, with the earliest before-state.
      replacesId = last.id;
      change.beforeId = last.beforeId;
      const merged = [...new Set([...(this.changeFiles.get(last.id) ?? []), ...files])];
      this.changeFiles.set(change.id, merged);
      change.explanation = explain({ kind: 'edit', files: merged });
      this.timeline.pop();
    }
    this.timeline.push(change);
    if (this.timeline.length > MAX_TIMELINE) this.timeline.splice(0, this.timeline.length - MAX_TIMELINE);
    this.pruneSnapshots();
    return { change, previous: prev, replacesId };
  }

  private visiblyDifferent(a: RawSnapshot, b: RawSnapshot): boolean {
    const key = (s: RawSnapshot) =>
      JSON.stringify([s.head, s.branches, s.remoteBranches, s.tags, s.stash.map((x) => x.oid), s.staged, s.unstaged, s.untracked, s.conflicted, s.operation, s.lastFetch]);
    return key(a) !== key(b);
  }

  private pruneSnapshots(): void {
    const keep = new Set<number>([this.snapshot.id]);
    for (const c of this.timeline.slice(-100)) {
      if (c.beforeId !== null) keep.add(c.beforeId);
      keep.add(c.afterId);
    }
    for (const id of this.snapshots.keys()) if (!keep.has(id)) this.snapshots.delete(id);
  }
}
