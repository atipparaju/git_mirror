// The history graph: commits in lanes, newest at the top. Rows, nodes and labels are
// keyed by commit id or ref name and positioned absolutely, so when the state
// changes they slide to their new places with a CSS transition.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Change, Commit, Snapshot } from '../../src/shared/types';
import { displayRows, findCollapsibleRuns, layoutGraph, reachable, type CollapsedRun } from '../../src/shared/layout';
import { commitAge, copyText, short } from './util';

// Retro palette: ink first, then muted print colours that stay readable on paper.
const LANE_COLORS = ['#202020', '#2F5FD0', '#D2541B', '#0E7C74', '#8A3FB0', '#2F7D32', '#B3306A', '#6B6B00'];
const laneColor = (l: number) => LANE_COLORS[l % LANE_COLORS.length];

// Labels are positioned absolutely (so they can slide), which means we need their
// widths up front. Measure with the real font rather than guessing.
let measureCtx: CanvasRenderingContext2D | null = null;
function textWidth(text: string, px: number): number {
  measureCtx ??= document.createElement('canvas').getContext('2d');
  if (!measureCtx) return text.length * px * 0.62;
  measureCtx.font = `600 ${px}px "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
  return measureCtx.measureText(text).width;
}

interface RefLabel {
  key: string;
  text: string;
  cls: string;
  oid: string;
}

function refLabels(s: Snapshot): RefLabel[] {
  const out: RefLabel[] = [];
  const headBranch = s.head.kind === 'branch' ? s.head.branch : null;
  if (s.head.kind === 'detached') out.push({ key: 'HEAD', text: 'HEAD', cls: 'head', oid: s.head.oid });
  for (const b of s.branches) {
    const current = b.name === headBranch;
    out.push({ key: `b:${b.name}`, text: current ? `HEAD → ${b.name}` : b.name, cls: `branch${current ? ' current' : ''}`, oid: b.oid });
  }
  for (const r of s.remoteBranches) out.push({ key: `r:${r.name}`, text: r.name, cls: 'remote', oid: r.oid });
  for (const t of s.tags) out.push({ key: `t:${t.name}`, text: t.name, cls: 'tag', oid: t.oid });
  return out;
}

interface Props {
  snapshot: Snapshot;
  change: Change | null;
  presenter: boolean;
  onLoadMore: () => void;
}

export function Graph({ snapshot: s, change, presenter, onLoadMore }: Props) {
  const ROW = presenter ? 46 : 34;
  const LANE = presenter ? 24 : 18;
  const FONT_PX = presenter ? 11 * 1.3 : 11;
  const X0 = 18;
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [, setFontsReady] = useState(false);
  useEffect(() => {
    document.fonts?.ready.then(() => setFontsReady(true));
  }, []);
  const loadRef = useRef<HTMLDivElement>(null);

  const commits: Commit[] = s.commits;
  const layout = useMemo(() => layoutGraph(commits), [commits]);
  const ghost = useMemo(() => new Set(s.recoverable.map((r) => r.oid)), [s.recoverable]);
  const labels = useMemo(() => refLabels(s), [s]);
  const labelsByOid = useMemo(() => {
    const m = new Map<string, RefLabel[]>();
    for (const l of labels) m.set(l.oid, [...(m.get(l.oid) ?? []), l]);
    return m;
  }, [labels]);

  // Commits only the remote has: reachable from remote-tracking branches but not from anything local.
  const remoteOnly = useMemo(() => {
    const local = reachable(commits, [...s.branches.map((b) => b.oid), ...s.tags.map((t) => t.oid), ...(s.head.oid ? [s.head.oid] : [])]);
    const remote = reachable(commits, s.remoteBranches.map((b) => b.oid));
    return new Set([...remote].filter((o) => !local.has(o)));
  }, [commits, s.branches, s.tags, s.head, s.remoteBranches]);

  // Bisect marks.
  const bisect = useMemo(() => {
    const b = s.operation?.kind === 'bisect' ? s.operation.bisect : undefined;
    if (!b) return null;
    const good = reachable(commits, b.good);
    const bad = new Set<string>();
    if (b.bad) {
      const children = new Map<string, string[]>();
      for (const c of commits) for (const p of c.parents) children.set(p, [...(children.get(p) ?? []), c.oid]);
      const stack = [b.bad];
      while (stack.length) {
        const o = stack.pop()!;
        if (bad.has(o)) continue;
        bad.add(o);
        stack.push(...(children.get(o) ?? []));
      }
    }
    const suspects = b.bad ? new Set([...reachable(commits, [b.bad])].filter((o) => !good.has(o) && !bad.has(o))) : new Set<string>();
    return { good, bad, suspects };
  }, [commits, s.operation]);

  const fresh = useMemo(() => new Set(change?.newCommits ?? []), [change]);

  const runs = useMemo(
    () =>
      findCollapsibleRuns(commits, layout, (oid) =>
        labelsByOid.has(oid) || ghost.has(oid) || fresh.has(oid) || remoteOnly.has(oid) || oid === s.head.oid || !!bisect?.suspects.has(oid),
      ),
    [commits, layout, labelsByOid, ghost, fresh, remoteOnly, s.head.oid, bisect],
  );
  const collapsed = runs.filter((r) => !expanded.has(r.id));
  const { rowY, total, runRow } = useMemo(() => displayRows(commits.length, collapsed), [commits.length, collapsed]);

  useEffect(() => {
    const el = loadRef.current;
    if (!el || !s.hasMoreHistory || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => {
      // Only when the person has scrolled down to it, so short pages do not load everything.
      if (entries.some((e) => e.isIntersecting) && window.scrollY > 0) onLoadMore();
    });
    io.observe(el);
    return () => io.disconnect();
  }, [s.hasMoreHistory, s.depth, onLoadMore]);

  const laneX = (l: number) => X0 + l * LANE;
  const yOf = (row: number) => rowY[row] * ROW + ROW / 2;
  const textLeft = X0 + layout.laneCount * LANE + 6;
  const height = Math.max(total, 1) * ROW + 8;
  // 16px padding + 3px border, plus the ◆ prefix on tags.
  const pillW = (l: RefLabel) => textWidth(l.text, FONT_PX) + 20 + (l.cls === 'tag' ? FONT_PX : 0);

  // Edges.
  const paths = layout.edges.map((e, i) => {
    const x1 = laneX(e.fromLane);
    const y1 = yOf(e.fromRow);
    const x2 = laneX(e.toLane);
    const y2 = e.to ? yOf(e.toRow) : height;
    let d: string;
    if (x1 === x2) d = `M${x1} ${y1}L${x2} ${y2}`;
    else if (e.merge) {
      const yb = Math.min(y1 + ROW, y2);
      // Right-angle "circuit" routing: across half a row below the merge, then down.
      const ym = y1 + (yb - y1) / 2;
      d = `M${x1} ${y1}L${x1} ${ym}L${x2} ${ym}L${x2} ${y2}`;
    } else {
      const ya = Math.max(y2 - ROW, y1);
      const ym = ya + (y2 - ya) / 2;
      d = `M${x1} ${y1}L${x1} ${ym}L${x2} ${ym}L${x2} ${y2}`;
    }
    const isGhost = ghost.has(e.from);
    const isRemote = remoteOnly.has(e.from);
    const color = laneColor(e.merge ? e.toLane : e.fromLane);
    return <path key={i} d={d} stroke={color} class={isGhost ? 'ghost' : isRemote ? 'remote' : ''} />;
  });
  // Re-key the SVG when the shape changes so edges fade in once the nodes have moved.
  const edgeKey = useMemo(() => commits.map((c) => c.oid.slice(0, 6)).join('') + collapsed.map((r) => r.id).join(''), [commits, collapsed]);

  const rows = commits.map((c, i) => {
    const node = layout.nodes.get(c.oid)!;
    const hidden = collapsed.some((r) => i >= r.start && i <= r.end);
    if (hidden) return null;
    const cls = ['row'];
    if (ghost.has(c.oid)) cls.push('ghost');
    if (fresh.has(c.oid)) cls.push('new');
    const rowLabels = labelsByOid.get(c.oid) ?? [];
    const labelsWidth = rowLabels.reduce((w, l) => w + pillW(l) + 6, 0);
    const rec = s.recoverable.find((r) => r.oid === c.oid);
    return (
      <div key={c.oid} class={cls.join(' ')} style={{ top: `${rowY[i] * ROW}px` }} title={`${c.oid}\n${c.author}\n${new Date(c.time * 1000).toLocaleString()}`}>
        <div class="row-text" style={{ left: `${textLeft + labelsWidth}px` }}>
          <span class="subject">{c.subject}</span>
          {rec && (
            <span class="recover-note">
              on no branch{rec.reflogRef ? ` · ${rec.reflogRef}` : ''}{' '}
              <button class="copy" type="button" onClick={() => void copyText(rec.restoreCommand)} title={rec.restoreCommand} aria-label={`Copy restore command: ${rec.restoreCommand}`}>
                copy restore
              </button>
            </span>
          )}
          <span class="who">{c.author}</span>
          <span class="when">{commitAge(c.time)}</span>
          <span class="oid">{short(c.oid)}</span>
        </div>
      </div>
    );
  });

  const nodes = commits.map((c, i) => {
    const n = layout.nodes.get(c.oid)!;
    const cls = ['node'];
    if (c.parents.length > 1) cls.push('merge');
    if (ghost.has(c.oid)) cls.push('ghost');
    else if (remoteOnly.has(c.oid)) cls.push('remote');
    if (c.oid === s.head.oid) cls.push('head');
    if (fresh.has(c.oid)) cls.push('fresh');
    if (bisect) {
      if (bisect.good.has(c.oid)) cls.push('good');
      else if (bisect.bad.has(c.oid)) cls.push('bad');
      else if (bisect.suspects.has(c.oid)) cls.push('suspect');
    }
    const hidden = collapsed.some((r) => i > r.start && i <= r.end);
    const lc = laneColor(n.lane);
    const state = ghost.has(c.oid) ? ', on no branch, recoverable' : remoteOnly.has(c.oid) ? ', only on the remote' : '';
    return (
      <div
        key={c.oid}
        data-node={c.oid}
        class={cls.join(' ')}
        role="img"
        aria-label={`commit ${short(c.oid)}: ${c.subject}${state}`}
        style={{ left: `${laneX(n.lane)}px`, top: `${yOf(i)}px`, ['--lc' as string]: lc, opacity: hidden ? 0 : 1 }}
      />
    );
  });

  // Labels slide between commits because each keeps its key.
  const placed: preact.JSX.Element[] = [];
  for (const [oid, ls] of labelsByOid) {
    const row = commits.findIndex((c) => c.oid === oid);
    if (row < 0) continue;
    let x = textLeft;
    for (const l of ls) {
      placed.push(
        <span key={l.key} class={`ref ${l.cls}`} style={{ left: `${x}px`, top: `${yOf(row)}px` }}>
          {l.text}
        </span>,
      );
      x += pillW(l) + 6;
    }
  }

  const pills = collapsed.map((r: CollapsedRun) => (
    <button
      key={`run:${r.id}`}
      type="button"
      class="collapsed-pill"
      style={{ left: `${textLeft}px`, top: `${(runRow.get(r.id) ?? 0) * ROW + ROW / 2}px` }}
      onClick={() => setExpanded(new Set([...expanded, r.id]))}
    >
      ··· {r.end - r.start + 1} commits in a straight line — show
    </button>
  ));

  const offscreenLabels = labels.filter((l) => !commits.some((c) => c.oid === l.oid));

  return (
    <section class="panel history" aria-labelledby="hist-h">
      <div class="panel-h">
        <h2 id="hist-h">History</h2>
        <span>
          {commits.length} commit{commits.length === 1 ? '' : 's'} · branches, tags and remote-tracking branches
        </span>
      </div>
      <div class="legend" aria-hidden="true">
        <span><i class="head" /> HEAD, where you are</span>
        <span><i class="remote" /> only on the remote (fetched, not merged)</span>
        <span><i class="ghost" /> on no branch, still recoverable</span>
      </div>
      {commits.length === 0 ? (
        <p class="empty" style={{ padding: '0 14px 12px' }}>No commits yet. Your first git commit will appear here.</p>
      ) : (
        <div class="graph-scroll">
          <div class="graph" style={{ height: `${height}px`, minWidth: `${textLeft + 420}px` }}>
            <svg key={edgeKey} class="edges" width={textLeft} height={height} aria-hidden="true">
              {paths}
            </svg>
            {rows}
            {nodes}
            {placed}
            {pills}
          </div>
        </div>
      )}
      {offscreenLabels.length > 0 && (
        <p class="note" style={{ padding: '0 14px' }}>
          Further back: {offscreenLabels.map((l) => l.text).join(', ')}
        </p>
      )}
      {s.hasMoreHistory && (
        <div class="load-more" ref={loadRef}>
          <button type="button" class="btn" onClick={onLoadMore}>
            Load older commits
          </button>
        </div>
      )}
    </section>
  );
}
