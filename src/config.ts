// Settings from flags or a config file (.gitmirrorrc.json in the repo root or home folder).
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface Config {
  port: number;
  depth: number;
  open: boolean;
  mode: 'learn' | 'focus';
  presenter: boolean;
  poll: boolean;
  ignore: string[];
  cwd: string;
}

export const DEFAULTS: Config = {
  port: 4711,
  depth: 50,
  open: true,
  mode: 'learn',
  presenter: false,
  poll: false,
  ignore: [],
  cwd: process.cwd(),
};

export const HELP = `gitmirror — a live, animated, read-only mirror of your Git repository

Usage: gitmirror [options]

Run it inside a repository (or any folder in one). A page opens in your browser;
keep using Git in your own terminal and every change shows up there, explained.

Options:
  -p, --port <n>       Port to listen on (default 4711, next free port if taken)
  -d, --depth <n>      Commits to show before "load more" (default 50)
      --focus          Start in Focus mode (compact, no teaching text)
      --presenter      Start in presenter view (large type, for projectors)
      --no-open        Do not open the browser
      --poll           Poll every 2 s instead of watching files (network drives, some WSL)
      --ignore <glob>  Extra paths not to watch (repeatable)
  -C <path>            Run as if started in <path>
  -v, --version        Print the version
  -h, --help           Show this help

Git Mirror only reads. It never runs a command that changes your repository,
never fetches, and never sends anything off your machine.`;

export class UsageError extends Error {}

export function parseArgs(argv: string[]): Partial<Config> & { help?: boolean; version?: boolean } {
  const out: Partial<Config> & { help?: boolean; version?: boolean } = {};
  const num = (flag: string, v: string | undefined) => {
    const n = Number(v);
    if (!v || !Number.isInteger(n) || n < 0) throw new UsageError(`${flag} needs a whole number`);
    return n;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const [flag, inline] = a.startsWith('--') && a.includes('=') ? [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)] : [a, undefined];
    const value = () => inline ?? argv[++i];
    switch (flag) {
      case '-p':
      case '--port':
        out.port = num(flag, value());
        break;
      case '-d':
      case '--depth':
        out.depth = Math.max(10, num(flag, value()));
        break;
      case '--focus':
        out.mode = 'focus';
        break;
      case '--learn':
        out.mode = 'learn';
        break;
      case '--presenter':
        out.presenter = true;
        break;
      case '--no-open':
        out.open = false;
        break;
      case '--poll':
        out.poll = true;
        break;
      case '--ignore':
        out.ignore = [...(out.ignore ?? []), value()];
        break;
      case '-C':
        out.cwd = path.resolve(value());
        break;
      case '-h':
      case '--help':
        out.help = true;
        break;
      case '-v':
      case '--version':
        out.version = true;
        break;
      default:
        throw new UsageError(`Unknown option: ${a}`);
    }
  }
  return out;
}

async function readJson(file: string): Promise<Partial<Config>> {
  try {
    const raw = JSON.parse(await fs.readFile(file, 'utf8'));
    const out: Partial<Config> = {};
    if (Number.isInteger(raw.port)) out.port = raw.port;
    if (Number.isInteger(raw.depth)) out.depth = Math.max(10, raw.depth);
    if (raw.mode === 'learn' || raw.mode === 'focus') out.mode = raw.mode;
    if (typeof raw.open === 'boolean') out.open = raw.open;
    if (typeof raw.presenter === 'boolean') out.presenter = raw.presenter;
    if (typeof raw.poll === 'boolean') out.poll = raw.poll;
    if (Array.isArray(raw.ignore)) out.ignore = raw.ignore.filter((x: unknown) => typeof x === 'string');
    return out;
  } catch {
    return {};
  }
}

/** Flags beat the repo's config file, which beats the home config file, which beats defaults. */
export async function loadConfig(flags: Partial<Config>, repoRoot: string): Promise<Config> {
  const home = await readJson(path.join(os.homedir(), '.gitmirrorrc.json'));
  const repo = await readJson(path.join(repoRoot, '.gitmirrorrc.json'));
  return { ...DEFAULTS, ...home, ...repo, ...flags };
}
