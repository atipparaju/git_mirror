// Animations between two snapshots, following the PRD's rules: one motion per change,
// chips slide between areas, committed files fly into the new commit, discarded
// files fade out. Positions are captured before the DOM updates and played after.
import type { Change } from '../../src/shared/types';

export interface Captured {
  rect: DOMRect;
  label: string;
}
export type Rects = Map<string, Captured>;

export const reducedMotion = (): boolean =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function capture(root: ParentNode = document): Rects {
  const m: Rects = new Map();
  root.querySelectorAll<HTMLElement>('[data-flip]').forEach((el) => {
    m.set(el.dataset.flip!, { rect: el.getBoundingClientRect(), label: el.dataset.label ?? '' });
  });
  return m;
}

const MOVE_MS = 600;

function slide(el: HTMLElement, from: DOMRect, delay = 0): void {
  const to = el.getBoundingClientRect();
  const dx = from.left - to.left;
  const dy = from.top - to.top;
  if (Math.abs(dx) + Math.abs(dy) < 1) return;
  el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], {
    duration: MOVE_MS,
    delay,
    easing: 'cubic-bezier(.3,0,.2,1)',
    fill: 'backwards',
  });
}

function flyer(text: string, from: DOMRect, to: DOMRect, delay: number): void {
  const d = document.createElement('div');
  d.className = 'flyer';
  d.textContent = text;
  document.body.appendChild(d);
  const sx = from.left + from.width / 2;
  const sy = from.top + from.height / 2;
  const tx = to.left + to.width / 2;
  const ty = to.top + to.height / 2;
  const a = d.animate(
    [
      { transform: `translate(${sx}px, ${sy}px) translate(-50%, -50%) scale(.8)`, opacity: 0 },
      { transform: `translate(${sx}px, ${sy}px) translate(-50%, -50%) scale(1)`, opacity: 1, offset: 0.15 },
      { transform: `translate(${tx}px, ${ty}px) translate(-50%, -50%) scale(1)`, opacity: 1, offset: 0.85 },
      { transform: `translate(${tx}px, ${ty}px) translate(-50%, -50%) scale(.6)`, opacity: 0 },
    ],
    { duration: 800, delay, easing: 'cubic-bezier(.45,0,.25,1)', fill: 'both' },
  );
  a.onfinish = () => d.remove();
}

function fadeGhost(label: string, rect: DOMRect): void {
  const g = document.createElement('div');
  g.className = 'chip ghost-chip';
  Object.assign(g.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
  const b = document.createElement('b');
  b.textContent = label;
  g.appendChild(b);
  document.body.appendChild(g);
  const a = g.animate([{ opacity: 1 }, { opacity: 0, transform: 'scale(.92)' }], { duration: 450, fill: 'forwards' });
  a.onfinish = () => g.remove();
}

const AREA_KEYS: Record<string, string[]> = {
  untracked: ['untracked'],
  unstaged: ['unstaged'],
  conflicted: ['conflicted'],
  staged: ['staged'],
};

/** Play the motion for `change`, given element positions captured before the update. */
export function play(before: Rects, change: Change | null, root: ParentNode = document): void {
  if (reducedMotion() || !change) return;
  const moves = new Map(change.fileMoves.map((m) => [m.path, m]));
  let flights = 0;
  const newHead = change.newCommits[0];
  const target = newHead ? root.querySelector<HTMLElement>(`[data-node="${newHead}"]`) : null;

  root.querySelectorAll<HTMLElement>('[data-flip^="chip:"]').forEach((el) => {
    const key = el.dataset.flip!;
    const path = el.dataset.path ?? '';
    const same = before.get(key);
    if (same) {
      slide(el, same.rect);
      return;
    }
    const m = moves.get(path);
    const fromKeys = m ? AREA_KEYS[m.from] ?? [] : [];
    for (const area of fromKeys) {
      const prev = before.get(`chip:${area}:${path}`);
      if (prev) {
        slide(el, prev.rect);
        return;
      }
    }
    el.animate([{ opacity: 0, transform: 'scale(.9)' }, { opacity: 1, transform: 'none' }], { duration: 350, easing: 'ease-out' });
  });

  // Files that left the working folder or staging area.
  for (const m of change.fileMoves) {
    if (m.to !== 'committed' && m.to !== 'gone') continue;
    const prev = before.get(`chip:${m.from}:${m.path}`);
    if (!prev) continue;
    const stillThere = root.querySelector(`[data-flip="chip:${m.from}:${CSS.escape(m.path)}"]`);
    if (stillThere) continue;
    if (m.to === 'committed' && target) {
      flyer(m.path.split('/').pop() ?? m.path, prev.rect, target.getBoundingClientRect(), Math.min(flights, 5) * 120);
      flights++;
    } else {
      fadeGhost(prev.label || m.path, prev.rect);
    }
  }
}
