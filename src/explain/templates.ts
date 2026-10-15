// The explanation library. Every change kind has one template, so the same change
// always gets the same words. Explanations are written by people and reviewed in
// pull requests; there is no AI model involved at runtime.
//
// Contributing: keep titles under ~80 characters, say what moved in plain words,
// and only give an undo command that is exactly right for the facts given.
import type { ChangeKind, Explanation, Operation } from '../shared/types.js';

export interface Facts {
  kind: ChangeKind;
  branch?: string; // current branch after the change (undefined when detached)
  fromName?: string; // switch: where HEAD was
  toName?: string; // switch: where HEAD is now
  created?: boolean; // switch -c / checkout -b
  from?: string; // short oid HEAD or the ref moved from
  to?: string; // short oid it moved to
  fromFull?: string;
  toFull?: string;
  target?: string; // the branch merged, rebased onto, or picked
  count?: number; // commits involved
  files?: string[];
  mode?: 'soft' | 'mixed' | 'hard';
  orphanCount?: number;
  remote?: string; // "origin/main"
  remoteCount?: number; // remote-tracking branches updated
  refName?: string;
  oldName?: string;
  stashMessage?: string;
  stashOid?: string;
  subject?: string;
  op?: Operation | null;
  conflicts?: string[];
  upToDate?: boolean;
  bisectRemaining?: number;
  firstBad?: string;
  moves?: string[]; // neutral: "main moved from a to b"
  discardedStaged?: boolean;
  remoteName?: string; // "origin"
}

const s = (n: number | undefined, one: string, many = one + 's') => `${n ?? 0} ${(n ?? 0) === 1 ? one : many}`;

function fileList(files: string[] | undefined, max = 3): string {
  if (!files || files.length === 0) return 'no files';
  if (files.length <= max) return files.join(', ');
  return `${files.slice(0, max).join(', ')} and ${files.length - max} more`;
}

function quoteArgs(files: string[] | undefined): string {
  if (!files || files.length === 0) return '<file>';
  const q = (f: string) => (/^[\w./-]+$/.test(f) ? f : `"${f.replace(/"/g, '\\"')}"`);
  return files.length <= 4 ? files.map(q).join(' ') : `${files.slice(0, 3).map(q).join(' ')} …`;
}

const REWRITES = 'Rewrites history: avoid on commits others have already pulled.';

type Template = (f: Facts) => Explanation;

