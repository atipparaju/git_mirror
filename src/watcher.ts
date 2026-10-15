// Watches the repository for changes from any tool (terminal, IDE, GUI client) and
// calls back once each burst of file events settles. Event-driven: no work while idle.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { watch, type FSWatcher } from 'chokidar';
import ignorePkg, { type Ignore } from 'ignore';

// `ignore` is CommonJS; under NodeNext its default export arrives as the module object.
const ignore = ((ignorePkg as unknown as { default?: unknown }).default ?? ignorePkg) as unknown as () => Ignore;
import type { RepoInfo } from './shared/types.js';

export interface WatcherOptions {
  settleMs?: number; // wait this long after the last event (PRD: 150 ms)
  maxWaitMs?: number; // but never longer than this during a continuous burst
  poll?: boolean; // force polling (network drives, some WSL setups)
  extraIgnores?: string[];
  onError?: (err: Error) => void;
}

const GIT_DIR_IGNORES = [/[\\/]objects[\\/]/, /[\\/]hooks[\\/]/, /\.lock$/, /[\\/]lfs[\\/]/, /[\\/]modules[\\/]/, /[\\/]fsmonitor--daemon/];

async function loadIgnores(repo: RepoInfo, extra: string[]): Promise<Ignore> {
  const ig = ignore();
  for (const f of [path.join(repo.root, '.gitignore'), path.join(repo.commonDir, 'info', 'exclude')]) {
    try {
      ig.add(await fs.readFile(f, 'utf8'));
    } catch {
      /* none */
    }
  }
  ig.add(extra);
  return ig;
}

export class RepoWatcher {
  private watchers: FSWatcher[] = [];
  private timer: NodeJS.Timeout | null = null;
  private firstEventAt = 0;
  private pollTimer: NodeJS.Timeout | null = null;
  private ig: Ignore | null = null;
  private settleMs: number;
  private maxWaitMs: number;
  polling = false;

  constructor(private repo: RepoInfo, private onSettled: () => void, private opts: WatcherOptions = {}) {
    this.settleMs = opts.settleMs ?? 150;
    this.maxWaitMs = opts.maxWaitMs ?? 800;
  }

  async start(): Promise<void> {
    if (this.opts.poll) {
      this.startPolling();
      return;
    }
    this.ig = await loadIgnores(this.repo, this.opts.extraIgnores ?? []);
    const gitDirs = [...new Set([this.repo.gitDir, this.repo.commonDir])];
    const gitWatcher = watch(gitDirs, {
      ignoreInitial: true,
      ignored: (p: string) => GIT_DIR_IGNORES.some((re) => re.test(p)),
      depth: 6,
    });
    // Git prints forward slashes on Windows; chokidar reports native paths.
    const root = path.resolve(this.repo.root);
    const rootGit = path.join(root, '.git');
    const workWatcher = watch(root, {
      ignoreInitial: true,
      ignored: (raw: string) => {
        const p = path.resolve(raw);
        if (p === root) return false;
        if (p === rootGit || p.startsWith(rootGit + path.sep)) return true;
        const rel = path.relative(root, p).split(path.sep).join('/');
        if (!rel || rel.startsWith('..')) return false;
        if (rel === '.gitignore') this.reloadIgnores();
        try {
          return this.ig!.ignores(rel) || this.ig!.ignores(rel + '/');
        } catch {
          return false;
        }
      },
    });
    for (const w of [gitWatcher, workWatcher]) {
      w.on('all', () => this.kick());
      w.on('error', (err) => this.fallBackToPolling(err as Error));
      this.watchers.push(w);
    }
    await Promise.all(this.watchers.map((w) => new Promise<void>((r) => w.once('ready', () => r()))));
  }

  private reloadIgnores(): void {
    loadIgnores(this.repo, this.opts.extraIgnores ?? []).then((ig) => (this.ig = ig));
  }

  /** Debounce: settle after `settleMs` quiet, but fire at least every `maxWaitMs`. */
  kick(): void {
    const now = Date.now();
    if (!this.timer) this.firstEventAt = now;
    if (this.timer) clearTimeout(this.timer);
    const waited = now - this.firstEventAt;
    const delay = Math.max(0, Math.min(this.settleMs, this.maxWaitMs - waited));
    this.timer = setTimeout(() => {
      this.timer = null;
      this.onSettled();
    }, delay);
  }

  private fallBackToPolling(err: Error): void {
    if (this.polling) return;
    this.opts.onError?.(err);
    for (const w of this.watchers) void w.close();
    this.watchers = [];
    this.startPolling();
  }

  /** PRD: when file watching is unreliable, fall back to a light poll every 2 s. */
  private startPolling(): void {
    this.polling = true;
    this.pollTimer = setInterval(() => this.onSettled(), 2000);
  }

  async close(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    if (this.pollTimer) clearInterval(this.pollTimer);
    await Promise.all(this.watchers.map((w) => w.close()));
  }
}
