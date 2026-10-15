import type { ChangeKind, FileEntry } from '../../src/shared/types';

export const short = (oid: string | null | undefined): string => (oid ? oid.slice(0, 7) : '—');

export function relTime(ms: number | null, now = Date.now()): string {
  if (ms === null) return 'never';
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'} ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}

export function commitAge(unixSeconds: number, now = Date.now()): string {
  const s = Math.max(0, Math.round(now / 1000 - unixSeconds));
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  if (s < 86400 * 30) return `${Math.round(s / 86400)}d`;
  if (s < 86400 * 365) return `${Math.round(s / (86400 * 30))}mo`;
  return `${Math.round(s / (86400 * 365))}y`;
}

export function clock(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

const STATUS_WORDS: Record<string, string> = {
  M: 'modified',
  A: 'new file',
  D: 'deleted',
  R: 'renamed',
  C: 'copied',
  T: 'type changed',
  U: 'conflict',
  '?': 'untracked',
};

export function fileSub(f: FileEntry): string {
  const parts = [STATUS_WORDS[f.status] ?? f.status];
  if (f.origPath) parts[0] += ` from ${f.origPath}`;
  if (f.binary) parts.push('binary');
  else if (f.added !== undefined || f.removed !== undefined) parts.push(`+${f.added ?? 0} −${f.removed ?? 0}`);
  return parts.join(' · ');
}

export const KIND_LABEL: Record<ChangeKind, string> = {
  start: 'Watching',
  edit: 'Edit',
  stage: 'Stage',
  unstage: 'Unstage',
  discard: 'Discard',
  'stage-mixed': 'Stage / unstage',
  commit: 'Commit',
  'commit-initial': 'First commit',
  amend: 'Amend',
  'merge-commit': 'Merge commit',
  switch: 'Switch',
  'branch-create': 'New branch',
  'branch-delete': 'Delete branch',
  'branch-rename': 'Rename branch',
  'fast-forward': 'Fast-forward',
  merge: 'Merge',
  'merge-conflict': 'Merge conflict',
  fetch: 'Fetch',
  pull: 'Pull',
  push: 'Push',
  reset: 'Reset',
  revert: 'Revert',
  rebase: 'Rebase',
  'rebase-progress': 'Rebase in progress',
  'rebase-abort': 'Rebase aborted',
  'cherry-pick': 'Cherry-pick',
  'stash-push': 'Stash',
  'stash-pop': 'Stash pop',
  'stash-drop': 'Stash drop',
  'tag-create': 'Tag',
  'tag-delete': 'Delete tag',
  bisect: 'Bisect',
  'operation-abort': 'Aborted',
  neutral: 'Change',
};

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function loadPref<T extends string>(key: string, fallback: T, allowed: readonly T[]): T {
  try {
    const v = localStorage.getItem(`gitmirror.${key}`) as T | null;
    return v && allowed.includes(v) ? v : fallback;
  } catch {
    return fallback;
  }
}

export function savePref(key: string, value: string): void {
  try {
    localStorage.setItem(`gitmirror.${key}`, value);
  } catch {
    /* private mode */
  }
}
