// Lays out a commit window as lanes and rows, and collapses long straight runs.
// Pure functions shared by the page and the tests.
import type { Commit, Oid } from './types.js';

export interface Node {
  oid: Oid;
  row: number; // index in the commit list
  lane: number;
}

export interface Edge {
  from: Oid; // child
  to: Oid | null; // parent, or null when the parent is below the window
  fromLane: number;
  toLane: number;
  fromRow: number;
  toRow: number; // commits.length when the parent is below the window
  merge: boolean; // a second (or later) parent
}

export interface Layout {
  nodes: Map<Oid, Node>;
  edges: Edge[];
  laneCount: number;
}

export function layoutGraph(commits: Commit[]): Layout {
  const lanes: (Oid | null)[] = [];
  const nodes = new Map<Oid, Node>();
  const rowOf = new Map<Oid, number>();
  commits.forEach((c, i) => rowOf.set(c.oid, i));
  // Lane assigned to each pending parent edge: child -> parent -> lane.
  const pending: { from: Oid; to: Oid; fromLane: number; fromRow: number; merge: boolean }[] = [];

  const freeLane = (): number => {
    const i = lanes.indexOf(null);
    if (i >= 0) return i;
    lanes.push(null);
    return lanes.length - 1;
  };

  commits.forEach((c, row) => {
    let lane = lanes.indexOf(c.oid);
    if (lane === -1) lane = freeLane();
    // Any other lane that was heading for this commit ends here.
    for (let i = 0; i < lanes.length; i++) if (i !== lane && lanes[i] === c.oid) lanes[i] = null;
    nodes.set(c.oid, { oid: c.oid, row, lane });

    const [first, ...rest] = c.parents;
    lanes[lane] = first ?? null;
    if (first) pending.push({ from: c.oid, to: first, fromLane: lane, fromRow: row, merge: false });
    for (const p of rest) {
      if (!lanes.includes(p)) lanes[freeLane()] = p;
      pending.push({ from: c.oid, to: p, fromLane: lane, fromRow: row, merge: true });
    }
    // Trim trailing empty lanes so the graph stays narrow.
    while (lanes.length && lanes[lanes.length - 1] === null) lanes.pop();
  });

  let laneCount = 1;
  for (const n of nodes.values()) laneCount = Math.max(laneCount, n.lane + 1);

  const edges: Edge[] = pending.map((p) => {
    const parent = nodes.get(p.to);
    if (parent) {
      return { from: p.from, to: p.to, fromLane: p.fromLane, toLane: parent.lane, fromRow: p.fromRow, toRow: parent.row, merge: p.merge };
    }
    // Parent is older than the window: run the edge off the bottom in the lane it would use.
    const lane = p.merge ? p.fromLane + 1 : p.fromLane;
    laneCount = Math.max(laneCount, lane + 1);
    return { from: p.from, to: null, fromLane: p.fromLane, toLane: lane, fromRow: p.fromRow, toRow: commits.length, merge: p.merge };
  });

  return { nodes, edges, laneCount };
}

export interface CollapsedRun {
  id: string; // oid of the first hidden commit
  start: number; // first hidden row
  end: number; // last hidden row (inclusive)
}

/**
 * Find long runs of "boring" commits (one parent, one child, no labels, nothing
 * happening) that can be shown as a single "… N commits" row.
 */
export function findCollapsibleRuns(
  commits: Commit[],
  layout: Layout,
  keep: (oid: Oid) => boolean,
  minRun = 8,
  margin = 2,
): CollapsedRun[] {
  const childCount = new Map<Oid, number>();
  for (const c of commits) for (const p of c.parents) childCount.set(p, (childCount.get(p) ?? 0) + 1);
  // Rows where more than one lane is active cannot be collapsed without hiding structure.
  const activeLanes = new Array(commits.length).fill(0);
  for (const e of layout.edges) {
    for (let r = e.fromRow + 1; r < Math.min(e.toRow, commits.length); r++) activeLanes[r]++;
  }
  const boring = commits.map(
    (c, i) => c.parents.length === 1 && (childCount.get(c.oid) ?? 0) <= 1 && !keep(c.oid) && activeLanes[i] <= 1,
  );
  const runs: CollapsedRun[] = [];
  let i = 0;
  while (i < commits.length) {
    if (!boring[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < commits.length && boring[j + 1]) j++;
    const start = i + margin;
    const end = j - margin;
    if (end - start + 1 >= minRun - 2 * margin && end >= start) runs.push({ id: commits[start].oid, start, end });
    i = j + 1;
  }
  return runs;
}

/** Map each commit row to a display row, given which runs are collapsed. */
export function displayRows(count: number, collapsed: CollapsedRun[]): { rowY: number[]; total: number; runRow: Map<string, number> } {
  const rowY = new Array<number>(count + 1);
  const runRow = new Map<string, number>();
  let y = 0;
  let r = 0;
  const sorted = [...collapsed].sort((a, b) => a.start - b.start);
  let k = 0;
  while (r < count) {
    const run = sorted[k];
    if (run && r === run.start) {
      for (let x = run.start; x <= run.end; x++) rowY[x] = y;
      runRow.set(run.id, y);
      y++;
      r = run.end + 1;
      k++;
      continue;
    }
    rowY[r] = y;
    y++;
    r++;
  }
  rowY[count] = y; // edges leaving the window
  return { rowY, total: y, runRow };
}

/** Commits reachable from `tips` inside the window. */
export function reachable(commits: Commit[], tips: Iterable<Oid>): Set<Oid> {
  const byOid = new Map(commits.map((c) => [c.oid, c]));
  const seen = new Set<Oid>();
  const stack = [...tips];
  while (stack.length) {
    const o = stack.pop()!;
    if (seen.has(o)) continue;
    const c = byOid.get(o);
    if (!c) continue;
    seen.add(o);
    stack.push(...c.parents);
  }
  return seen;
}
