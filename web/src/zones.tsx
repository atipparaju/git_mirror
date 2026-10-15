// The three areas: Working folder, Staging area, and the Remote as of the last fetch.
import { useMemo } from 'preact/hooks';
import type { FileEntry, Snapshot } from '../../src/shared/types';
import { reachable } from '../../src/shared/layout';
import { fileSub, relTime, short } from './util';

const MAX_CHIPS = 40;

function Chip({ f, area }: { f: FileEntry; area: string }) {
  const tag = f.status === '?' ? 'U' : f.status === 'U' ? '!' : f.status;
  return (
    <div
      class={`chip${f.status === 'U' ? ' conflict' : ''}`}
      data-flip={`chip:${area}:${f.path}`}
      data-path={f.path}
      data-label={f.path}
    >
      <span class={`tag t-${f.status === '?' ? 'A' : f.status}`} aria-hidden="true">
        {tag}
      </span>
      <span class="cl">
        <b>{f.path}</b>
        <small>{fileSub(f)}</small>
      </span>
      <span class="sr-only">{area === 'staged' ? ' (staged)' : ''}</span>
    </div>
  );
}

function ChipList({ items, empty }: { items: [FileEntry, string][]; empty: string }) {
  if (items.length === 0) return <div class="empty">{empty}</div>;
  const shown = items.slice(0, MAX_CHIPS);
  return (
    <>
      {shown.map(([f, area]) => (
        <Chip key={`${area}:${f.path}`} f={f} area={area} />
      ))}
      {items.length > MAX_CHIPS && <div class="chip more">and {items.length - MAX_CHIPS} more files</div>}
    </>
  );
}

export function Zones({ s, now }: { s: Snapshot; now: number }) {
  const work: [FileEntry, string][] = [
    ...s.conflicted.map((f) => [f, 'conflicted'] as [FileEntry, string]),
    ...s.unstaged.map((f) => [f, 'unstaged'] as [FileEntry, string]),
    ...s.untracked.map((f) => [f, 'untracked'] as [FileEntry, string]),
  ];
  const staged: [FileEntry, string][] = s.staged.map((f) => [f, 'staged']);

  const branch = s.head.kind === 'branch' ? s.branches.find((b) => b.name === (s.head as { branch: string }).branch) : undefined;
  const upstream = branch?.upstream ? s.remoteBranches.find((r) => r.name === branch.upstream) : undefined;
  const remoteName = upstream?.name.split('/')[0] ?? s.remotes[0];

  const incoming = useMemo(() => {
    if (!upstream) return [];
    const mine = reachable(s.commits, s.head.oid ? [s.head.oid] : []);
    const theirs = reachable(s.commits, [upstream.oid]);
    return s.commits.filter((c) => theirs.has(c.oid) && !mine.has(c.oid));
  }, [s.commits, s.head, upstream]);

  return (
    <div class="zones">
      <section class="zone" aria-labelledby="z-work">
        <div class="zh">
          <b id="z-work">Working folder</b>
          <span>Files you edit · not staged yet</span>
        </div>
        <div class="chips">
          <ChipList items={work} empty="Clean — matches the staging area" />
        </div>
        {s.stash.length > 0 && (
          <div class="zone-foot">
            Stash: {s.stash.length} entr{s.stash.length === 1 ? 'y' : 'ies'} · <code>{s.stash[0].ref}</code> {s.stash[0].message}
          </div>
        )}
      </section>

      <section class="zone" aria-labelledby="z-stage">
        <div class="zh">
          <b id="z-stage">Staging area</b>
          <span>What the next commit will hold</span>
        </div>
        <div class="chips">
          <ChipList items={staged} empty="Empty — nothing staged" />
        </div>
      </section>

      <section class="zone" aria-labelledby="z-remote">
        <div class="zh">
          <b id="z-remote">{remoteName ? `Remote · ${remoteName}` : 'Remote'}</b>
          <span>
            {remoteName
              ? `As of your last fetch, ${relTime(s.lastFetch, now)}`
              : 'No remote configured'}
          </span>
        </div>
        <div class="chips">
          {!remoteName && <div class="empty">Add one with git remote add origin &lt;url&gt;</div>}
          {remoteName && !upstream && branch && (
            <div class="empty">
              {branch.name} has no upstream yet. Publish it with <code>git push -u {remoteName} {branch.name}</code>
            </div>
          )}
          {remoteName && !branch && <div class="empty">Detached HEAD has no upstream.</div>}
          {upstream && incoming.length === 0 && (s.behind ?? 0) === 0 && <div class="empty">Nothing new on {upstream.name}</div>}
          {incoming.slice(0, 12).map((c) => (
            <div key={c.oid} class="chip commit" data-flip={`remote:${c.oid}`}>
              <span class="tag" aria-hidden="true" />
              <span class="cl">
                <b>{c.subject}</b>
                <small>
                  {short(c.oid)} · {c.author}
                </small>
              </span>
            </div>
          ))}
          {upstream && (s.behind ?? 0) > incoming.length && (
            <div class="chip more">{(s.behind ?? 0) - incoming.length} more not in view</div>
          )}
        </div>
        {upstream && (
          <div class="zone-foot">
            {(s.behind ?? 0) > 0 && (
              <>
                <b>{s.behind}</b> commit{s.behind === 1 ? '' : 's'} on {upstream.name} you don't have.{' '}
              </>
            )}
            {(s.ahead ?? 0) > 0 && (
              <>
                <b>{s.ahead}</b> of yours not pushed yet.
              </>
            )}
            {!s.ahead && !s.behind && <>In sync with {upstream.name}.</>}
          </div>
        )}
      </section>
    </div>
  );
}
