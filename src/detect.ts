// Names a change by comparing two snapshots and reading the evidence Git recorded:
// reflog messages, operation state files, FETCH_HEAD and the stash. When the
// evidence does not match a known pattern the change is described neutrally.
import type { ReflogEntry } from './reflog.js';
import { explain, type Facts } from './explain/templates.js';
import type {
  Area,
  BranchRef,
  Change,
  ChangeKind,
  FileMove,
  RefMove,
  Snapshot,
} from './shared/types.js';
import type { RawSnapshot } from './snapshot.js';

export const short = (oid: string | null | undefined): string => (oid ? oid.slice(0, 7) : '—');

export interface Evidence {
  head: ReflogEntry[]; // new HEAD reflog entries, oldest first
  branches: Map<string, ReflogEntry[]>; // "main" -> new entries
  remotes: Map<string, ReflogEntry[]>; // "origin/main" -> new entries
  orphaned: string[]; // commits that just left every branch
  restored: string[];
  newCommits: string[]; // commits newly reachable from a branch/HEAD
  rangeCounts: Map<string, number>; // "old..new" -> count
  bisectRemaining?: number;
}

export interface DetectInput {
  prev: RawSnapshot;
  next: RawSnapshot;
  ev: Evidence;
}

// ---- file moves -------------------------------------------------------------

type AreaSet = Set<Area>;

function areasByPath(s: RawSnapshot): Map<string, AreaSet> {
  const m = new Map<string, AreaSet>();
  const add = (p: string, a: Area) => {
    if (!m.has(p)) m.set(p, new Set());
    m.get(p)!.add(a);
  };
  s.untracked.forEach((f) => add(f.path, 'untracked'));
  s.unstaged.forEach((f) => add(f.path, 'unstaged'));
  s.staged.forEach((f) => add(f.path, 'staged'));
  s.conflicted.forEach((f) => add(f.path, 'conflicted'));
  return m;
}

function fileSig(s: RawSnapshot): Map<string, string> {
  const m = new Map<string, string>();
  for (const [list, area] of [
    [s.untracked, 'untracked'],
    [s.unstaged, 'unstaged'],
    [s.staged, 'staged'],
    [s.conflicted, 'conflicted'],
  ] as const) {
    for (const f of list) m.set(`${area}:${f.path}`, `${f.status}:${f.added ?? ''}:${f.removed ?? ''}`);
  }
  return m;
}

export function computeFileMoves(prev: RawSnapshot, next: RawSnapshot, committed: boolean): { moves: FileMove[]; edited: string[] } {
  const a = areasByPath(prev);
  const b = areasByPath(next);
  const moves: FileMove[] = [];
  const edited: string[] = [];
  const paths = new Set([...a.keys(), ...b.keys()]);
  const sigA = fileSig(prev);
  const sigB = fileSig(next);
  for (const p of [...paths].sort()) {
    const was = a.get(p) ?? new Set<Area>();
    const now = b.get(p) ?? new Set<Area>();
    const wasWork = was.has('unstaged') || was.has('untracked');
    const nowWork = now.has('unstaged') || now.has('untracked');
    const wasStaged = was.has('staged');
    const nowStaged = now.has('staged');
    const wasConf = was.has('conflicted');
    const nowConf = now.has('conflicted');

    if (!was.size && now.size) {
      // Newly appeared.
      if (nowConf) moves.push({ path: p, from: 'new', to: 'conflicted' });
      else if (nowStaged && !nowWork) moves.push({ path: p, from: 'new', to: 'staged' });
      else {
        moves.push({ path: p, from: 'new', to: now.has('untracked') ? 'untracked' : 'unstaged' });
        edited.push(p);
      }
      continue;
    }
    if (was.size && !now.size) {
      moves.push({ path: p, from: wasConf ? 'conflicted' : wasStaged ? 'staged' : was.has('untracked') ? 'untracked' : 'unstaged', to: committed && (wasStaged || wasConf || wasWork) ? 'committed' : 'gone' });
      continue;
    }
    if (wasConf && !nowConf) {
      moves.push({ path: p, from: 'conflicted', to: nowStaged ? 'staged' : 'unstaged' });
      continue;
    }
    if (!wasConf && nowConf) {
      moves.push({ path: p, from: wasStaged ? 'staged' : 'unstaged', to: 'conflicted' });
      continue;
    }
    if (wasWork && !wasStaged && nowStaged) {
      moves.push({ path: p, from: was.has('untracked') ? 'untracked' : 'unstaged', to: 'staged' });
      continue;
    }
    if (wasStaged && !nowStaged && nowWork) {
      moves.push({ path: p, from: 'staged', to: now.has('untracked') ? 'untracked' : 'unstaged' });
      continue;
    }
    if (wasStaged && nowStaged && wasWork && !nowWork) {
      // The rest of a partly staged file was staged, or its unstaged part was discarded.
      const staySame = sigA.get(`staged:${p}`) === sigB.get(`staged:${p}`);
      moves.push({ path: p, from: 'unstaged', to: staySame ? 'gone' : 'staged' });
      continue;
    }
    if (wasWork && wasStaged === false && nowWork && nowStaged) {
      moves.push({ path: p, from: 'unstaged', to: 'staged' }); // partial stage (git add -p)
      continue;
    }
    if (wasWork && wasStaged && nowWork && nowStaged) {
      // Still split between areas; did either half change?
      if (sigA.get(`staged:${p}`) !== sigB.get(`staged:${p}`)) moves.push({ path: p, from: 'unstaged', to: 'staged' });
      else if (sigA.get(`unstaged:${p}`) !== sigB.get(`unstaged:${p}`)) edited.push(p);
      continue;
    }
    if (wasWork && nowWork && sigA.get(`unstaged:${p}`) !== sigB.get(`unstaged:${p}`)) {
      edited.push(p);
      continue;
    }
    if (wasWork && nowWork && sigA.get(`untracked:${p}`) !== sigB.get(`untracked:${p}`)) {
      edited.push(p);
    }
  }
  return { moves, edited };
}

