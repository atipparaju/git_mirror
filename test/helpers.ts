// Test helpers: build throwaway repositories and act as "the person at the terminal".
// The tests may run any git command; only Git Mirror itself is read-only.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { findRepo } from '../src/snapshot.js';
import { Session } from '../src/session.js';
import type { Change } from '../src/shared/types.js';

const ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
  GIT_EDITOR: 'true',
  GIT_SEQUENCE_EDITOR: 'true',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_MERGE_AUTOEDIT: 'no',
};

export class Repo {
  constructor(public dir: string) {}

  static create(name = 'repo'): Repo {
    const base = mkdtempSync(path.join(tmpdir(), 'gitmirror-test-'));
    const dir = path.join(base, name);
    mkdirSync(dir);
    const r = new Repo(dir);
    r.git('init', '-q', '-b', 'main');
    r.git('config', 'core.logAllRefUpdates', 'true');
    r.git('config', 'commit.gpgsign', 'false');
    return r;
  }

  /** A bare "remote" next to this repo, wired up as origin and pushed to. */
  addRemote(): Repo {
    const remoteDir = path.join(path.dirname(this.dir), 'remote.git');
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remoteDir], { env: ENV });
    this.git('remote', 'add', 'origin', remoteDir);
    return new Repo(remoteDir);
  }

  /** A second clone, for "someone else pushed" scenarios. */
  cloneOther(remote: Repo): Repo {
    const dir = path.join(path.dirname(this.dir), 'other');
    execFileSync('git', ['clone', '-q', remote.dir, dir], { env: ENV });
    return new Repo(dir);
  }

  git(...args: string[]): string {
    return execFileSync('git', args, { cwd: this.dir, env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  }

  gitWithEnv(env: Record<string, string>, ...args: string[]): string {
    return execFileSync('git', args, { cwd: this.dir, env: { ...ENV, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  }

  /** Run git and ignore a non-zero exit (for commands that stop on a conflict). */
  gitMayFail(...args: string[]): void {
    try {
      this.git(...args);
    } catch {
      /* expected */
    }
  }

  write(file: string, content: string): void {
    const p = path.join(this.dir, file);
    mkdirSync(path.dirname(p), { recursive: true });
    writeFileSync(p, content);
  }

  commitFile(file: string, content: string, message: string): string {
    this.write(file, content);
    this.git('add', file);
    this.git('commit', '-q', '-m', message);
    return this.git('rev-parse', 'HEAD').trim();
  }

  cleanup(): void {
    rmSync(path.dirname(this.dir), { recursive: true, force: true });
  }
}

export async function watch(repo: Repo, depth = 50): Promise<Session> {
  const info = await findRepo(repo.dir);
  const s = new Session(info, { depth });
  await s.init();
  return s;
}

/** Run the person's commands, then let the session name what happened. */
export async function step(session: Session, fn: () => void): Promise<Change | null> {
  fn();
  const r = await session.refresh();
  return r?.change ?? null;
}

/** Hash every file under .git so tests can prove Git Mirror wrote nothing. */
export function hashGitDir(dir: string): string {
  const h = createHash('sha256');
  const walk = (p: string) => {
    for (const name of readdirSync(p).sort()) {
      const full = path.join(p, name);
      const st = statSync(full);
      if (st.isDirectory()) walk(full);
      else {
        h.update(full);
        h.update(readFileSync(full));
        h.update(String(st.mtimeMs));
      }
    }
  };
  walk(path.join(dir, '.git'));
  return h.digest('hex');
}