export const templates: Record<ChangeKind, Template> = {
  start: (f) => ({
    title: f.branch ? `Watching ${f.branch} — read-only` : `Watching detached HEAD at ${f.to} — read-only`,
    details: ['Run Git commands in your own terminal; each change will appear here.'],
    why: 'Git Mirror never writes to your repository. It only reads, so it is safe on any codebase.',
  }),

  edit: (f) => ({
    title: `Edited ${fileList(f.files)}`,
    details: [`${s(f.files?.length, 'file')} changed in the working folder.`, 'These changes are not staged yet.'],
    why: 'Edits live only in your working folder until you stage them with git add.',
    suggestions: [{ label: 'Stage them', command: `git add ${quoteArgs(f.files)}` }],
  }),

  stage: (f) => ({
    title: `Staged ${fileList(f.files)}`,
    details: [`${s(f.files?.length, 'file')} moved from the working folder to the staging area.`],
    why: 'The staging area is the draft of your next commit. Only what is staged goes into it.',
    undo: `git restore --staged ${quoteArgs(f.files)}`,
    undoNote: 'Unstages them; your edits stay in the working folder.',
  }),

  'stage-mixed': (f) => ({
    title: `Files moved between the working folder and staging area`,
    details: f.moves ?? [],
    why: 'git add stages changes; git restore --staged unstages them. Your edits are kept either way.',
  }),

  unstage: (f) => ({
    title: `Unstaged ${fileList(f.files)}`,
    details: [`${s(f.files?.length, 'file')} moved back from the staging area to the working folder.`, 'Your edits are still there.'],
    why: 'Unstaging only changes what the next commit will contain. It never deletes edits.',
    undo: `git add ${quoteArgs(f.files)}`,
  }),

  discard: (f) => ({
    title: `Discarded changes to ${fileList(f.files)}`,
    details: [`${s(f.files?.length, 'file')} now match${f.files?.length === 1 ? 'es' : ''} the last commit again.`],
    why: 'Uncommitted edits are not in any commit, so Git has no copy of them.',
    safety: f.discardedStaged
      ? 'Some of these were staged; their content may still be found with git fsck --lost-found.'
      : 'Git cannot bring back uncommitted edits that were discarded. Check your editor’s undo history.',
  }),

  commit: (f) => ({
    title: `Committed ${f.to} on ${f.branch ?? 'detached HEAD'}: “${f.subject}”`,
    details: [
      `${s(f.files?.length, 'file')} from the staging area became a new commit.`,
      `${f.branch ?? 'HEAD'} moved forward from ${f.from} to ${f.to}.`,
    ],
    why: 'A commit is a permanent snapshot of the staging area. The branch label moves to the newest commit.',
    undo: 'git reset --soft HEAD~1',
    undoNote: 'Takes the commit back and leaves its changes staged.',
  }),

  'commit-initial': (f) => ({
    title: `First commit ${f.to} on ${f.branch}: “${f.subject}”`,
    details: [`${s(f.files?.length, 'file')} from the staging area became the first commit.`, `${f.branch} now exists and points to it.`],
    why: 'Before the first commit a branch has nowhere to point, so it does not really exist yet.',
  }),

  amend: (f) => ({
    title: `Amended the last commit: ${f.from} was replaced by ${f.to}`,
    details: [
      `“${f.subject}” was rewritten as a new commit ${f.to}.`,
      `The old commit ${f.from} left the branch but is still recoverable.`,
    ],
    why: 'Commits never change. Amending makes a new commit and moves the branch to it.',
    safety: REWRITES,
    undo: `git reset --soft ${f.from}`,
    undoNote: 'Puts the branch back on the old commit; the amended changes stay staged.',
  }),

  'merge-commit': (f) => ({
    title: `Merge concluded with commit ${f.to} on ${f.branch ?? 'HEAD'}`,
    details: [`The merge commit ${f.to} has two parents and joins both histories.`],
    why: 'A merge commit records that two lines of work were combined, after any conflicts were resolved.',
    undo: `git reset --keep ${f.from}`,
    undoNote: 'Only if you have not pushed the merge yet. Keeps uncommitted changes.',
  }),

  switch: (f) => ({
    title: f.created
      ? `Created branch ${f.toName} and switched to it`
      : f.branch
        ? `Switched from ${f.fromName} to ${f.toName}`
        : `Detached HEAD at ${f.to}`,
    details: f.created
      ? [`${f.toName} starts at ${f.to}, the same commit as ${f.fromName}.`, 'New commits will now move this branch, not the old one.']
      : f.branch
        ? [`HEAD now points to ${f.toName} at ${f.to}.`, 'The working folder was updated to match it.']
        : [`HEAD points straight at commit ${f.to}, not at a branch.`, 'Commits made here belong to no branch unless you create one.'],
    why: 'HEAD marks where you are. Switching moves HEAD and updates your files; no commits are created or lost.',
    safety: f.branch ? undefined : 'In detached HEAD, create a branch (git switch -c <name>) before committing so work is easy to keep.',
    undo: f.fromName ? `git switch ${f.fromName === f.from ? '--detach ' + f.from : f.fromName}` : undefined,
  }),

  'branch-create': (f) => ({
    title: `Created branch ${f.refName} at ${f.to}`,
    details: [`A new label ${f.refName} points to ${f.to}. You are still on ${f.branch ?? 'the same commit'}.`],
    why: 'A branch is just a movable label on a commit. Creating one copies nothing.',
    undo: `git branch -d ${f.refName}`,
    suggestions: [{ label: 'Switch to it', command: `git switch ${f.refName}` }],
  }),

  'branch-delete': (f) => ({
    title: `Deleted branch ${f.refName} (was ${f.from})`,
    details: f.orphanCount
      ? [`${s(f.orphanCount, 'commit')} now belong to no branch and are shown dashed.`]
      : ['Its commits are still on other branches, so nothing was lost.'],
    why: 'Deleting a branch removes the label, not the commits. Commits on no branch are cleaned up eventually.',
    undo: `git branch ${f.refName} ${f.from}`,
  }),

  'branch-rename': (f) => ({
    title: `Renamed branch ${f.oldName} to ${f.refName}`,
    details: [`Same commit ${f.to}, new name.`],
    why: 'Renaming changes only the label. The remote still has the old name until you push the new one.',
    undo: `git branch -m ${f.refName} ${f.oldName}`,
  }),

  'fast-forward': (f) => ({
    title: `Fast-forwarded ${f.branch} from ${f.from} to ${f.to}`,
    details: [`${f.branch} slid forward ${s(f.count, 'commit')} to catch up with ${f.target ?? 'the merged branch'}.`, 'No merge commit was needed because nothing had diverged.'],
    why: 'When your branch has no commits of its own, merging just moves its label forward.',
    undo: `git reset --keep ${f.from}`,
    undoNote: 'Moves the branch back; uncommitted changes are kept.',
  }),

  merge: (f) => ({
    title: `Merged ${f.target ?? 'a branch'} into ${f.branch ?? 'HEAD'} with commit ${f.to}`,
    details: [`A merge commit ${f.to} joins ${s(f.count, 'commit')} from ${f.target ?? 'the other branch'}.`, `${f.branch ?? 'HEAD'} moved from ${f.from} to ${f.to}.`],
    why: 'A merge keeps both histories as they were and adds one commit that combines them.',
    undo: `git reset --keep ${f.from}`,
    undoNote: 'Only if you have not pushed the merge yet.',
  }),

  'merge-conflict': (f) => ({
    title: `Merge stopped with ${s(f.conflicts?.length, 'conflict')}`,
    details: [`Conflicts in ${fileList(f.conflicts)}.`, 'Edit those files, then stage them with git add.'],
    why: 'Both sides changed the same lines, so Git needs you to choose the result.',
    undo: 'git merge --abort',
    undoNote: 'Returns to how things were before the merge.',
    suggestions: [{ label: 'After fixing', command: 'git add <files> && git commit' }],
  }),

  fetch: (f) => ({
    title: f.upToDate
      ? `Fetched from ${f.remoteName ?? 'the remote'} — already up to date`
      : `Fetched ${s(f.count, 'new commit')} from ${f.remoteName ?? 'the remote'}`,
    details: f.upToDate
      ? ['No remote-tracking branch moved.']
      : [`${f.remote ?? 'Remote-tracking branches'} moved${f.from ? ` from ${f.from} to ${f.to}` : ''}.`, `Your local ${f.branch ?? 'branches'} did not move.`],
    why: 'Fetch only downloads. It updates your picture of the remote and never changes your branches or files.',
    suggestions: f.upToDate || !f.branch || !f.remote
      ? undefined
      : [
          { label: 'See what is new', command: `git log HEAD..${f.remote}` },
          { label: 'Integrate by merging', command: `git merge ${f.remote}` },
          { label: 'Or by rebasing', command: `git rebase ${f.remote}` },
        ],
  }),

  pull: (f) => ({
    title: `Pulled ${f.remote ?? 'the upstream'} into ${f.branch ?? 'HEAD'}`,
    details: [
      `Fetched new commits, then ${f.target ?? 'integrated them'}.`,
      `${f.branch ?? 'HEAD'} moved from ${f.from} to ${f.to}${f.count ? ` (${s(f.count, 'commit')})` : ''}.`,
    ],
    why: 'git pull is git fetch followed by a merge (or a rebase with --rebase).',
    undo: `git reset --keep ${f.from}`,
    undoNote: 'Moves your branch back; the fetched commits stay on the remote-tracking branch.',
  }),

  push: (f) => ({
    title: `Pushed ${f.branch ?? f.refName ?? 'a branch'} to ${f.remote}`,
    details: [`${f.remote} moved${f.from ? ` from ${f.from}` : ''} to ${f.to}${f.count ? `, ${s(f.count, 'commit')} sent` : ''}.`, 'The remote now has the same commits as your branch.'],
    why: 'Push uploads your commits and moves the branch on the remote. Others will see them on their next fetch.',
    safety: 'Undoing a push rewrites shared history. Prefer git revert for commits others may have pulled.',
  }),

  reset: (f) => {
    const modeText =
      f.mode === 'soft'
        ? 'Their changes are kept and staged.'
        : f.mode === 'mixed'
          ? 'Their changes are kept in the working folder, unstaged.'
          : f.mode === 'hard'
            ? 'Their changes were removed from the working folder too.'
            : undefined;
    const sameCommit = f.from === f.to;
    return {
      title: sameCommit
        ? f.mode === 'hard'
          ? 'Reset --hard: discarded all uncommitted changes'
          : 'Reset: unstaged all changes'
        : `Reset ${f.branch ?? 'HEAD'} from ${f.from} to ${f.to}${f.orphanCount ? ` — ${s(f.orphanCount, 'commit')} left the branch` : ''}`,
      details: [
        ...(sameCommit ? [] : [`${f.branch ?? 'HEAD'} label moved back to ${f.to}.`]),
        ...(f.mode ? [`Looks like --${f.mode}. ${modeText ?? ''}`.trim()] : []),
        ...(f.orphanCount ? [`${s(f.orphanCount, 'commit')} are on no branch now, shown dashed and still recoverable.`] : []),
      ],
      why: 'reset moves the branch label. --soft keeps changes staged, --mixed keeps them unstaged, --hard throws them away.',
      safety: f.mode === 'hard' ? 'Uncommitted edits removed by --hard are not stored by Git and cannot be recovered from the reflog.' : f.orphanCount ? REWRITES : undefined,
      undo: sameCommit ? undefined : `git reset --${f.mode ?? 'soft'} ${f.from}`,
      undoNote: sameCommit ? undefined : 'Moves the branch back to where it was. The commits come back.',
    };
  },

  revert: (f) => ({
    title: `Reverted “${f.subject?.replace(/^Revert "(.*)"$/, '$1')}” with new commit ${f.to}`,
    details: ['A new commit undoes the changes of an older one.', 'History was not rewritten, so this is safe on shared branches.'],
    why: 'revert adds the opposite change instead of deleting a commit, which is why it is the safe way to undo pushed work.',
    undo: `git reset --keep ${f.from}`,
    undoNote: 'Only if you have not pushed the revert.',
  }),

  rebase: (f) => ({
    title: `Rebased ${f.branch ?? 'HEAD'} onto ${f.target ?? f.to}: ${s(f.count, 'commit')} replayed`,
    details: [
      `${s(f.count, 'new copy', 'new copies')} of your commits now sit on top of ${f.target ?? 'the new base'}.`,
      ...(f.orphanCount ? [`The ${s(f.orphanCount, 'original')} are on no branch now, shown dashed.`] : []),
      `${f.branch ?? 'HEAD'} moved from ${f.from} to ${f.to}.`,
    ],
    why: 'Rebase copies each commit onto a new base, giving a straight history. The copies have new ids.',
    safety: REWRITES,
    undo: `git reset --keep ${f.from}`,
    undoNote: 'Puts the branch back on the original commits.',
  }),

  'rebase-progress': (f) => {
    const op = f.op;
    const stepText = op?.step && op.total ? `${op.step} of ${op.total}` : 'in progress';
    return {
      title: op?.conflicts.length
        ? `Rebase stopped at ${stepText}: conflict in ${fileList(op.conflicts, 2)}`
        : `Rebase ${op?.interactive ? '(interactive) ' : ''}${stepText}${op?.headName ? ` on ${op.headName}` : ''}`,
      details: op?.conflicts.length
        ? ['Fix the conflicts, stage the files, then continue.']
        : ['Commits are being replayed one by one onto the new base.'],
      why: 'During a rebase HEAD is detached; the branch label moves only when the rebase finishes.',
      undo: 'git rebase --abort',
      undoNote: 'Stops and puts everything back as it was before the rebase.',
      suggestions: [{ label: 'Continue', command: 'git rebase --continue' }],
    };
  },

  'rebase-abort': (f) => ({
    title: `Rebase aborted — ${f.branch ?? 'HEAD'} is back at ${f.to}`,
    details: ['Everything was put back as it was before the rebase started.'],
  }),

  'cherry-pick': (f) => ({
    title: f.conflicts?.length
      ? `Cherry-pick stopped: conflict in ${fileList(f.conflicts, 2)}`
      : `Cherry-picked “${f.subject}” as ${f.to}${f.count && f.count > 1 ? ` (+${f.count - 1} more)` : ''}`,
    details: f.conflicts?.length
      ? ['Fix the conflicts, stage them, then continue.']
      : [`A copy of the commit was added on top of ${f.branch ?? 'HEAD'}.`, 'The original stays where it was; the copy has a new id.'],
    why: 'Cherry-pick copies the changes of one commit onto your current branch.',
    undo: f.conflicts?.length ? 'git cherry-pick --abort' : `git reset --keep ${f.from}`,
  }),

  'stash-push': (f) => ({
    title: `Stashed your changes: “${f.stashMessage}”`,
    details: ['Staged and unstaged edits were saved to the stash.', 'The working folder now matches the last commit.'],
    why: 'The stash is a shelf for unfinished work, so you can switch tasks with a clean folder.',
    undo: 'git stash pop',
  }),

  'stash-pop': (f) => ({
    title: `Applied and dropped stash: “${f.stashMessage}”`,
    details: ['The saved edits are back in the working folder.'],
    undo: f.stashOid ? `git stash store -m "${f.stashMessage}" ${f.stashOid}` : undefined,
    undoNote: 'Puts the stash entry back (your files keep the changes).',
  }),

  'stash-drop': (f) => ({
    title: `Dropped stash: “${f.stashMessage}”`,
    details: ['The stash entry was removed without applying it.'],
    undo: f.stashOid ? `git stash store -m "${f.stashMessage}" ${f.stashOid}` : undefined,
    undoNote: 'Works until Git cleans up unreachable objects.',
  }),

  'tag-create': (f) => ({
    title: `Tagged ${f.to} as ${f.refName}`,
    details: [`The tag ${f.refName} marks commit ${f.to}. Unlike a branch, it never moves.`],
    undo: `git tag -d ${f.refName}`,
    suggestions: [{ label: 'Share it', command: `git push origin ${f.refName}` }],
  }),

  'tag-delete': (f) => ({
    title: `Deleted tag ${f.refName} (was ${f.from})`,
    details: ['Only the label was removed; the commit is unchanged.'],
    undo: `git tag ${f.refName} ${f.from}`,
  }),

  bisect: (f) => ({
    title: f.firstBad
      ? `Bisect found the first bad commit: ${f.firstBad}`
      : f.bisectRemaining !== undefined
        ? `Bisect: about ${s(f.bisectRemaining, 'commit')} left to test, now at ${f.to}`
        : `Bisect in progress at ${f.to}`,
    details: [
      'Commits marked good show ✓, commits marked bad show ✗.',
      f.firstBad ? 'Run git bisect reset to return to your branch.' : 'Test this commit, then mark it good or bad.',
    ],
    why: 'Bisect halves the suspect range at each step, so even 1,000 commits take about 10 tests.',
    undo: 'git bisect reset',
  }),

  'operation-abort': (f) => ({
    title: `${f.op?.kind ? f.op.kind[0].toUpperCase() + f.op.kind.slice(1) : 'Operation'} aborted`,
    details: ['The repository is back where it was before it started.'],
  }),

  neutral: (f) => ({
    title: f.moves && f.moves.length ? f.moves[0] : 'The repository changed',
    details: f.moves?.slice(1) ?? [],
    why: 'Git Mirror shows this neutral description because the change did not match a known pattern.',
  }),
};

export function explain(f: Facts): Explanation {
  return templates[f.kind](f);
}