// ---- ref moves --------------------------------------------------------------

function refMap(list: { name: string; oid: string }[]): Map<string, string> {
  return new Map(list.map((r) => [r.name, r.oid]));
}

export function computeRefMoves(prev: RawSnapshot, next: RawSnapshot): RefMove[] {
  const moves: RefMove[] = [];
  const diff = (a: Map<string, string>, b: Map<string, string>, prefix: string) => {
    for (const name of new Set([...a.keys(), ...b.keys()])) {
      const from = a.get(name) ?? null;
      const to = b.get(name) ?? null;
      if (from !== to) moves.push({ name: prefix + name, from, to });
    }
  };
  diff(refMap(prev.branches), refMap(next.branches), '');
  diff(refMap(prev.remoteBranches), refMap(next.remoteBranches), 'remote:');
  diff(refMap(prev.tags), refMap(next.tags), 'tag:');
  const hp = prev.head.oid;
  const hn = next.head.oid;
  const hpName = prev.head.kind === 'branch' ? prev.head.branch : null;
  const hnName = next.head.kind === 'branch' ? next.head.branch : null;
  if (hp !== hn || hpName !== hnName) moves.push({ name: 'HEAD', from: hp, to: hn });
  return moves;
}

// ---- classification ---------------------------------------------------------

function inferResetMode(prev: RawSnapshot, next: RawSnapshot, moved: boolean): 'soft' | 'mixed' | 'hard' | undefined {
  const stagedNow = next.staged.length > 0;
  const workNow = next.unstaged.length > 0 || next.untracked.length > prev.untracked.length;
  const dirtyBefore = prev.staged.length + prev.unstaged.length > 0;
  if (stagedNow) return moved ? 'soft' : undefined;
  if (workNow) return 'mixed';
  if (dirtyBefore || moved) return 'hard';
  return undefined;
}

const HEAD_PATTERNS: [RegExp, ChangeKind][] = [
  [/^commit \(initial\):/, 'commit-initial'],
  [/^commit \(amend\):/, 'amend'],
  [/^commit \(merge\):/, 'merge-commit'],
  [/^commit( \(.*\))?:/, 'commit'],
  [/^pull\b/, 'pull'],
  [/^rebase( -i| -m)? \(abort\)/, 'rebase-abort'],
  [/^rebase/, 'rebase'],
  [/^merge .*: Fast-forward/i, 'fast-forward'],
  [/^merge /, 'merge'],
  [/^cherry-pick/, 'cherry-pick'],
  [/^revert/, 'revert'],
  [/^reset: moving to/, 'reset'],
  [/^checkout: moving from/, 'switch'],
];

