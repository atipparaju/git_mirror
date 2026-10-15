#!/usr/bin/env node
// gitmirror: watch the repository you are in and mirror it in the browser.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HELP, loadConfig, parseArgs, UsageError } from './config.js';
import { git } from './git.js';
import { openBrowser } from './open-browser.js';
import { MirrorServer } from './server.js';
import { Session } from './session.js';
import { findRepo, NotARepoError } from './snapshot.js';
import { RepoWatcher } from './watcher.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(path.join(here, '..', 'package.json'), 'utf8')) as { version: string };

const dim = (s: string) => (process.stdout.isTTY ? `\x1b[2m${s}\x1b[0m` : s);
const bold = (s: string) => (process.stdout.isTTY ? `\x1b[1m${s}\x1b[0m` : s);

async function main(): Promise<void> {
  let flags;
  try {
    flags = parseArgs(process.argv.slice(2));
  } catch (err) {
    if (err instanceof UsageError) {
      console.error(`gitmirror: ${err.message}\n\n${HELP}`);
      process.exit(2);
    }
    throw err;
  }
  if (flags.help) {
    console.log(HELP);
    return;
  }
  if (flags.version) {
    console.log(pkg.version);
    return;
  }

  const cwd = flags.cwd ?? process.cwd();
  try {
    await git(['version'], { cwd });
  } catch {
    console.error('gitmirror: could not run git. Install Git and make sure it is on your PATH.');
    process.exit(1);
  }

  let repo;
  try {
    repo = await findRepo(cwd);
  } catch (err) {
    if (err instanceof NotARepoError) {
      console.error(`gitmirror: ${err.message}\nRun gitmirror inside a Git repository, or pass -C <path>.`);
      process.exit(1);
    }
    throw err;
  }

  const config = await loadConfig(flags, repo.root);
  const session = new Session(repo, { depth: config.depth });
  const snapshot = await session.init();

  const server = new MirrorServer(session, {
    port: config.port,
    webRoot: path.join(here, 'web'),
    version: pkg.version,
    clientOptions: { mode: config.mode, presenter: config.presenter },
  });
  await server.listen();

  const onSettled = async () => {
    try {
      const result = await session.refresh();
      if (result) {
        server.broadcast({ type: 'change', change: result.change, snapshot: session.snapshot, previous: result.previous, replacesId: result.replacesId });
        if (result.change.kind !== 'edit') console.log(dim(`  ${new Date().toLocaleTimeString()}  `) + result.change.explanation.title);
      } else {
        server.broadcast({ type: 'snapshot', snapshot: session.snapshot });
      }
    } catch (err) {
      console.error(dim(`  could not read the repository: ${(err as Error).message}`));
    }
  };

  const watcher = new RepoWatcher(repo, () => void onSettled(), {
    poll: config.poll,
    extraIgnores: config.ignore,
    onError: (err) => console.error(dim(`  file watching failed (${err.message}); polling every 2 s instead`)),
  });
  await watcher.start();

  const where = snapshot.head.kind === 'branch' ? `branch ${snapshot.head.branch}` : `detached HEAD at ${snapshot.head.oid.slice(0, 7)}`;
  const notes = [repo.isShallow ? 'shallow clone' : '', repo.isWorktree ? 'linked worktree' : '', watcher.polling ? 'polling' : ''].filter(Boolean);
  console.log(`  Watching ${bold(repo.name)} (${where}) — read-only${notes.length ? dim(` · ${notes.join(' · ')}`) : ''}`);
  console.log(`  Open ${server.url}`);
  console.log(dim('  Press Ctrl+C to stop.'));
  if (config.open) openBrowser(server.url);

  const stop = async () => {
    await watcher.close();
    await server.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void stop());
  process.on('SIGTERM', () => void stop());
}

main().catch((err) => {
  console.error(`gitmirror: ${(err as Error).stack ?? err}`);
  process.exit(1);
});
