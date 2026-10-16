// Serves the page and streams changes over a WebSocket, on 127.0.0.1 only.
// Every request must carry the per-session token (in the URL or the cookie it sets),
// and the Host header must be the loopback address, which blocks other local pages
// and DNS-rebinding attacks from reading the repository.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import type { ClientMessage, ClientOptions, ServerMessage } from './shared/types.js';
import type { Session } from './session.js';
import { readBranchHistory } from './history.js';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cache-Control': 'no-store',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};

export interface ServerOptions {
  port: number;
  host?: string;
  webRoot: string;
  version: string;
  clientOptions: ClientOptions;
  token?: string;
}

export class MirrorServer {
  readonly token: string;
  private server: Server;
  private wss: WebSocketServer;
  private clients = new Set<WebSocket>();
  port = 0;
  host: string;

  constructor(private session: Session, private opts: ServerOptions) {
    this.token = opts.token ?? randomBytes(16).toString('hex');
    this.host = opts.host ?? '127.0.0.1';
    this.server = createServer((req, res) => void this.handle(req, res));
    this.wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
    this.server.on('upgrade', (req, socket, head) => {
      if (!this.hostOk(req) || !this.originOk(req) || !this.authorized(req)) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => this.onClient(ws));
    });
  }

  /** Listen on the requested port, or the next free one. */
  async listen(): Promise<void> {
    let port = this.opts.port;
    for (let attempt = 0; attempt < 20; attempt++) {
      try {
        await new Promise<void>((resolve, reject) => {
          const onError = (err: NodeJS.ErrnoException) => {
            this.server.off('listening', onListening);
            reject(err);
          };
          const onListening = () => {
            this.server.off('error', onError);
            resolve();
          };
          this.server.once('error', onError);
          this.server.once('listening', onListening);
          this.server.listen(port, this.host);
        });
        const addr = this.server.address();
        this.port = typeof addr === 'object' && addr ? addr.port : port;
        return;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EADDRINUSE' || port === 0) throw err;
        port++;
      }
    }
    throw new Error('No free port found');
  }

  get url(): string {
    return `http://${this.host}:${this.port}/?t=${this.token}`;
  }

  broadcast(msg: ServerMessage): void {
    const text = JSON.stringify(msg);
    for (const ws of this.clients) if (ws.readyState === ws.OPEN) ws.send(text);
  }

  async close(): Promise<void> {
    for (const ws of this.clients) ws.terminate();
    await new Promise<void>((r) => this.wss.close(() => r()));
    await new Promise<void>((r) => this.server.close(() => r()));
  }

  private tokenMatches(candidate: string | undefined | null): boolean {
    if (!candidate) return false;
    const a = Buffer.from(candidate);
    const b = Buffer.from(this.token);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  private authorized(req: IncomingMessage): boolean {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (this.tokenMatches(url.searchParams.get('t'))) return true;
    const cookie = /(?:^|;\s*)gitmirror=([0-9a-f]+)/.exec(req.headers.cookie ?? '')?.[1];
    return this.tokenMatches(cookie);
  }

  private hostOk(req: IncomingMessage): boolean {
    const host = req.headers.host ?? '';
    return host === `${this.host}:${this.port}` || host === `localhost:${this.port}` || host === `[::1]:${this.port}`;
  }

  private originOk(req: IncomingMessage): boolean {
    const origin = req.headers.origin;
    if (!origin) return true; // non-browser clients
    return origin === `http://${this.host}:${this.port}` || origin === `http://localhost:${this.port}`;
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!this.hostOk(req)) return this.deny(res, 'Bad host');
    if (req.method !== 'GET' && req.method !== 'HEAD') return this.deny(res, 'Read-only', 405);
    if (!this.authorized(req)) {
      return this.deny(res, 'Missing or wrong session token. Open the link printed in your terminal.');
    }
    const url = new URL(req.url ?? '/', 'http://localhost');
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/' || rel === '') rel = '/index.html';
    const file = path.resolve(this.opts.webRoot, '.' + rel);
    if (!file.startsWith(path.resolve(this.opts.webRoot) + path.sep)) return this.deny(res, 'Not found', 404);
    try {
      const body = await fs.readFile(file);
      const headers: Record<string, string> = {
        ...SECURITY_HEADERS,
        'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream',
      };
      if (url.searchParams.get('t')) {
        headers['Set-Cookie'] = `gitmirror=${this.token}; HttpOnly; SameSite=Strict; Path=/`;
      }
      res.writeHead(200, headers);
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch {
      this.deny(res, 'Not found', 404);
    }
  }

  private deny(res: ServerResponse, message: string, code = 403): void {
    res.writeHead(code, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(message);
  }

  private onClient(ws: WebSocket): void {
    this.clients.add(ws);
    ws.on('close', () => this.clients.delete(ws));
    const hello: ServerMessage = {
      type: 'hello',
      snapshot: this.session.snapshot,
      timeline: this.session.timeline,
      version: this.opts.version,
      options: this.opts.clientOptions,
    };
    ws.send(JSON.stringify(hello));
    ws.on('message', async (data) => {
      let msg: ClientMessage;
      try {
        msg = JSON.parse(String(data));
      } catch {
        return;
      }
      try {
        if (msg.type === 'more-history') {
          const snapshot = await this.session.loadMoreHistory();
          this.broadcast({ type: 'snapshot', snapshot });
        } else if (msg.type === 'history') {
          const branch = typeof msg.branch === 'string' ? msg.branch : null;
          const scope = msg.scope === 'all' ? 'all' : 'branch';
          const history = await readBranchHistory(this.session.repo, this.session.snapshot, branch, scope);
          ws.send(JSON.stringify({ type: 'history', history } satisfies ServerMessage));
        } else if (msg.type === 'replay' && Number.isInteger(msg.changeId)) {
          const change = this.session.timeline.find((c) => c.id === msg.changeId);
          if (!change || change.beforeId === null) return;
          const before = this.session.getSnapshot(change.beforeId);
          const after = this.session.getSnapshot(change.afterId);
          if (before && after) ws.send(JSON.stringify({ type: 'replay', change, before, after } satisfies ServerMessage));
        }
      } catch (err) {
        ws.send(JSON.stringify({ type: 'error', message: (err as Error).message } satisfies ServerMessage));
      }
    });
  }
}
