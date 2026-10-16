// Types shared by the CLI (which builds them) and the page (which draws them).
// Keep this file free of Node imports so the browser bundle can use it.

export type Oid = string;

export interface RepoInfo {
  name: string;
  root: string;
  gitDir: string;
  commonDir: string;
  isShallow: boolean;
  isWorktree: boolean;
}

export type Head =
  | { kind: 'branch'; branch: string; oid: Oid | null } // oid null = unborn branch (no commits yet)
  | { kind: 'detached'; oid: Oid };

export interface BranchRef {
  name: string; // "main" or "origin/main"
  oid: Oid;
  upstream?: string; // "origin/main"
  ahead?: number;
  behind?: number;
  gone?: boolean; // upstream was deleted
}

export interface TagRef {
  name: string;
  oid: Oid; // the commit the tag points at (peeled)
}

export interface StashEntry {
  ref: string; // stash@{0}
  oid: Oid;
  message: string;
}

export interface Commit {
  oid: Oid;
  parents: Oid[];
  subject: string;
  author: string;
  time: number; // unix seconds
}

export type FileStatus = 'M' | 'A' | 'D' | 'R' | 'C' | 'T' | 'U' | '?';

export interface FileEntry {
  path: string;
  status: FileStatus;
  origPath?: string; // for renames and copies
  added?: number; // lines, when known
  removed?: number;
  binary?: boolean;
}

export type OperationKind = 'rebase' | 'merge' | 'cherry-pick' | 'revert' | 'bisect' | 'am';

export interface Operation {
  kind: OperationKind;
  interactive?: boolean;
  step?: number; // 1-based step being replayed
  total?: number;
  onto?: Oid;
  headName?: string; // branch being rebased
  mergeHeads?: Oid[];
  pickedOid?: Oid; // CHERRY_PICK_HEAD or REVERT_HEAD
  bisect?: { bad?: Oid; good: Oid[]; skip: Oid[] };
  conflicts: string[];
  continueCommand?: string;
  abortCommand?: string;
}

export interface RecoverableCommit {
  oid: Oid;
  subject: string;
  leftAt: number; // ms timestamp when we saw it leave every branch (or 0 if found in the reflog at start)
  reflogRef?: string; // "HEAD@{3}"
  restoreCommand: string;
}

export interface Snapshot {
  id: number;
  takenAt: number; // ms
  repo: RepoInfo;
  head: Head;
  branches: BranchRef[];
  remoteBranches: BranchRef[];
  tags: TagRef[];
  stash: StashEntry[];
  commits: Commit[]; // topo order, newest first; includes recoverable commits
  hasMoreHistory: boolean;
  depth: number;
  recoverable: RecoverableCommit[];
  staged: FileEntry[]; // index differs from HEAD
  unstaged: FileEntry[]; // working tree differs from index (tracked files)
  untracked: FileEntry[];
  conflicted: FileEntry[];
  operation: Operation | null;
  lastFetch: number | null; // ms, from FETCH_HEAD
  remotes: string[];
  ahead?: number;
  behind?: number;
  upstream?: string;
}

export type ChangeKind =
  | 'start'
  | 'edit'
  | 'stage'
  | 'unstage'
  | 'discard'
  | 'stage-mixed'
  | 'commit'
  | 'commit-initial'
  | 'amend'
  | 'merge-commit'
  | 'switch'
  | 'branch-create'
  | 'branch-delete'
  | 'branch-rename'
  | 'fast-forward'
  | 'merge'
  | 'merge-conflict'
  | 'fetch'
  | 'pull'
  | 'push'
  | 'reset'
  | 'revert'
  | 'rebase'
  | 'rebase-progress'
  | 'rebase-abort'
  | 'cherry-pick'
  | 'stash-push'
  | 'stash-pop'
  | 'stash-drop'
  | 'tag-create'
  | 'tag-delete'
  | 'bisect'
  | 'operation-abort'
  | 'neutral';

export type Area = 'untracked' | 'unstaged' | 'staged' | 'conflicted' | 'committed' | 'gone';

export interface FileMove {
  path: string;
  from: Area | 'new';
  to: Area;
}

export interface RefMove {
  name: string; // "main", "origin/main", "HEAD", "tag:v1"
  from: Oid | null;
  to: Oid | null;
}

export interface Explanation {
  title: string; // "Reset main from e4f5a6b to b2c3d4e — 3 commits left the branch"
  details: string[]; // what moved, one line each
  why?: string; // Learn mode only
  safety?: string; // Learn mode only
  undo?: string; // a command
  undoNote?: string;
  suggestions?: { label: string; command: string }[];
}

export interface Change {
  id: number;
  kind: ChangeKind;
  at: number; // ms
  beforeId: number | null;
  afterId: number;
  evidence: string[]; // reflog lines and state files that named this change
  fileMoves: FileMove[];
  refMoves: RefMove[];
  newCommits: Oid[];
  orphaned: Oid[]; // commits that just left every branch
  restored: Oid[]; // commits that came back onto a branch
  groupedCount?: number; // e.g. 10 commits replayed by one rebase
  explanation: Explanation;
}

// Messages over the WebSocket.
export type ServerMessage =
  | { type: 'hello'; snapshot: Snapshot; timeline: Change[]; version: string; options: ClientOptions }
  | { type: 'change'; change: Change; snapshot: Snapshot; previous: Snapshot | null; replacesId?: number }
  | { type: 'snapshot'; snapshot: Snapshot }
  | { type: 'replay'; change: Change; before: Snapshot; after: Snapshot }
  | { type: 'history'; history: BranchHistory }
  | { type: 'error'; message: string };

export type ClientMessage =
  | { type: 'more-history' }
  | { type: 'replay'; changeId: number }
  | { type: 'history'; branch: string | null; scope: HistoryScope };

export type HistoryScope = 'branch' | 'all';

export interface HistoryFile {
  path: string;
  status: 'A' | 'M' | 'D' | 'T';
  added?: number;
  removed?: number;
  binary?: boolean;
}

export interface HistoryCommit extends Commit {
  files: HistoryFile[];
}

/** A branch's commits, oldest first, for the history replay. */
export interface BranchHistory {
  branch: string | null; // null = detached HEAD
  tip: Oid;
  scope: HistoryScope;
  /** For scope "branch": the branch it split from and the commit where it split. */
  baseName?: string;
  base?: HistoryCommit;
  commits: HistoryCommit[];
  total: number; // commits in scope, before the cap
  capped: boolean;
  note?: string; // e.g. "main is the default branch, so this is its full history"
}

export interface ClientOptions {
  mode: 'learn' | 'focus';
  presenter: boolean;
}
