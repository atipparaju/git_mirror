// The server binds to 127.0.0.1, demands the per-session token, and rejects
// foreign Host headers (DNS rebinding) and foreign Origins on the WebSocket.
import { mkdirSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { MirrorServer } from '../src/server.js';
import { Repo, watch } from './helpers.js';

let repo: Repo;
let server: MirrorServer | null = null;
afterEach(async () => {
  await server?.close();
  server = null;
  repo?.cleanup();
});

async function start(): Promise<MirrorServer> {
  repo = Repo.create();
  repo.commitFile('a.txt', 'a\n', 'A');
  const webRoot = path.join(path.dirname(repo.dir), 'web');
  mkdirSync(webRoot);
  writeFileSync(path.join(webRoot, 'index.html'), '<!doctype html><title>t</title>');
  const session = await watch(repo);
  server = new MirrorServer(session, { port: 0, webRoot, version: 'test', clientOptions: { mode: 'learn', presenter: false } });
  await server.listen();
  return server;
}

function get(s: MirrorServer, p: string, headers: Record<string, string> = {}, method = 'GET'): Promise<{ status: number; headers: Record<string, unknown>; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: s.port, path: p, method, headers: { host: `127.0.0.1:${s.port}`, ...headers } }, (res) => {
      let body = '';
      res.on('data', (d) => (body += d));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('server', () => {
  it('serves the page only with the token, then via the cookie it sets', async () => {
    const s = await start();
    expect((await get(s, '/')).status).toBe(403);
    expect((await get(s, '/?t=wrong')).status).toBe(403);
    const ok = await get(s, `/?t=${s.token}`);
    expect(ok.status).toBe(200);
    expect(String(ok.headers['set-cookie'])).toContain('HttpOnly');
    expect(String(ok.headers['content-security-policy'])).toContain("default-src 'self'");
    expect((await get(s, '/index.html', { cookie: `gitmirror=${s.token}` })).status).toBe(200);
  });

  it('rejects other Host headers (DNS rebinding) and non-GET methods', async () => {
    const s = await start();
    expect((await get(s, `/?t=${s.token}`, { host: `evil.example:${s.port}` })).status).toBe(403);
    expect((await get(s, `/?t=${s.token}`, {}, 'POST')).status).toBe(405);
  });

  it('does not serve files outside the web root', async () => {
    const s = await start();
    expect((await get(s, `/..%2f..%2fetc%2fpasswd?t=${s.token}`)).status).toBe(404);
  });

  it('streams the snapshot over the WebSocket, and refuses foreign origins', async () => {
    const s = await start();
    const hello = await new Promise<{ type: string; snapshot: { repo: { name: string } } }>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${s.port}/ws?t=${s.token}`, { origin: `http://127.0.0.1:${s.port}` });
      ws.on('message', (d) => {
        resolve(JSON.parse(String(d)));
        ws.close();
      });
      ws.on('error', reject);
    });
    expect(hello.type).toBe('hello');
    expect(hello.snapshot.repo.name).toBe('repo');

    const refused = await new Promise<boolean>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${s.port}/ws?t=${s.token}`, { origin: 'https://evil.example' });
      ws.on('open', () => resolve(false));
      ws.on('error', () => resolve(true));
    });
    expect(refused).toBe(true);

    const noToken = await new Promise<boolean>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${s.port}/ws`);
      ws.on('open', () => resolve(false));
      ws.on('error', () => resolve(true));
    });
    expect(noToken).toBe(true);
  });
});
