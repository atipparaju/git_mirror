// History replay: plays a branch's commits one by one, oldest first, through the same
// graph the live view uses, so commits fade in and the branch label slides forward.
import { useEffect, useMemo, useState } from 'preact/hooks';
import type { BranchHistory, Change, Commit, HistoryCommit, HistoryScope, Snapshot } from '../../src/shared/types';
import { Graph } from './graph';
import { short } from './util';

const SPEEDS = [0.5, 1, 2, 4] as const;
const BASE_MS = 1500; // one step at 1×; the motion itself takes 600 ms

interface Props {
  history: BranchHistory;
  live: Snapshot;
  presenter: boolean;
  autoReplay: boolean;
  loading: boolean;
  onAutoReplay: (on: boolean) => void;
  onScope: (scope: HistoryScope) => void;
  onClose: () => void;
}

function statusWord(s: string): string {
  return s === 'A' ? 'added' : s === 'D' ? 'deleted' : s === 'T' ? 'type changed' : 'modified';
}

function fullDate(t: number): string {
  return new Date(t * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}

export function HistoryPlayer({ history: h, live, presenter, autoReplay, loading, onAutoReplay, onScope, onClose }: Props) {
  const n = h.commits.length;
  // Position 0 is the starting point (the split point, or nothing); position k shows k commits.
  const [pos, setPos] = useState(0);
  const [playing, setPlaying] = useState(n > 0);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);

  useEffect(() => {
    if (!playing) return;
    if (pos >= n) {
      setPlaying(false);
      return;
    }
    const t = setTimeout(() => setPos((p) => Math.min(n, p + 1)), pos === 0 ? 700 : BASE_MS / speed);
    return () => clearTimeout(t);
  }, [playing, pos, n, speed]);

  const go = (p: number) => {
    setPlaying(false);
    setPos(Math.max(0, Math.min(n, p)));
  };
  const toggle = () => {
    if (pos >= n) {
      setPos(0);
      setPlaying(true);
    } else setPlaying((x) => !x);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest('input, textarea, select, [contenteditable]')) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === ' ' && !t?.closest('button')) {
        e.preventDefault();
        toggle();
      } else if (e.key === 'ArrowRight') go(pos + 1);
      else if (e.key === 'ArrowLeft') go(pos - 1);
      else if (e.key === 'Home') go(0);
      else if (e.key === 'End') go(n);
      else if (e.key === '+' || e.key === '=') setSpeed((s) => SPEEDS[Math.min(SPEEDS.length - 1, SPEEDS.indexOf(s) + 1)]);
      else if (e.key === '-') setSpeed((s) => SPEEDS[Math.max(0, SPEEDS.indexOf(s) - 1)]);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const current: HistoryCommit | undefined = pos > 0 ? h.commits[pos - 1] : h.base;
  const label = h.branch ?? 'HEAD';

  // A snapshot of the repository "as of" this step, for the graph.
  const snap = useMemo<Snapshot>(() => {
    const shown: Commit[] = [...(h.base ? [h.base] : []), ...h.commits.slice(0, pos)].reverse();
    const tipOid = shown[0]?.oid ?? h.tip;
    return {
      ...live,
      head: h.branch ? { kind: 'branch', branch: h.branch, oid: tipOid } : { kind: 'detached', oid: tipOid },
      branches: h.branch && shown.length ? [{ name: h.branch, oid: tipOid }] : [],
      remoteBranches: [],
      tags: h.base ? [{ name: `split from ${h.baseName}`, oid: h.base.oid }] : [],
      stash: [],
      commits: shown,
      hasMoreHistory: false,
      recoverable: [],
      operation: null,
      staged: [],
      unstaged: [],
      untracked: [],
      conflicted: [],
    };
  }, [h, pos, live]);

  // The graph only needs to know which commit just arrived.
  const fresh = useMemo(() => (pos > 0 ? ({ newCommits: [h.commits[pos - 1].oid] } as unknown as Change) : null), [h, pos]);

  const title = h.scope === 'branch' ? `${label}: its own work since it split from ${h.baseName}` : `${label}: full history`;

  return (
    <section class="history-player" aria-label="History replay">
      <div class="panel player">
        <div class="player-top">
          <div class="player-title">
            <span class="label">History replay</span>
            <strong>{title}</strong>
          </div>
          <button type="button" class="btn" onClick={onClose} title="Back to the live view (Esc)">
            ✕ Back to live
          </button>
        </div>
        <div class="player-controls">
          <span class="seg" role="group" aria-label="Playback">
            <button type="button" onClick={() => go(0)} aria-label="First" title="First (Home)" disabled={n === 0}>
              ⏮
            </button>
            <button type="button" onClick={() => go(pos - 1)} aria-label="Previous commit" title="Previous (←)" disabled={pos === 0}>
              ◀
            </button>
            <button type="button" class="play" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'} title="Play / pause (Space)" disabled={n === 0}>
              {playing ? '❚❚' : '▶'}
            </button>
            <button type="button" onClick={() => go(pos + 1)} aria-label="Next commit" title="Next (→)" disabled={pos >= n}>
              ▶|
            </button>
            <button type="button" onClick={() => go(n)} aria-label="Last" title="Last (End)" disabled={n === 0}>
              ⏭
            </button>
          </span>
          <input
            class="scrubber"
            type="range"
            min={0}
            max={n}
            value={pos}
            disabled={n === 0}
            aria-label="Position in history"
            aria-valuetext={`${pos} of ${n} commits`}
            onInput={(e) => go(Number((e.target as HTMLInputElement).value))}
          />
          <span class="counter mono">
            {pos} / {n}
          </span>
          <span class="seg" role="group" aria-label="Speed">
            {SPEEDS.map((sp) => (
              <button key={sp} type="button" aria-pressed={speed === sp} onClick={() => setSpeed(sp)}>
                {sp}×
              </button>
            ))}
          </span>
        </div>
        <div class="player-options">
          <span class="seg" role="group" aria-label="Which commits">
            <button type="button" aria-pressed={h.scope === 'branch'} onClick={() => onScope('branch')} disabled={loading}>
              This branch
            </button>
            <button type="button" aria-pressed={h.scope === 'all'} onClick={() => onScope('all')} disabled={loading}>
              Full history
            </button>
          </span>
          <label class="check">
            <input type="checkbox" checked={autoReplay} onChange={(e) => onAutoReplay((e.target as HTMLInputElement).checked)} />
            Auto-replay when I switch branches
          </label>
          {loading && <span class="note">Loading…</span>}
        </div>
        {(h.note || h.capped) && (
          <p class="note player-note">
            {h.note}
            {h.note && h.capped ? ' ' : ''}
            {h.capped && `Showing the latest ${n} of ${h.total.toLocaleString()} commits.`}
          </p>
        )}
      </div>

      <div class="panel step-card" aria-live="polite">
        <div class="card-kind">
          <span>{pos === 0 ? 'Starting point' : `Commit ${pos} of ${n}`}</span>
          {current && <span style={{ marginLeft: 'auto' }}>{fullDate(current.time)}</span>}
        </div>
        {current ? (
          <div class="step-body">
            <h3>{pos === 0 ? `Split from ${h.baseName} at “${current.subject}”` : current.subject}</h3>
            <p class="step-meta mono">
              {short(current.oid)} · {current.author}
              {current.parents.length > 1 ? ' · merge commit' : ''}
            </p>
            {pos === 0 ? (
              <p class="note">{n > 0 ? `Press play to watch ${label} grow, one commit at a time.` : 'Nothing to replay.'}</p>
            ) : current.parents.length > 1 ? (
              <p class="note">A merge commit joins two lines of work. Its files are the ones already shown on each side.</p>
            ) : current.files.length === 0 ? (
              <p class="note">No file changes (an empty commit).</p>
            ) : (
              <div class="chips step-files">
                {current.files.slice(0, 30).map((f) => (
                  <div key={f.path} class="chip">
                    <span class={`tag t-${f.status}`} aria-hidden="true">
                      {f.status}
                    </span>
                    <span class="cl">
                      <b>{f.path}</b>
                      <small>
                        {statusWord(f.status)}
                        {f.binary ? ' · binary' : f.added !== undefined ? ` · +${f.added} −${f.removed}` : ''}
                      </small>
                    </span>
                  </div>
                ))}
                {current.files.length > 30 && <div class="chip more">and {current.files.length - 30} more files</div>}
              </div>
            )}
          </div>
        ) : (
          <div class="step-body">
            <h3>{n > 0 ? `${n} commits to replay` : 'Nothing to replay'}</h3>
            <p class="note">{n > 0 ? 'Press play to start from the first commit.' : h.note}</p>
          </div>
        )}
      </div>

      <Graph snapshot={snap} change={fresh} presenter={presenter} onLoadMore={() => undefined} />
    </section>
  );
}
