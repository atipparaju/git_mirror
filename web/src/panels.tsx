// Change card, timeline, status bar and operation banner.
import { useState } from 'preact/hooks';
import type { Change, Snapshot } from '../../src/shared/types';
import { KIND_LABEL, clock, copyText, short } from './util';
import { Wordmark } from './wordmark';

export function Command({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div class="cmdline">
      <code>{command}</code>
      <button
        type="button"
        class="copy"
        onClick={async () => {
          if (await copyText(command)) {
            setCopied(true);
            setTimeout(() => setCopied(false), 1200);
          }
        }}
        aria-label={`Copy ${command}`}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}

export function ChangeCard({ change, snapshot, learn }: { change: Change; snapshot: Snapshot; learn: boolean }) {
  const e = change.explanation;
  const orphans = change.orphaned
    .map((o) => snapshot.recoverable.find((r) => r.oid === o))
    .filter((r): r is NonNullable<typeof r> => !!r);
  return (
    <section class={`panel card k-${change.kind}`} aria-labelledby="card-title">
      <div class="card-kind">
        <span>{KIND_LABEL[change.kind]}</span>
        {change.groupedCount && change.groupedCount > 1 ? <span class="count">{change.groupedCount} commits, one step</span> : null}
        <span style={{ marginLeft: 'auto', letterSpacing: 0, textTransform: 'none', fontWeight: 400 }}>{clock(change.at)}</span>
      </div>
      <h3 id="card-title">{e.title}</h3>
      {e.details.length > 0 && (
        <ul>
          {e.details.map((d) => (
            <li key={d}>{d}</li>
          ))}
        </ul>
      )}
      {learn && e.why && (
        <p class="why">
          <b>Why this matters: </b>
          {e.why}
        </p>
      )}
      {learn && e.safety && <p class="safety">⚠ {e.safety}</p>}
      {e.undo && (
        <div class="undo">
          <div class="undo-l">Undo</div>
          <Command command={e.undo} />
          {e.undoNote && <div class="note">{e.undoNote}</div>}
        </div>
      )}
      {orphans.length > 0 && (
        <div class="undo">
          <div class="undo-l">Recoverable</div>
          <div class="note" style={{ marginBottom: '6px' }}>
            {short(orphans[0].oid)} “{orphans[0].subject}”{orphans[0].reflogRef ? ` is ${orphans[0].reflogRef} in the reflog` : ' is in the reflog'}
            {orphans.length > 1 ? `, with ${orphans.length - 1} more` : ''}. To keep it on a branch:
          </div>
          <Command command={orphans[0].restoreCommand} />
        </div>
      )}
      {e.suggestions && e.suggestions.length > 0 && (
        <div class="sugg">
          {e.suggestions.map((sg) => (
            <div key={sg.command}>
              <div class="sugg-l">{sg.label}</div>
              <Command command={sg.command} />
            </div>
          ))}
        </div>
      )}
      {change.evidence.length > 0 && (
        <details class="evidence">
          <summary>How Git Mirror knows</summary>
          {change.evidence.slice(0, 12).map((ev, i) => (
            <code key={i}>{ev}</code>
          ))}
        </details>
      )}
    </section>
  );
}

export function Timeline({ items, currentId, onPick }: { items: Change[]; currentId: number | null; onPick: (c: Change) => void }) {
  const newest = [...items].reverse();
  return (
    <section class="panel timeline" aria-labelledby="tl-h">
      <div class="panel-h">
        <h2 id="tl-h">Timeline</h2>
        <span>this session · click to replay</span>
      </div>
      <ol>
        {newest.map((c, i) => (
          <li key={c.id}>
            <button
              type="button"
              class={`tl-item${i === 0 && c.kind !== 'start' ? ' fresh' : ''}`}
              aria-current={c.id === currentId ? 'true' : undefined}
              onClick={() => onPick(c)}
              disabled={c.beforeId === null}
            >
              <span class="tl-time">{clock(c.at)}</span>
              <span class="tl-title">{c.explanation.title}</span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function Banner({ s }: { s: Snapshot }) {
  const op = s.operation;
  const notes: string[] = [];
  if (s.repo.isShallow) notes.push('Shallow clone: history stops at the clone depth, so older commits are not shown.');
  if (s.repo.isWorktree) notes.push(`Linked worktree of another checkout. Branches and the stash are shared with it.`);
  return (
    <>
      {op && (
        <div class={`banner${op.conflicts.length ? ' conflict' : ''}`} role="status">
          <span>
            <strong>
              {op.kind === 'rebase'
                ? `Rebase${op.interactive ? ' (interactive)' : ''} in progress${op.headName ? ` on ${op.headName}` : ''}: ${op.step && op.total ? `${op.step} of ${op.total}` : ''}`
                : op.kind === 'merge'
                  ? 'Merge in progress'
                  : op.kind === 'cherry-pick'
                    ? 'Cherry-pick in progress'
                    : op.kind === 'revert'
                      ? 'Revert in progress'
                      : op.kind === 'am'
                        ? 'Applying patches'
                        : `Bisect in progress${op.bisect?.bad ? `: bad ${short(op.bisect.bad)}` : ''}${op.bisect?.good.length ? `, ${op.bisect.good.length} good` : ''}`}
            </strong>
            {op.conflicts.length > 0 && (
              <>
                {' '}
                — conflict in {op.conflicts.slice(0, 3).join(', ')}
                {op.conflicts.length > 3 ? ` and ${op.conflicts.length - 3} more` : ''}
              </>
            )}
          </span>
          <span class="cmds">
            {op.continueCommand && <Command command={op.continueCommand} />}
            {op.abortCommand && <Command command={op.abortCommand} />}
          </span>
        </div>
      )}
      {notes.map((n) => (
        <div key={n} class="banner info">
          {n}
        </div>
      ))}
    </>
  );
}

export function StatusBar(props: {
  s: Snapshot;
  connected: boolean;
  learn: boolean;
  presenter: boolean;
  onMode: (m: 'learn' | 'focus') => void;
  onPresenter: () => void;
  onReplayHistory: () => void;
  historyOpen: boolean;
}) {
  const { s } = props;
  return (
    <header class="statusbar">
      <span class="brand">
        <Wordmark height={20} />
      </span>
      <span class="sb-sep" aria-hidden="true" />
      <span class="sb-repo" title={s.repo.root}>
        {s.repo.name}
      </span>
      {s.head.kind === 'branch' ? (
        <span class="pill branch" title="Current branch">
          HEAD → {s.head.branch}
          {s.head.oid ? '' : ' (no commits yet)'}
        </span>
      ) : (
        <span class="pill detached">detached HEAD at {short(s.head.oid)}</span>
      )}
      {s.upstream && (
        <span class="sb-ab">
          {s.ahead ? (
            <>
              <b>↑{s.ahead}</b> ahead{' '}
            </>
          ) : null}
          {s.behind ? (
            <>
              <b>↓{s.behind}</b> behind{' '}
            </>
          ) : null}
          {!s.ahead && !s.behind ? 'up to date with ' : 'of '}
          <span class="mono">{s.upstream}</span>
        </span>
      )}
      <span class="pill ro" title="Git Mirror only reads your repository">read-only</span>
      <span class="sb-right">
        <span class="seg" role="group" aria-label="Mode">
          <button type="button" aria-pressed={props.learn} onClick={() => props.onMode('learn')} title="Full explanations (L)">
            Learn
          </button>
          <button type="button" aria-pressed={!props.learn} onClick={() => props.onMode('focus')} title="Compact view (L)">
            Focus
          </button>
        </span>
        <button
          type="button"
          class="btn primary"
          aria-pressed={props.historyOpen}
          onClick={props.onReplayHistory}
          disabled={!s.head.oid}
          title="Replay this branch's commits one by one (H)"
        >
          ▶ Replay history
        </button>
        <button type="button" class="btn" aria-pressed={props.presenter} onClick={props.onPresenter} title="Large type for projectors (P)">
          Presenter
        </button>
        <span class={`conn${props.connected ? '' : ' off'}`}>
          <i aria-hidden="true" />
          {props.connected ? 'live' : 'reconnecting…'}
        </span>
      </span>
    </header>
  );
}
