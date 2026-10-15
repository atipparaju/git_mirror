// Reflogs are plain text files that Git appends to on every ref update. Reading them
// directly is cheap, exact and read-only, and gives the best evidence of what command ran.
import { promises as fs } from 'node:fs';
import path from 'node:path';

export interface ReflogEntry {
  ref: string; // "HEAD", "refs/heads/main", "refs/remotes/origin/main"
  old: string;
  new: string;
  time: number; // unix seconds
  message: string;
}

const ZERO = /^0+$/;

export function isZeroOid(oid: string): boolean {
  return ZERO.test(oid);
}

export function parseReflog(ref: string, text: string): ReflogEntry[] {
  const out: ReflogEntry[] = [];
  for (const line of text.split('\n')) {
    if (!line) continue;
    const tab = line.indexOf('\t');
    const head = tab >= 0 ? line.slice(0, tab) : line;
    const message = tab >= 0 ? line.slice(tab + 1) : '';
    const m = /^([0-9a-f]+) ([0-9a-f]+) .*> (\d+) [+-]\d{4}$/.exec(head);
    if (!m) continue;
    out.push({ ref, old: m[1], new: m[2], time: Number(m[3]), message });
  }
  return out;
}

/** Where the reflog file for a ref lives. HEAD is per worktree; branch logs are shared. */
export function reflogPath(gitDir: string, commonDir: string, ref: string): string {
  if (ref === 'HEAD') return path.join(gitDir, 'logs', 'HEAD');
  return path.join(commonDir, 'logs', ...ref.split('/'));
}

/**
 * Tracks how far each reflog has been read, so each snapshot can ask
 * "which entries were appended since last time?".
 */
export class ReflogCursor {
  private sizes = new Map<string, number>();

  constructor(private gitDir: string, private commonDir: string) {}

  /** Read entries appended since the last call for this ref. First call primes the cursor and returns []. */
  async readNew(ref: string): Promise<ReflogEntry[]> {
    const file = reflogPath(this.gitDir, this.commonDir, ref);
    let stat;
    try {
      stat = await fs.stat(file);
    } catch {
      this.sizes.set(ref, 0);
      return [];
    }
    const prev = this.sizes.get(ref);
    this.sizes.set(ref, stat.size);
    if (prev === undefined) return [];
    if (stat.size === prev) return [];
    if (stat.size < prev) {
      // Rewritten (reflog expire, branch deleted and recreated). Treat the last line as new.
      const all = parseReflog(ref, await fs.readFile(file, 'utf8'));
      return all.slice(-1);
    }
    const fh = await fs.open(file, 'r');
    try {
      const len = stat.size - prev;
      const buf = Buffer.alloc(len);
      await fh.read(buf, 0, len, prev);
      return parseReflog(ref, buf.toString('utf8'));
    } finally {
      await fh.close();
    }
  }

  /** Mark a ref's log as read up to now, without returning entries. */
  async prime(ref: string): Promise<void> {
    await this.readNew(ref);
  }

  forget(ref: string): void {
    this.sizes.delete(ref);
  }
}

/** Read the last `limit` entries of a reflog, newest first. */
export async function readReflogTail(gitDir: string, commonDir: string, ref: string, limit: number): Promise<ReflogEntry[]> {
  try {
    const text = await fs.readFile(reflogPath(gitDir, commonDir, ref), 'utf8');
    return parseReflog(ref, text).slice(-limit).reverse();
  } catch {
    return [];
  }
}
