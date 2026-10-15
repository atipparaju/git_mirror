// The only place Git Mirror runs git. Everything here is read-only by construction:
// a fixed allowlist of subcommands, with per-subcommand argument checks, and
// GIT_OPTIONAL_LOCKS=0 so `git status` never takes the index lock or rewrites the index.
import { execFile } from 'node:child_process';

/** Subcommands Git Mirror may run. Anything else is a bug and throws. */
export const ALLOWED_SUBCOMMANDS = new Set([
  'status',
  'for-each-ref',
  'log',
  'rev-parse',
  'reflog',
  'cat-file',
  'diff',
  'ls-files',
  'stash',
  'version',
]);

/** Flags that could make a read command write a file or run external programs. */
const FORBIDDEN_FLAGS = [/^--output(=|$)/, /^--ext-diff$/, /^--textconv$/, /^-o$/, /^--exec(=|$)/];

export class ReadOnlyViolation extends Error {}

export function assertReadOnly(args: string[]): void {
  const sub = args[0];
  if (!sub || !ALLOWED_SUBCOMMANDS.has(sub)) {
    throw new ReadOnlyViolation(`git ${sub ?? '(none)'} is not on the read-only allowlist`);
  }
  // `git stash` and `git reflog` have write subcommands; only their listing forms are allowed.
  if (sub === 'stash' && args[1] !== 'list') {
    throw new ReadOnlyViolation(`only "git stash list" is allowed, got "git stash ${args[1] ?? ''}"`);
  }
  if (sub === 'reflog' && args[1] !== undefined && !['show'].includes(args[1]) && !args[1].startsWith('-')) {
    throw new ReadOnlyViolation(`only "git reflog show" is allowed, got "git reflog ${args[1]}"`);
  }
  for (const a of args.slice(1)) {
    if (FORBIDDEN_FLAGS.some((re) => re.test(a))) {
      throw new ReadOnlyViolation(`flag ${a} is not allowed`);
    }
  }
}

/** Config overrides applied to every call so the person's config cannot make a read run programs. */
const SAFE_CONFIG = [
  '-c', 'core.quotePath=false',
  '-c', 'color.ui=false',
  '-c', 'log.showSignature=false',
  '-c', 'diff.external=',
  '-c', 'core.pager=cat',
];

export interface GitOptions {
  cwd: string;
  allowFail?: boolean;
  maxBuffer?: number;
}

export interface GitResult {
  stdout: string;
  code: number;
}

let callCount = 0;
/** Number of git processes started, for tests and diagnostics. */
export function gitCallCount(): number {
  return callCount;
}

export function git(args: string[], opts: GitOptions): Promise<GitResult> {
  assertReadOnly(args);
  callCount++;
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      [...SAFE_CONFIG, '--no-pager', ...args],
      {
        cwd: opts.cwd,
        maxBuffer: opts.maxBuffer ?? 64 * 1024 * 1024,
        windowsHide: true,
        env: {
          ...process.env,
          GIT_OPTIONAL_LOCKS: '0',
          GIT_TERMINAL_PROMPT: '0',
          GIT_PAGER: 'cat',
          PAGER: 'cat',
          LC_ALL: 'C',
          // Never let a read open an editor or ask for credentials.
          GIT_EDITOR: 'true',
          GIT_ASKPASS: '',
        },
      },
      (err, stdout) => {
        if (err) {
          const code = typeof (err as NodeJS.ErrnoException & { code?: unknown }).code === 'number'
            ? ((err as unknown as { code: number }).code)
            : 1;
          if (opts.allowFail) {
            resolve({ stdout: stdout ?? '', code });
            return;
          }
          reject(new Error(`git ${args.join(' ')} failed: ${err.message}`));
          return;
        }
        resolve({ stdout, code: 0 });
      },
    );
  });
}