export function headKind(message: string): ChangeKind | null {
  for (const [re, kind] of HEAD_PATTERNS) if (re.test(message)) return kind;
  return null;
}

function branchName(s: RawSnapshot): string | undefined {
  return s.head.kind === 'branch' ? s.head.branch : undefined;
}

function subjectOf(s: RawSnapshot, oid: string | null | undefined): string | undefined {
  return oid ? s.commits.find((c) => c.oid === oid)?.subject : undefined;
}

function upstreamOf(s: RawSnapshot, branch: string | undefined): BranchRef | undefined {
  if (!branch) return undefined;
  const b = s.branches.find((x) => x.name === branch);
  return b?.upstream ? s.remoteBranches.find((r) => r.name === b.upstream) : undefined;
}

export interface Detected {
  kind: ChangeKind;
  facts: Facts;
  evidence: string[];
  fileMoves: FileMove[];
  refMoves: RefMove[];
  groupedCount?: number;
}

/** Returns null when nothing visible changed. */
export function detect({ prev, next, ev }: DetectInput): Detected | null {
  const refMoves = computeRefMoves(prev, next);
  const evidence: string[] = [];
  const branch = branchName(next);
  const headFrom = prev.head.oid;
  const headTo = next.head.oid;
  const headMovedOrRenamed = refMoves.some((m) => m.name === 'HEAD');
  const committedSomething = ev.newCommits.length > 0 && headFrom !== headTo;
  const { moves: fileMoves, edited } = computeFileMoves(prev, next, committedSomething);

  const base: Facts = {
    kind: 'neutral',
    branch,
    from: short(headFrom),
    to: short(headTo),
    fromFull: headFrom ?? undefined,
    toFull: headTo ?? undefined,
    orphanCount: ev.orphaned.length,
    op: next.operation,
  };
  const result = (kind: ChangeKind, extra: Partial<Facts> = {}, groupedCount?: number): Detected => ({
    kind,
    facts: { ...base, ...extra, kind },
    evidence,
    fileMoves,
    refMoves,
    groupedCount,
  });

  for (const e of ev.head) evidence.push(`HEAD reflog: ${e.message}`);
  for (const [name, list] of ev.branches) for (const e of list) evidence.push(`${name} reflog: ${e.message}`);
  for (const [name, list] of ev.remotes) for (const e of list) evidence.push(`${name} reflog: ${e.message}`);

  const prevOp = prev.operation;
  const nextOp = next.operation;
  if (nextOp && (!prevOp || prevOp.kind !== nextOp.kind)) evidence.push(`state: ${nextOp.kind} in progress`);
  if (prevOp && !nextOp) evidence.push(`state: ${prevOp.kind} no longer in progress`);

  // 1. Operations in progress take priority: they explain HEAD moving around.
  if (nextOp?.kind === 'bisect' || (prevOp?.kind === 'bisect' && !nextOp)) {
    if (!nextOp) {
      return result('switch', {
        fromName: short(headFrom),
        toName: branch ?? short(headTo),
        moves: ['Bisect finished; back on your branch.'],
      });
    }
    const bad = nextOp.bisect?.bad;
    const firstBad = bad && ev.bisectRemaining === 0 ? short(bad) : undefined;
    return result('bisect', { bisectRemaining: ev.bisectRemaining, firstBad });
  }

  if (nextOp && (nextOp.kind === 'rebase' || nextOp.kind === 'am')) {
    const changedStep = !prevOp || prevOp.step !== nextOp.step || prevOp.conflicts.join() !== nextOp.conflicts.join() || headMovedOrRenamed;
    if (changedStep || fileMoves.length) return result('rebase-progress', {}, ev.newCommits.length || undefined);
  }

  if (nextOp?.kind === 'merge' && (!prevOp || prevOp.kind !== 'merge')) {
    return result('merge-conflict', { conflicts: nextOp.conflicts });
  }
  if ((nextOp?.kind === 'cherry-pick' || nextOp?.kind === 'revert') && (!prevOp || prevOp.kind !== nextOp.kind)) {
    return result('cherry-pick', { conflicts: nextOp.conflicts, subject: subjectOf(next, nextOp.pickedOid) });
  }

  // 2. Stash. `git stash push` also writes "reset: moving to HEAD" to the HEAD reflog.
  if (next.stash.length > prev.stash.length && next.stash[0]?.oid !== prev.stash[0]?.oid) {
    evidence.push(`stash: new entry ${next.stash[0].ref}`);
    return result('stash-push', { stashMessage: next.stash[0].message });
  }
  if (next.stash.length < prev.stash.length) {
    const gone = prev.stash.find((p) => !next.stash.some((n) => n.oid === p.oid)) ?? prev.stash[0];
    evidence.push(`stash: entry removed (${short(gone?.oid)})`);
    const applied = fileMoves.some((m) => m.from === 'new') || edited.length > 0 || next.unstaged.length + next.staged.length > prev.unstaged.length + prev.staged.length;
    return result(applied ? 'stash-pop' : 'stash-drop', { stashMessage: gone?.message, stashOid: gone?.oid });
  }

  // 3. The HEAD reflog names most commands directly.
  const headKinds = ev.head.map((e) => ({ e, k: headKind(e.message) })).filter((x) => x.k);
  if (headKinds.length) {
    const kinds = new Set(headKinds.map((x) => x.k!));
    const last = headKinds[headKinds.length - 1];
    const first = headKinds[0];
    const startOid = first.e.old;
    const endOid = last.e.new;
    const extra: Partial<Facts> = { from: short(startOid), to: short(endOid), fromFull: startOid, toFull: endOid };

    if (kinds.has('rebase-abort')) return result('rebase-abort', extra);
    if (kinds.has('pull')) {
      const up = upstreamOf(next, branch);
      const how = ev.head.some((e) => /rebase/.test(e.message)) ? 'rebased your commits on top' : ev.head.some((e) => /Fast-forward/i.test(e.message)) ? 'fast-forwarded' : 'merged them';
      return result('pull', { ...extra, remote: up?.name, target: how, count: ev.rangeCounts.get(`${startOid}..${endOid}`) });
    }
    if (kinds.has('rebase')) {
      if (nextOp) return result('rebase-progress', extra);
      const finish = [...ev.head].reverse().find((e) => /^rebase.*\((finish|start)\)/.test(e.message));
      const startEntry = ev.head.find((e) => /^rebase.*\(start\)/.test(e.message));
      const target = startEntry ? /checkout (.+)$/.exec(startEntry.message)?.[1] : undefined;
      // The branch's own reflog says where it was before the rebase.
      const branchEntries = branch ? ev.branches.get(branch) ?? [] : [];
      const branchFrom = branchEntries.find((e) => /^rebase/.test(e.message))?.old ?? startOid;
      const replayed = ev.head.filter((e) => /^rebase.*\((pick|reword|edit|squash|fixup|continue)\)/.test(e.message)).length;
      if (finish || !nextOp) {
        return result(
          'rebase',
          { ...extra, from: short(branchFrom), fromFull: branchFrom, target: target ? (/^[0-9a-f]{40}$/.test(target) ? short(target) : target) : undefined, count: replayed || ev.newCommits.length },
          replayed || ev.newCommits.length || undefined,
        );
      }
    }
    if (kinds.has('merge-commit')) return result('merge-commit', { ...extra, subject: subjectOf(next, endOid) });
    if (kinds.has('fast-forward')) {
      const target = /^merge (.+): Fast-forward/i.exec(last.e.message)?.[1];
      return result('fast-forward', { ...extra, target, count: ev.rangeCounts.get(`${startOid}..${endOid}`) });
    }
    if (kinds.has('merge')) {
      const target = /^merge ([^:]+):/.exec(last.e.message)?.[1];
      return result('merge', { ...extra, target, count: ev.rangeCounts.get(`${startOid}..${endOid}`) });
    }
    if (kinds.has('cherry-pick')) {
      const n = headKinds.filter((x) => x.k === 'cherry-pick').length;
      return result('cherry-pick', { ...extra, subject: subjectOf(next, endOid), count: n }, n > 1 ? n : undefined);
    }
    if (kinds.has('revert')) return result('revert', { ...extra, subject: subjectOf(next, endOid) });
    if (kinds.has('amend')) return result('amend', { ...extra, subject: subjectOf(next, endOid), files: fileMoves.filter((m) => m.to === 'committed').map((m) => m.path) });
    if (kinds.has('commit-initial')) return result('commit-initial', { ...extra, subject: subjectOf(next, endOid), files: fileMoves.filter((m) => m.to === 'committed').map((m) => m.path) });
    if (kinds.has('commit')) {
      const n = headKinds.filter((x) => x.k === 'commit').length;
      return result('commit', { ...extra, subject: subjectOf(next, endOid), files: fileMoves.filter((m) => m.to === 'committed').map((m) => m.path) }, n > 1 ? n : undefined);
    }
    if (kinds.has('reset')) {
      const moved = startOid !== endOid;
      const mode = inferResetMode(prev, next, moved);
      return result('reset', { ...extra, mode });
    }
    if (kinds.has('switch')) {
      const m = /^checkout: moving from (.+) to (.+)$/.exec(last.e.message);
      const fromName = m?.[1];
      const toName = m?.[2];
      const created = toName ? (ev.branches.get(toName) ?? []).some((e) => /^branch: Created/.test(e.message)) || (!prev.branches.some((b) => b.name === toName) && next.branches.some((b) => b.name === toName)) : false;
      return result('switch', { ...extra, fromName, toName, created });
    }
  }

  // 4. Merge concluded by hand (git commit while MERGE_HEAD existed) without reflog evidence above.
  if (prevOp && !nextOp && !committedSomething) {
    if (prevOp.kind === 'rebase') return result('rebase-abort');
    return result('operation-abort', { op: prevOp });
  }

  // 5. Remote-tracking branches: fetch or push.
  const remoteMoves = refMoves.filter((m) => m.name.startsWith('remote:'));
  const fetched = prev.lastFetch !== next.lastFetch && next.lastFetch !== null;
  const pushEntries = [...ev.remotes.entries()].filter(([, l]) => l.some((e) => /^update by push/.test(e.message)));
  if (pushEntries.length || (remoteMoves.length && !fetched && remoteMoves.every((m) => m.to && next.branches.some((b) => b.oid === m.to)))) {
    const [name] = pushEntries[0] ?? [remoteMoves[0].name.slice(7)];
    const mv = remoteMoves.find((m) => m.name === `remote:${name}`);
    const localBranch = next.branches.find((b) => b.upstream === name)?.name ?? name.split('/').slice(1).join('/');
    if (pushEntries.length) evidence.push(`remote-tracking ${name} updated by push`);
    return result('push', {
      remote: name,
      refName: localBranch,
      branch: localBranch,
      from: mv?.from ? short(mv.from) : undefined,
      to: short(mv?.to),
      count: mv?.from && mv.to ? ev.rangeCounts.get(`${mv.from}..${mv.to}`) : undefined,
    });
  }
  if (fetched || remoteMoves.length) {
    if (fetched) evidence.push('FETCH_HEAD updated');
    const remoteName = (remoteMoves[0]?.name.slice(7) ?? next.remotes[0] ?? 'origin').split('/')[0];
    if (!remoteMoves.length) return result('fetch', { upToDate: true, remoteName });
    const up = upstreamOf(next, branch);
    const primary = remoteMoves.find((m) => up && m.name === `remote:${up.name}`) ?? remoteMoves[0];
    let count = 0;
    for (const m of remoteMoves) if (m.to) count += m.from ? ev.rangeCounts.get(`${m.from}..${m.to}`) ?? 0 : ev.rangeCounts.get(`..${m.to}`) ?? 0;
    return result('fetch', {
      remote: primary.name.slice(7),
      remoteName,
      remoteCount: remoteMoves.length,
      from: primary.from ? short(primary.from) : undefined,
      to: short(primary.to),
      count,
      branch: up && primary.name === `remote:${up.name}` ? branch : undefined,
    });
  }

  // 6. Branch and tag labels.
  const branchMoves = refMoves.filter((m) => !m.name.includes(':') && m.name !== 'HEAD');
  for (const m of branchMoves) {
    const entries = ev.branches.get(m.name) ?? [];
    const renamed = entries.find((e) => /^[Bb]ranch: renamed refs\/heads\/(.+) to refs\/heads\/(.+)$/.test(e.message));
    if (renamed) {
      const mm = /renamed refs\/heads\/(.+) to refs\/heads\/(.+)$/.exec(renamed.message)!;
      return result('branch-rename', { oldName: mm[1], refName: mm[2], to: short(m.to) });
    }
  }
  const created = branchMoves.filter((m) => !m.from && m.to);
  const deleted = branchMoves.filter((m) => m.from && !m.to);
  if (created.length === 1 && deleted.length === 1 && created[0].to === deleted[0].from) {
    return result('branch-rename', { oldName: deleted[0].name, refName: created[0].name, to: short(created[0].to) });
  }
  if (created.length) return result('branch-create', { refName: created[0].name, to: short(created[0].to) });
  if (deleted.length) return result('branch-delete', { refName: deleted[0].name, from: short(deleted[0].from) });

  const tagMoves = refMoves.filter((m) => m.name.startsWith('tag:'));
  const tagCreated = tagMoves.find((m) => !m.from && m.to);
  if (tagCreated) return result('tag-create', { refName: tagCreated.name.slice(4), to: short(tagCreated.to) });
  const tagDeleted = tagMoves.find((m) => m.from && !m.to);
  if (tagDeleted) return result('tag-delete', { refName: tagDeleted.name.slice(4), from: short(tagDeleted.from) });

  // 7. HEAD or a branch moved with no reflog (core.logAllRefUpdates off, or update-ref).
  if (refMoves.length) {
    if (headMovedOrRenamed && headFrom && headTo && branchName(prev) === branch) {
      const c = next.commits.find((x) => x.oid === headTo);
      if (c && c.parents.length === 1 && c.parents[0] === headFrom && ev.newCommits.includes(headTo)) {
        evidence.push('new commit whose parent is the old HEAD');
        return result('commit', { subject: c.subject, files: fileMoves.filter((m) => m.to === 'committed').map((m) => m.path) });
      }
    }
    const lines = refMoves.map((m) => {
      const label = m.name.replace(/^remote:/, '').replace(/^tag:/, 'tag ');
      if (!m.from) return `${label} now points to ${short(m.to)}`;
      if (!m.to) return `${label} was removed (was ${short(m.from)})`;
      return `${label} moved from ${short(m.from)} to ${short(m.to)}`;
    });
    return result('neutral', { moves: lines });
  }

  // 8. Only files moved.
  if (fileMoves.length || edited.length) {
    const staged = fileMoves.filter((m) => m.to === 'staged').map((m) => m.path);
    const unstaged = fileMoves.filter((m) => m.from === 'staged' && (m.to === 'unstaged' || m.to === 'untracked')).map((m) => m.path);
    const gone = fileMoves.filter((m) => m.to === 'gone').map((m) => m.path);
    const newOnes = fileMoves.filter((m) => m.from === 'new' && m.to !== 'staged').map((m) => m.path);
    const editedAll = [...new Set([...edited, ...newOnes])];
    const groups = [staged, unstaged, gone].filter((g) => g.length).length;
    if (groups > 1) {
      const lines = [
        ...(staged.length ? [`Staged: ${staged.join(', ')}`] : []),
        ...(unstaged.length ? [`Unstaged: ${unstaged.join(', ')}`] : []),
        ...(gone.length ? [`Discarded: ${gone.join(', ')}`] : []),
      ];
      return result('stage-mixed', { moves: lines });
    }
    if (staged.length) return result('stage', { files: staged });
    if (unstaged.length) return result('unstage', { files: unstaged });
    if (gone.length) {
      const discardedStaged = fileMoves.some((m) => m.to === 'gone' && m.from === 'staged');
      return result('discard', { files: gone, discardedStaged });
    }
    if (editedAll.length) return result('edit', { files: editedAll });
  }

  return null;
}

export function buildChange(id: number, d: Detected, prev: Snapshot | null, next: Snapshot, ev: Evidence): Change {
  return {
    id,
    kind: d.kind,
    at: Date.now(),
    beforeId: prev?.id ?? null,
    afterId: next.id,
    evidence: d.evidence,
    fileMoves: d.fileMoves,
    refMoves: d.refMoves,
    newCommits: ev.newCommits,
    orphaned: ev.orphaned,
    restored: ev.restored,
    groupedCount: d.groupedCount,
    explanation: explain(d.facts),
  };
}
